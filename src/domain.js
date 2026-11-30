import { createHash, randomUUID } from 'node:crypto';

export class DomainError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const now = () => new Date().toISOString();

export function createService(store, adapter) {
  const read = (name) => store.read(name);
  const write = (name, value) => store.write(name, value);

  async function invalidateForEvidence(evidence) {
    const decisions = await read('decisions');
    let changed = false;
    for (const decision of Object.values(decisions)) {
      if (decision.status !== 'pending') continue;
      if (decision.evidenceSnapshot.some((item) => item.id === evidence.id)) {
        decision.status = 'invalidated';
        decision.invalidatedAt = now();
        decision.invalidationReason = `Evidence ${evidence.id} changed to version ${evidence.version}${evidence.revoked ? ' and was revoked' : ''}`;
        changed = true;
      }
    }
    if (changed) await write('decisions', decisions);
  }

  async function getExecutableDecision(id) {
    const decisions = await read('decisions');
    const decision = decisions[id];
    if (!decision) throw new DomainError(404, 'not_found', 'Decision not found');
    if (decision.status === 'executed') return { decisions, decision, alreadyExecuted: true };
    if (decision.status !== 'pending') throw new DomainError(409, 'decision_not_pending', `Decision is ${decision.status}`);
    const evidence = await read('evidence');
    for (const reference of decision.evidenceSnapshot) {
      const current = evidence[reference.id];
      if (!current || current.revoked || current.version !== reference.version || current.digest !== reference.digest) {
        decision.status = 'invalidated';
        decision.invalidatedAt = now();
        decision.invalidationReason = `Evidence ${reference.id} is missing, revoked, or superseded`;
        decisions[id] = decision;
        await write('decisions', decisions);
        throw new DomainError(409, 'evidence_stale', decision.invalidationReason);
      }
    }
    const problem = checkPolicy(decision.action, decision.policy);
    if (problem) {
      decision.status = 'rejected';
      decision.reason = problem;
      decisions[id] = decision;
      await write('decisions', decisions);
      throw new DomainError(409, 'policy_rejected', problem);
    }
    return { decisions, decision, alreadyExecuted: false };
  }

  async function recordExecution(id, decisions, decision, execution) {
    decision.status = 'executed';
    decision.executedAt = execution.executedAt;
    decision.execution = execution;
    decisions[id] = decision;
    await write('decisions', decisions);
    const ledger = await read('ledger');
    if (!ledger.some((entry) => entry.transactionId === execution.transactionId)) {
      ledger.push(execution);
      await write('ledger', ledger);
    }
    return execution;
  }

  return {
    async registerAgent(input) {
      if (!input || typeof input.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,63}$/.test(input.id) || typeof input.name !== 'string' || !input.name.trim()) {
        throw new DomainError(400, 'invalid_agent', 'id (2–64 letters, numbers, dots, underscores, or hyphens) and name are required');
      }
      if (input.description !== undefined && typeof input.description !== 'string') throw new DomainError(400, 'invalid_agent', 'description must be a string');
      const agents = await read('agents');
      if (agents[input.id]) throw new DomainError(409, 'agent_exists', `Agent ${input.id} is already registered`);
      const timestamp = now();
      const agent = { id: input.id, name: input.name.trim(), description: (input.description ?? '').trim(), status: 'active', createdAt: timestamp, updatedAt: timestamp };
      agents[agent.id] = agent;
      await write('agents', agents);
      return agent;
    },
    async listAgents() {
      return Object.values(await read('agents')).sort((a, b) => a.name.localeCompare(b.name));
    },
    async getAgent(id) {
      const agent = (await read('agents'))[id];
      if (!agent) throw new DomainError(404, 'not_found', 'Agent not found');
      return { ...agent, decisionCount: Object.values(await read('decisions')).filter((item) => item.agentId === id).length };
    },
    async setAgentStatus(id, status) {
      if (!['active', 'paused'].includes(status)) throw new DomainError(400, 'invalid_agent_status', 'status must be active or paused');
      const agents = await read('agents');
      const agent = agents[id];
      if (!agent) throw new DomainError(404, 'not_found', 'Agent not found');
      agent.status = status;
      agent.updatedAt = now();
      await write('agents', agents);
      return agent;
    },
    async addEvidence(input) {
      if (!input || typeof input.source !== 'string' || !input.source.trim() || typeof input.content !== 'string') {
        throw new DomainError(400, 'invalid_evidence', 'source and content strings are required');
      }
      const evidence = await read('evidence');
      const item = { id: randomUUID(), source: input.source.trim(), content: input.content, metadata: input.metadata ?? {}, version: 1, revoked: false, digest: hash(input.content), createdAt: now(), updatedAt: now() };
      evidence[item.id] = item;
      await write('evidence', evidence);
      return item;
    },
    async updateEvidence(id, input) {
      if (!input || typeof input.content !== 'string') throw new DomainError(400, 'invalid_evidence', 'content string is required');
      const evidence = await read('evidence');
      const item = evidence[id];
      if (!item) throw new DomainError(404, 'not_found', 'Evidence not found');
      if (item.revoked) throw new DomainError(409, 'evidence_revoked', 'Revoked evidence cannot be updated');
      item.content = input.content;
      if (input.metadata !== undefined) item.metadata = input.metadata;
      item.version += 1;
      item.digest = hash(input.content);
      item.updatedAt = now();
      await write('evidence', evidence);
      await invalidateForEvidence(item);
      return item;
    },
    async revokeEvidence(id) {
      const evidence = await read('evidence');
      const item = evidence[id];
      if (!item) throw new DomainError(404, 'not_found', 'Evidence not found');
      if (!item.revoked) {
        item.revoked = true;
        item.version += 1;
        item.updatedAt = now();
        await write('evidence', evidence);
        await invalidateForEvidence(item);
      }
      return item;
    },
    async getEvidence(id) {
      const item = (await read('evidence'))[id];
      if (!item) throw new DomainError(404, 'not_found', 'Evidence not found');
      return item;
    },
    async listEvidence() {
      return Object.values(await read('evidence')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async createDecision(input) {
      if (!input || typeof input.agentId !== 'string' || !input.agentId.trim() || !input.action || typeof input.action.type !== 'string' || !Array.isArray(input.evidenceIds) || input.evidenceIds.length === 0) {
        throw new DomainError(400, 'invalid_decision', 'agentId, action.type, and a non-empty evidenceIds array are required');
      }
      const agent = (await read('agents'))[input.agentId.trim()];
      if (!agent) throw new DomainError(404, 'agent_not_found', `Agent ${input.agentId.trim()} is not registered`);
      if (agent.status !== 'active') throw new DomainError(409, 'agent_paused', `Agent ${agent.id} is paused`);
      const evidence = await read('evidence');
      const seen = new Set();
      const snapshot = input.evidenceIds.map((id) => {
        if (seen.has(id)) throw new DomainError(400, 'duplicate_evidence', `Duplicate evidence id: ${id}`);
        seen.add(id);
        const item = evidence[id];
        if (!item) throw new DomainError(404, 'not_found', `Evidence not found: ${id}`);
        if (item.revoked) throw new DomainError(409, 'evidence_revoked', `Evidence is revoked: ${id}`);
        return { id: item.id, version: item.version, digest: item.digest };
      });
      const policy = input.policy ?? {};
      const problem = checkPolicy(input.action, policy);
      const decision = { id: randomUUID(), agentId: input.agentId.trim(), action: input.action, policy, evidenceSnapshot: snapshot, evidenceSnapshotHash: hash(snapshot), status: problem ? 'rejected' : 'pending', reason: problem ?? undefined, createdAt: now() };
      const decisions = await read('decisions');
      decisions[decision.id] = decision;
      await write('decisions', decisions);
      return decision;
    },
    async getDecision(id) {
      const item = (await read('decisions'))[id];
      if (!item) throw new DomainError(404, 'not_found', 'Decision not found');
      return item;
    },
    async listDecisions() {
      return Object.values(await read('decisions')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async prepareDecision(id) {
      const { decision, alreadyExecuted } = await getExecutableDecision(id);
      if (alreadyExecuted) throw new DomainError(409, 'decision_already_executed', 'This decision has already been executed.');
      try {
        return await adapter.preparePayment({ decisionId: id, action: decision.action, evidenceSnapshotHash: decision.evidenceSnapshotHash });
      } catch (error) {
        throw new DomainError(502, 'execution_prepare_failed', error.message || 'Could not prepare the Diana wallet transaction');
      }
    },
    async buildDecisionTransaction(id, { signature, approval }) {
      const { decision, alreadyExecuted } = await getExecutableDecision(id);
      if (alreadyExecuted) throw new DomainError(409, 'decision_already_executed', 'This decision has already been executed.');
      try {
        return await adapter.buildPaymentTransaction({ decisionId: id, action: decision.action, evidenceSnapshotHash: decision.evidenceSnapshotHash, signature, approval });
      } catch (error) {
        throw new DomainError(400, 'invalid_wallet_approval', error.message || 'Wallet approval is invalid');
      }
    },
    async confirmDecision(id, transactionId) {
      const decisions = await read('decisions');
      const decision = decisions[id];
      if (!decision) throw new DomainError(404, 'not_found', 'Decision not found');
      if (decision.status === 'executed') return decision.execution;
      let execution;
      try {
        execution = await adapter.confirmPayment({ decisionId: id, action: decision.action, evidenceSnapshot: decision.evidenceSnapshot, evidenceSnapshotHash: decision.evidenceSnapshotHash, transactionId });
      } catch (error) {
        throw new DomainError(502, 'execution_confirmation_failed', error.message || 'Could not verify the Diana transaction');
      }
      if (execution.pending) return execution;
      return recordExecution(id, decisions, decision, execution);
    },
    async executeDecision() {
      throw new DomainError(410, 'wallet_execution_required', 'Use the wallet prepare and confirmation flow to execute a decision.');
    },
    async getLedger() { return read('ledger'); },
  };
}

function checkPolicy(action, policy) {
  if (policy.maxAmount !== undefined) {
    if (typeof policy.maxAmount !== 'number' || !Number.isFinite(policy.maxAmount) || policy.maxAmount < 0) return 'Policy maxAmount must be a non-negative number';
    if (typeof action.amount !== 'number' || !Number.isFinite(action.amount) || action.amount < 0) return 'Action amount must be a non-negative number';
    if (action.amount > policy.maxAmount) return `Action amount ${action.amount} exceeds limit ${policy.maxAmount}`;
  }
  if (policy.currency && action.currency !== policy.currency) return `Currency ${action.currency ?? '(missing)'} does not match policy currency ${policy.currency}`;
  if (policy.allowedDestinations && (!Array.isArray(policy.allowedDestinations) || !policy.allowedDestinations.includes(action.destination))) return `Destination ${action.destination ?? '(missing)'} is not permitted`;
  return null;
}
