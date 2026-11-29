import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createService, DomainError } from '../src/domain.js';
import { JsonStore } from '../src/store.js';
import { QoreChainAdapter } from '../src/chain-adapter.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'veldriz-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = await new JsonStore(directory).init();
  const service = createService(store, new QoreChainAdapter({ contractAddress: '', mnemonic: '' }));
  await service.registerAgent({ id: 'test-agent', name: 'Test Agent' });
  return { service, store };
}

async function evidence(service) {
  return service.addEvidence({ source: 'test-source', content: 'Approved invoice INV-42' });
}

function decisionInput(item, overrides = {}) {
  return {
    agentId: 'test-agent',
    action: { type: 'transfer', amount: 2, currency: 'QOR', destination: 'wallet-1' },
    evidenceIds: [item.id],
    policy: { maxAmount: 5, currency: 'QOR', allowedDestinations: ['wallet-1'] },
    ...overrides,
  };
}

test('evidence changes invalidate pending decisions and block execution', async (t) => {
  const { service } = await fixture(t);
  const item = await evidence(service);
  const decision = await service.createDecision(decisionInput(item));

  await service.updateEvidence(item.id, { content: 'Invoice was changed' });

  const updated = await service.getDecision(decision.id);
  assert.equal(updated.status, 'invalidated');
  assert.match(updated.invalidationReason, /changed to version 2/);
  await assert.rejects(service.executeDecision(decision.id), (error) => error instanceof DomainError && error.code === 'decision_not_pending');
});

test('revoking evidence invalidates pending decisions and blocks execution', async (t) => {
  const { service } = await fixture(t);
  const item = await evidence(service);
  const decision = await service.createDecision(decisionInput(item));

  await service.revokeEvidence(item.id);

  assert.equal((await service.getDecision(decision.id)).status, 'invalidated');
  await assert.rejects(service.executeDecision(decision.id), (error) => error instanceof DomainError && error.code === 'decision_not_pending');
});

test('policy violations are rejected and are not executable', async (t) => {
  const { service } = await fixture(t);
  const item = await evidence(service);
  const decision = await service.createDecision(decisionInput(item, {
    action: { type: 'transfer', amount: 7, currency: 'QOR', destination: 'wallet-1' },
  }));

  assert.equal(decision.status, 'rejected');
  assert.match(decision.reason, /exceeds limit 5/);
  await assert.rejects(service.executeDecision(decision.id), (error) => error instanceof DomainError && error.code === 'decision_not_pending');
});

test('valid decisions remain pending when real Diana execution is unavailable', async (t) => {
  const { service } = await fixture(t);
  const item = await evidence(service);
  const decision = await service.createDecision(decisionInput(item));

  await assert.rejects(service.executeDecision(decision.id), (error) => error instanceof DomainError && error.code === 'execution_failed');
  assert.equal((await service.getDecision(decision.id)).status, 'pending');
  assert.equal((await service.getLedger()).length, 0);
});

test('paused agents cannot request decisions and can be resumed', async (t) => {
  const { service } = await fixture(t);
  const item = await evidence(service);
  await service.setAgentStatus('test-agent', 'paused');
  await assert.rejects(service.createDecision(decisionInput(item)), (error) => error instanceof DomainError && error.code === 'agent_paused');
  await service.setAgentStatus('test-agent', 'active');
  const decision = await service.createDecision(decisionInput(item));
  assert.equal(decision.agentId, 'test-agent');
  assert.equal((await service.getAgent('test-agent')).decisionCount, 1);
});
