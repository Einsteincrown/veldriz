const state = { decisions: [], evidence: [], ledger: [], agents: [], network: null, execution: null, health: null, wallet: null, page: 'overview', decisionQuery: '', decisionFilter: 'all' };
let qorexEvmProvider = window.qorex?.evm ?? null;
window.addEventListener('eip6963:announceProvider', (event) => {
  if (event.detail?.info?.rdns === 'network.qore.qorex' && event.detail.provider?.request) qorexEvmProvider = event.detail.provider;
});
window.dispatchEvent(new Event('eip6963:requestProvider'));
const byId = (id) => document.getElementById(id);
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const shortId = (id = '') => id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
const dateLabel = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
const statusClass = (status) => ['pending', 'executed', 'rejected', 'invalidated'].includes(status) ? status : 'unknown';
const formatAmount = (action = {}) => action.amount === undefined ? '—' : `${Number(action.amount).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${action.currency ?? ''}`.trim();

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...(options.headers ?? {}) } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message ?? `Request failed (${response.status})`);
  return payload;
}

async function loadData() {
  try {
    const [decisions, evidence, ledger, agents, health, network, execution] = await Promise.all([
      api('/v1/decisions'), api('/v1/evidence'), api('/v1/ledger'), api('/v1/agents'), api('/health'), api('/v1/network').catch((error) => ({ connected: false, error: error.message, name: 'QoreChain Diana Testnet', expectedChainId: 9800 })), api('/v1/execution').catch((error) => ({ mode: 'unknown', ready: false, error: error.message })),
    ]);
    state.decisions = decisions.entries ?? [];
    state.evidence = evidence.entries ?? [];
    state.ledger = ledger.entries ?? [];
    state.agents = agents.entries ?? [];
    state.health = health;
    state.network = network;
    if (execution.mode === 'unknown') execution.mode = health.executionMode ?? 'onchain';
    state.execution = execution;
    render();
  } catch (error) {
    showToast(`Could not load workspace: ${error.message}`, true);
  }
}

function heading(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${actions ? `<div class="heading-actions">${actions}</div>` : ''}</div>`;
}

function primaryButton(text, action, icon = '+') {
  return `<button class="button button-primary" data-action="${action}"><span>${icon}</span><span>${text}</span></button>`;
}

function statusPill(status) {
  return `<span class="status status-${statusClass(status)}">${escapeHtml(status)}</span>`;
}

function dianaActionIssue(action = {}) {
  if (!['transfer', 'payment', 'pay'].includes(String(action.type ?? '').toLowerCase())) return 'Diana vault supports transfer or payment actions only.';
  if (String(action.currency ?? '').toUpperCase() !== 'QOR') return 'Diana vault payments must use QOR.';
  if (!/^0x[a-f\d]{40}$/i.test(String(action.destination ?? ''))) return 'Enter a valid EVM destination address.';
  if (!Number.isFinite(Number(action.amount)) || Number(action.amount) <= 0) return 'Enter a positive QOR payment amount.';
  return '';
}

function decisionRows(list, compact = false) {
  if (!list.length) return `<tr><td colspan="${compact ? 5 : 6}"><div class="empty-state"><div class="empty-symbol">◌</div><strong>No decisions yet</strong><p>Create an authorization request and attach its supporting evidence.</p><button class="button button-secondary button-small" data-action="new-decision">Create a decision</button></div></td></tr>`;
  return list.map((item) => `<tr>
    <td><span class="primary-cell">${escapeHtml(item.action?.type ?? 'Action')}</span><span class="secondary-cell">${escapeHtml(shortId(item.id))}</span></td>
    <td>${escapeHtml(item.agentId)}</td>
    ${compact ? '' : `<td>${escapeHtml(formatAmount(item.action))}</td>`}
    <td>${statusPill(item.status)}</td>
    <td>${escapeHtml(dateLabel(item.createdAt))}</td>
    <td><button class="row-action" data-action="decision-detail" data-id="${escapeHtml(item.id)}">View</button>${item.status === 'pending' ? `<button class="row-action" data-action="execute" data-id="${escapeHtml(item.id)}" ${!state.execution?.ready || dianaActionIssue(item.action) ? `disabled title="${escapeHtml(dianaActionIssue(item.action) || 'Diana vault is not configured and ready')}"` : ''}>Execute on Diana</button>` : ''}</td>
  </tr>`).join('');
}

function evidenceItems(list) {
  if (!list.length) return `<div class="empty-state"><div class="empty-symbol">▤</div><strong>No evidence registered</strong><p>Add a source record before requesting an agent decision.</p><button class="button button-secondary button-small" data-action="new-evidence">Add evidence</button></div>`;
  return list.slice(0, 5).map((item) => `<div class="evidence-item"><div class="evidence-indicator ${item.revoked ? 'revoked' : ''}">${item.revoked ? '×' : '✓'}</div><div class="evidence-info"><strong>${escapeHtml(item.source)}</strong><span>v${item.version} · ${item.revoked ? 'Revoked' : 'Current'} · ${escapeHtml(dateLabel(item.updatedAt))}</span></div><button class="row-action" data-action="evidence-detail" data-id="${escapeHtml(item.id)}">View</button></div>`).join('');
}

function overviewAgents(list) {
  if (!list.length) return `<div class="empty-state"><div class="empty-symbol">◎</div><strong>No agents registered</strong><p>Register an agent identity to group decision requests.</p><button class="button button-secondary button-small" data-action="new-agent">Register an agent</button></div>`;
  return list.slice(0, 5).map((agent) => `<div class="evidence-item"><div class="evidence-indicator">◎</div><div class="evidence-info"><strong>${escapeHtml(agent.name)}</strong><span>${escapeHtml(agent.id)} · ${escapeHtml(agent.status)}</span></div></div>`).join('');
}

function networkCard() {
  const connected = state.network?.connected;
  const execution = state.execution?.ready ? 'Diana EVM execution ready' : 'Diana EVM execution unavailable';
  return `<div class="network-strip"><div class="network-icon">◎</div><div class="network-copy"><strong>QoreChain Diana</strong><span>${connected ? `Connected · block ${Number(state.network.latestBlock).toLocaleString()}` : 'Network check unavailable'} · ${escapeHtml(execution)}</span></div><span class="connection-dot ${connected ? 'online' : ''}"></span></div>`;
}

function renderOverview() {
  const pending = state.decisions.filter((item) => item.status === 'pending').length;
  const executed = state.decisions.filter((item) => item.status === 'executed').length;
  const currentEvidence = state.evidence.filter((item) => !item.revoked).length;
  const invalidated = state.decisions.filter((item) => item.status === 'invalidated').length;
  byId('page-overview').innerHTML = `${heading('CONTROL CENTER', 'Authorization overview', 'A clear view of decisions, evidence, and execution readiness.', primaryButton('New decision', 'new-decision'))}
    <section class="welcome-banner"><div class="welcome-copy"><span class="eyebrow">EVIDENCE-BOUND OPERATIONS</span><h2>Keep every action accountable.</h2><p>Decisions stay tied to the evidence and policy that approved them.</p></div><div class="welcome-actions"><button class="button button-primary" data-action="new-decision"><span>+</span> Create decision</button><button class="banner-link" data-action="new-evidence">Add evidence <span>↗</span></button></div></section>
    <div class="stats-grid">
      <article class="stat-card"><div class="stat-top"><span>Pending decisions</span><span class="stat-icon amber">◷</span></div><div class="stat-value"><strong>${pending}</strong><span>${pending ? 'Needs review' : 'All clear'}</span></div><div class="stat-note">Awaiting execution</div></article>
    <article class="stat-card"><div class="stat-top"><span>Executed</span><span class="stat-icon">✓</span></div><div class="stat-value"><strong>${executed}</strong><span>decisions</span></div><div class="stat-note">Confirmed Diana EVM transactions</div></article>
      <article class="stat-card"><div class="stat-top"><span>Current evidence</span><span class="stat-icon blue">▤</span></div><div class="stat-value"><strong>${currentEvidence}</strong><span>records</span></div><div class="stat-note">Available for new decisions</div></article>
      <article class="stat-card"><div class="stat-top"><span>Invalidated</span><span class="stat-icon amber">↺</span></div><div class="stat-value"><strong>${invalidated}</strong><span>decisions</span></div><div class="stat-note">Evidence changed or revoked</div></article>
    </div>
    <div class="content-grid"><section class="panel"><div class="panel-header"><div><div class="panel-title">Recent decisions</div><div class="panel-subtitle">Latest authorization activity</div></div><button class="text-link" data-page="decisions">All decisions&nbsp; →</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Action</th><th>Agent</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${decisionRows(state.decisions.slice(0, 5), true)}</tbody></table></div></section>
      <div class="side-stack">${networkCard()}<section class="panel"><div class="panel-header"><div><div class="panel-title">Registered agents</div><div class="panel-subtitle">${state.agents.length} ${state.agents.length === 1 ? 'agent' : 'agents'}</div></div><button class="text-link" data-page="agents">View all&nbsp; →</button></div><div class="evidence-list">${overviewAgents(state.agents)}</div></section><section class="panel"><div class="panel-header"><div><div class="panel-title">Evidence register</div><div class="panel-subtitle">Recent source records</div></div><button class="text-link" data-page="evidence">View all&nbsp; →</button></div><div class="evidence-list">${evidenceItems(state.evidence)}</div></section><div class="network-note"><strong>Diana contract execution</strong>Payments are submitted to the configured Diana vault after evidence and on-chain policy checks.</div></div></div>`;
}

function renderDecisions() {
  const query = state.decisionQuery.trim().toLowerCase();
  const filtered = state.decisions.filter((item) => (state.decisionFilter === 'all' || item.status === state.decisionFilter) && (!query || `${item.agentId} ${item.action?.type} ${item.id} ${item.action?.destination ?? ''}`.toLowerCase().includes(query)));
  byId('page-decisions').innerHTML = `${heading('AUTHORIZATION QUEUE', 'Decisions', 'Review each requested action against its evidence snapshot and policy.', primaryButton('New decision', 'new-decision'))}<section class="panel"><div class="table-controls"><input class="search-input" id="decision-search" value="${escapeHtml(state.decisionQuery)}" placeholder="Search decisions or agents…"><select class="filter-select" id="decision-filter"><option value="all">All statuses</option>${['pending', 'executed', 'rejected', 'invalidated'].map((status) => `<option value="${status}" ${state.decisionFilter === status ? 'selected' : ''}>${status[0].toUpperCase() + status.slice(1)}</option>`).join('')}</select><span class="table-meta">${filtered.length} ${filtered.length === 1 ? 'decision' : 'decisions'}</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Action</th><th>Agent</th><th>Amount</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${decisionRows(filtered)}</tbody></table></div></section>`;
  byId('decision-search').addEventListener('input', (event) => { state.decisionQuery = event.target.value; renderDecisions(); const input = byId('decision-search'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); });
  byId('decision-filter').addEventListener('change', (event) => { state.decisionFilter = event.target.value; renderDecisions(); });
}

function renderEvidence() {
  const items = state.evidence;
  const rows = items.length ? items.map((item) => `<tr><td><span class="primary-cell">${escapeHtml(item.source)}</span><span class="secondary-cell">${escapeHtml(shortId(item.id))}</span></td><td>v${item.version}</td><td>${item.revoked ? '<span class="status status-invalidated">revoked</span>' : '<span class="status status-executed">current</span>'}</td><td>${escapeHtml(dateLabel(item.updatedAt))}</td><td><button class="row-action" data-action="evidence-detail" data-id="${escapeHtml(item.id)}">View</button>${!item.revoked ? `<button class="row-action" data-action="edit-evidence" data-id="${escapeHtml(item.id)}">Edit</button><button class="row-action" data-action="revoke-evidence" data-id="${escapeHtml(item.id)}">Revoke</button>` : ''}</td></tr>`).join('') : `<tr><td colspan="5"><div class="empty-state panel-empty"><div class="empty-symbol">▤</div><strong>Your evidence register is empty</strong><p>Add source material here. Decisions record a versioned snapshot, so later changes invalidate pending approvals.</p><button class="button button-primary button-small" data-action="new-evidence">Add evidence</button></div></td></tr>`;
  byId('page-evidence').innerHTML = `${heading('SOURCE REGISTER', 'Evidence', 'Versioned source records supporting agent decisions.', primaryButton('Add evidence', 'new-evidence'))}<section class="panel"><div class="panel-header"><div><div class="panel-title">All evidence</div><div class="panel-subtitle">${items.length} records · ${items.filter((x) => !x.revoked).length} current</div></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Source</th><th>Version</th><th>State</th><th>Last updated</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section><div class="system-note"><strong>Evidence freshness is enforced</strong>Editing or revoking evidence increments its version and invalidates pending decisions that reference it.</div>`;
}

function renderLedger() {
  const rows = state.ledger.length ? [...state.ledger].reverse().map((entry) => `<tr><td><span class="ledger-icon">↗</span></td><td><span class="primary-cell">${escapeHtml(entry.action?.type ?? 'Execution')}</span><span class="secondary-cell">${escapeHtml(shortId(entry.decisionId))}</span></td><td>${escapeHtml(formatAmount(entry.action))}</td><td>${escapeHtml(dateLabel(entry.executedAt))}</td><td><span class="status status-executed">Diana EVM</span></td><td><button class="row-action" data-action="decision-detail" data-id="${escapeHtml(entry.decisionId)}">Decision</button></td></tr>`).join('') : `<tr><td colspan="6"><div class="empty-state panel-empty"><div class="empty-symbol">↗</div><strong>No activity yet</strong><p>Confirmed Diana transactions will appear here after execution.</p><button class="button button-secondary button-small" data-page="decisions">View decisions</button></div></td></tr>`;
  byId('page-ledger').innerHTML = `${heading('AUDIT TRAIL', 'Activity ledger', 'Confirmed executions recorded by the configured Diana vault.') }<section class="panel"><div class="panel-header"><div><div class="panel-title">Execution history</div><div class="panel-subtitle">${state.ledger.length} ledger ${state.ledger.length === 1 ? 'entry' : 'entries'}</div></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th></th><th>Action</th><th>Amount</th><th>Executed</th><th>Network</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section><div class="system-note"><strong>On-chain execution</strong>Transaction IDs in this ledger are Diana EVM transaction hashes.</div>`;
}

function renderNetwork() {
  const network = state.network;
  const execution = state.execution ?? {};
  byId('page-network').innerHTML = `${heading('CONNECTIVITY', 'Network status', 'Diana network and configured execution adapter status.', '<button class="button button-secondary" data-action="refresh">↻ Refresh status</button>')}<div class="network-hero"><div><span class="eyebrow">QORECHAIN TESTNET</span><h2>${escapeHtml(network?.name ?? 'QoreChain Diana Testnet')}</h2><p>Expected EVM chain ID 9800 (0x2648)</p></div><span class="status ${network?.connected ? 'status-executed' : 'status-unknown'}">${network?.connected ? 'Connected' : 'Unavailable'}</span></div><div class="decision-detail-grid"><section class="panel chain-status-card"><div class="panel-title">Connection details</div><div class="status-line"><span>RPC endpoint</span><strong>${escapeHtml(network?.rpcUrl ?? execution.rpcUrl ?? 'https://evm-testnet.qore.host')}</strong></div><div class="status-line"><span>Reported chain ID</span><strong>${escapeHtml(network?.chainId ?? network?.error ?? '—')}</strong></div><div class="status-line"><span>Latest block</span><strong>${network?.latestBlock ? Number(network.latestBlock).toLocaleString() : '—'}</strong></div><div class="status-line"><span>Execution mode</span><strong>Diana on-chain</strong></div><div class="status-line"><span>Vault</span><strong>${escapeHtml(execution.contractAddress ?? 'Not configured')}</strong></div><div class="status-line"><span>Vault balance</span><strong>${execution.contractBalanceWei ? `${escapeHtml(formatAmount({ amount: Number(execution.contractBalanceWei) / 1e18, currency: 'QOR' }))}` : '—'}</strong></div><div class="status-line"><span>Maximum payment</span><strong>${execution.maxPaymentWei ? `${(Number(execution.maxPaymentWei) / 1e18).toFixed(6)} QOR` : '—'}</strong></div></section><section class="panel settings-card"><h3>${execution.ready ? 'Vault execution ready' : 'Vault execution needs setup'}</h3><p>${execution.ready ? `The service is configured to sign approvals and submit Diana EVM payments from ${escapeHtml(execution.walletAddress)}.` : escapeHtml(execution.error ?? 'Diana on-chain execution is not configured.')}</p><div class="system-note"><strong>Real Diana transaction</strong>Each payment requires a live EVM authorization window, a current evidence snapshot, an allowlisted destination, and enough QOR in the vault.</div></section></div>`;
}

function renderSettings() {
  byId('page-settings').innerHTML = `${heading('WORKSPACE', 'Settings', 'Current execution and storage configuration.') }<div class="decision-detail-grid"><section class="panel settings-card"><h3>Execution and storage</h3><p>Veldriz stores workspace records in local JSON files. Diana payments are signed and submitted from your connected QoreX EVM wallet.</p><div class="status-line"><span>API</span><strong>${state.health?.status === 'ok' ? 'Online' : 'Unavailable'}</strong></div><div class="status-line"><span>Diana execution</span><strong>${state.execution?.ready ? 'Ready' : 'Unavailable'}</strong></div><div class="status-line"><span>Vault address</span><strong>${escapeHtml(state.execution?.contractAddress ?? 'Not configured')}</strong></div><div class="status-line"><span>Contract signer</span><strong>${escapeHtml(state.execution?.decisionSigner ?? 'Not connected')}</strong></div>${state.execution?.error ? `<div class="system-note"><strong>Execution unavailable</strong>${escapeHtml(state.execution.error)}</div>` : ''}</section><section class="panel settings-card"><h3>Evidence policy</h3><p>Each decision captures the evidence versions and content digests used at creation. Updating or revoking a source invalidates pending decisions that depend on it.</p><div class="system-note"><strong>Verified before submission</strong>Evidence freshness and policy are checked by the backend; the vault checks signature, replay, expiry, destination allowlist, payment cap, and policy version.</div></section></div>`;
}

function renderAgents() {
  const rows = state.agents.map((agent) => {
    const count = state.decisions.filter((decision) => decision.agentId === agent.id).length;
    return `<tr><td><span class="primary-cell">${escapeHtml(agent.name)}</span><span class="secondary-cell">${escapeHtml(agent.id)}</span></td><td>${escapeHtml(agent.description || '—')}</td><td>${count}</td><td><span class="status ${agent.status === 'active' ? 'status-executed' : 'status-unknown'}">${escapeHtml(agent.status)}</span></td><td><button class="row-action" data-action="agent-status" data-id="${escapeHtml(agent.id)}" data-status="${agent.status === 'active' ? 'paused' : 'active'}">${agent.status === 'active' ? 'Pause' : 'Activate'}</button></td></tr>`;
  }).join('');
  byId('page-agents').innerHTML = `${heading('WORKSPACE', 'Agents', 'Register agent identities and review their decision activity.', '<button class="button button-primary" data-action="new-agent">+ Register agent</button>')}
    <section class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>Agent</th><th>Description</th><th>Decisions</th><th>Status</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5"><div class="empty-state panel-empty"><div class="empty-symbol">◎</div><strong>No agents registered</strong><p>Register an agent before creating its first decision request.</p><button class="button button-primary button-small" data-action="new-agent">Register an agent</button></div></td></tr>'}</tbody></table></div></section>
    <div class="system-note"><strong>Identity boundary</strong>Registration groups decision requests by stable ID. This local service does not authenticate callers or issue agent credentials.</div>`;
}

function renderPolicies() {
  const policies = [...new Map(state.decisions.map((item) => [JSON.stringify(item.policy ?? {}), item.policy ?? {}])).values()];
  const rows = policies.map((policy, i) => `<div class="policy-row"><div><strong>Policy snapshot ${i + 1}</strong><span class="secondary-cell">Observed on a recorded decision</span></div><pre class="detail-pre">${escapeHtml(JSON.stringify(policy, null, 2))}</pre></div>`).join('');
  byId('page-policies').innerHTML = `${heading('WORKSPACE', 'Policies', 'Policy values are attached to individual decisions and checked before execution.')}
    <section class="panel settings-card"><h3>${policies.length ? 'Observed decision policies' : 'No policy snapshots yet'}</h3>${rows || '<p>There are no decisions to show. Create a decision with an optional amount, currency, and destination limit to see its policy snapshot.</p>'}<div class="system-note"><strong>Policy registry unavailable</strong>There is no policy list or policy CRUD API. Policies are stored on each decision and checked before execution.</div><button class="button button-secondary" data-page="decisions">Open decisions</button></section>`;
}

function render() {
  renderOverview(); renderDecisions(); renderEvidence(); renderLedger(); renderNetwork(); renderSettings(); renderAgents(); renderPolicies();
  const modeLabel = byId('execution-mode-label');
  if (modeLabel) {
    const execution = state.execution;
    modeLabel.textContent = execution?.ready
      ? 'DIANA ON-CHAIN'
      : execution?.configured
        ? 'DIANA UNAVAILABLE'
        : 'DIANA NOT CONFIGURED';
    modeLabel.parentElement.title = execution?.ready
      ? 'Diana vault and signer are verified and ready.'
      : execution?.error ?? 'Configure the Diana vault address and signer.';
  }
  const walletButton = byId('wallet-connect-button');
  if (walletButton) walletButton.textContent = state.wallet?.address ? `Wallet ${shortId(state.wallet.address)}` : 'Connect QoreX';
  byId('pending-count').textContent = state.decisions.filter((item) => item.status === 'pending').length;
  document.querySelectorAll('[data-page]').forEach((element) => element.classList.toggle('active', element.dataset.page === state.page));
  document.querySelectorAll('.page-section').forEach((element) => element.classList.toggle('hidden', element.id !== `page-${state.page}`));
  const current = document.querySelector(`[data-page="${state.page}"]`);
  byId('breadcrumb-current').textContent = current?.textContent.trim() || state.page[0].toUpperCase() + state.page.slice(1);
}

function showToast(message, error = false) {
  const toast = document.createElement('div'); toast.className = `toast ${error ? 'error' : ''}`; toast.textContent = message; byId('toast-region').append(toast); setTimeout(() => toast.remove(), 4200);
}

function openDecisionModal() {
  const activeAgents = state.agents.filter((agent) => agent.status === 'active');
  byId('agent-select').innerHTML = activeAgents.map((agent) => `<option value="${escapeHtml(agent.id)}">${escapeHtml(agent.name)} (${escapeHtml(agent.id)})</option>`).join('');
  byId('agent-select').disabled = activeAgents.length === 0;
  byId('agent-select-help').innerHTML = activeAgents.length ? '' : 'No active agents. <a href="#agents" data-page="agents">Register an agent</a> first.';
  byId('submit-decision').disabled = activeAgents.length === 0;
  const available = state.evidence.filter((item) => !item.revoked);
  byId('evidence-picker').innerHTML = available.length ? available.map((item) => `<label class="evidence-option"><input type="checkbox" name="evidenceIds" value="${escapeHtml(item.id)}"><span>${escapeHtml(item.source)}<small>Version ${item.version}</small></span></label>`).join('') : '<div class="empty-state"><strong>No current evidence yet</strong><p>Add an evidence record before creating a decision.</p></div>';
  byId('decision-modal').showModal();
}

function detailDecision(item) {
  const evidenceChecks = (item.evidenceSnapshot ?? []).map((reference) => {
    const current = state.evidence.find((source) => source.id === reference.id);
    const fresh = current && !current.revoked && current.version === reference.version && current.digest === reference.digest;
    return `<div class="evidence-check"><span class="check-mark" style="${fresh ? '' : 'background:#fbefee;color:#b85c59'}">${fresh ? '✓' : '!'}</span><div><strong>${escapeHtml(current?.source ?? reference.id)}</strong><small>Decision v${reference.version} · ${current ? `Current v${current.version}` : 'Missing'} · digest ${escapeHtml(reference.digest.slice(0, 12))}…</small></div></div>`;
  }).join('');
  const actionIssue = dianaActionIssue(item.action);
  byId('detail-content').innerHTML = `<div class="modal-heading"><div><span class="eyebrow">DECISION DETAIL</span><h2>${escapeHtml(item.action?.type ?? 'Action')}</h2><p>${escapeHtml(shortId(item.id))} · created ${escapeHtml(dateLabel(item.createdAt))}</p></div><button class="modal-close" data-action="close-detail" aria-label="Close">×</button></div><div class="decision-detail-grid"><section class="panel"><div class="detail-block"><div class="detail-label">State</div><div class="detail-main">${statusPill(item.status)} <span style="margin-left:8px">${escapeHtml(item.reason ?? item.invalidationReason ?? '')}</span></div></div><div class="detail-block"><div class="detail-label">Requested action</div><div class="detail-main">${escapeHtml(formatAmount(item.action))}<span class="secondary-cell">Agent ${escapeHtml(item.agentId)} · ${escapeHtml(item.action?.destination ?? 'No destination')}</span></div></div><div class="detail-block"><div class="detail-label">Evidence snapshot</div>${evidenceChecks || '<p class="panel-subtitle">No snapshot items</p>'}<div class="detail-label" style="margin-top:15px">Snapshot hash</div><pre class="detail-pre">${escapeHtml(item.evidenceSnapshotHash ?? '—')}</pre></div><div class="detail-block"><div class="detail-label">Policy</div><pre class="detail-pre">${escapeHtml(JSON.stringify(item.policy ?? {}, null, 2))}</pre></div>${item.execution ? `<div class="detail-block"><div class="detail-label">Execution result</div><pre class="detail-pre">${escapeHtml(JSON.stringify(item.execution, null, 2))}</pre></div>` : ''}</section><aside class="panel settings-card"><h3>Diana contract execution</h3><p>Connect your QoreX EVM wallet to sign the vault approval and transaction. The configured decision signer must match the connected wallet; review both prompts before approving.</p>${actionIssue ? `<div class="system-note"><strong>Cannot execute this decision</strong>${escapeHtml(actionIssue)}</div>` : ''}${item.status === 'pending' ? `<button class="button button-primary" data-action="execute" data-id="${escapeHtml(item.id)}" ${actionIssue || !state.execution?.ready ? `disabled title="${escapeHtml(actionIssue || state.execution?.error || 'Diana vault is not configured and ready')}"` : ''}>Connect wallet &amp; execute&nbsp; →</button>` : ''}</aside></div>`;
  if (actionIssue && item.status === 'pending') {
    const panel = byId('detail-content').querySelector('.settings-card');
    panel.innerHTML = state.execution?.ready
      ? `<h3>Real Diana payment</h3><p>This decision contains evidence, not payment instructions. Create a new payment decision with the amount and recipient you intend to approve.</p><form class="form-grid payment-conversion"><label class="form-field full-field"><span>Amount (QOR)</span><input name="amount" type="number" min="0.000000000000000001" step="any" max="${state.execution.maxPaymentWei ? Number(state.execution.maxPaymentWei) / 1e18 : ''}" placeholder="0.01" required></label><label class="form-field full-field"><span>Recipient EVM address</span><input name="destination" type="text" placeholder="0x…" pattern="0x[a-fA-F0-9]{40}" required></label><button class="button button-primary full-field" type="button" data-action="create-payment-from-decision" data-id="${escapeHtml(item.id)}">Create payment decision</button></form>`
      : `<h3>Real Diana payment</h3><p>${escapeHtml(state.execution?.error ?? 'Configure and verify the Diana vault before preparing a payment.')}</p>`;
  }
  const executeButton = byId('detail-content').querySelector('[data-action="execute"]');
  if (executeButton && state.wallet?.address) executeButton.textContent = 'Sign & execute →';
  byId('detail-modal').showModal();
}

function openEvidenceDetail(item) {
  byId('detail-content').innerHTML = `<div class="modal-heading"><div><span class="eyebrow">EVIDENCE RECORD · VERSION ${item.version}</span><h2>${escapeHtml(item.source)}</h2><p>${escapeHtml(shortId(item.id))} · ${item.revoked ? 'Revoked' : 'Current'} · updated ${escapeHtml(dateLabel(item.updatedAt))}</p></div><button class="modal-close" data-action="close-detail" aria-label="Close">×</button></div><div class="detail-block"><div class="detail-label">Content</div><pre class="detail-pre">${escapeHtml(item.content)}</pre></div><div class="detail-block"><div class="detail-label">SHA-256 digest</div><pre class="detail-pre">${escapeHtml(item.digest)}</pre></div><div class="detail-block"><div class="detail-label">Metadata</div><pre class="detail-pre">${escapeHtml(JSON.stringify(item.metadata ?? {}, null, 2))}</pre></div><div class="detail-block"><div class="detail-label">Created</div><div class="detail-main">${escapeHtml(dateLabel(item.createdAt))}</div></div>${!item.revoked ? `<div class="modal-actions"><button class="button button-secondary" data-action="edit-evidence" data-id="${escapeHtml(item.id)}">Edit evidence</button><button class="button button-danger" data-action="revoke-evidence" data-id="${escapeHtml(item.id)}">Revoke</button></div>` : ''}`;
  byId('detail-modal').showModal();
}

function discoverDianaEvmWallet() {
  if (window.qorex?.evm?.request) return window.qorex.evm;
  if (qorexEvmProvider?.request) return qorexEvmProvider;
  if (window.ethereum?.request) return window.ethereum;
  throw new Error('QoreX was not detected on this page. Open the app in the QoreX dApp browser or enable the QoreX browser extension for this site.');
}

async function connectDianaEvmWallet() {
  const provider = state.wallet?.provider ?? discoverDianaEvmWallet();
  const accounts = await provider.request({ method: 'eth_requestAccounts' });
  const address = accounts?.[0];
  if (!address) throw new Error('No wallet account was approved.');
  let chainId = BigInt(await provider.request({ method: 'eth_chainId' }));
  if (chainId !== 9800n) {
    try {
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2648' }] });
    } catch (error) {
      if (error.code !== 4902) throw error;
      await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: '0x2648', chainName: 'QoreChain Diana Testnet', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: [state.execution?.rpcUrl ?? 'https://evm-testnet.qore.host'], blockExplorerUrls: ['https://explore.qore.network'] }] });
    }
    chainId = BigInt(await provider.request({ method: 'eth_chainId' }));
  }
  if (chainId !== 9800n) throw new Error('Switch your wallet to QoreChain Diana Testnet (chain ID 9800).');
  state.wallet = { provider, address };
  const walletButton = byId('wallet-connect-button');
  if (walletButton) walletButton.textContent = `Wallet ${shortId(address)}`;
  return { provider, address };
}

async function createPaymentFromDecision(id, button) {
  const sourceDecision = state.decisions.find((item) => item.id === id);
  const form = button.closest('form');
  if (!sourceDecision || !form || !form.reportValidity()) return;
  const formData = new FormData(form);
  const amount = String(formData.get('amount')).trim();
  const destination = String(formData.get('destination')).trim();
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0 || !/^0x[a-f\d]{40}$/i.test(destination)) {
    showToast('Enter a positive QOR amount and valid EVM recipient address.', true);
    return;
  }
  const evidenceIds = (sourceDecision.evidenceSnapshot ?? []).map((reference) => reference.id);
  if (!evidenceIds.length) { showToast('This decision has no evidence to carry into a real payment decision.', true); return; }
  try {
    const payment = await api('/v1/decisions', {
      method: 'POST',
      body: JSON.stringify({
        agentId: sourceDecision.agentId,
        action: { type: 'payment', amount, currency: 'QOR', destination },
        evidenceIds,
        policy: sourceDecision.policy ?? {},
      }),
    });
    byId('detail-modal').close();
    await loadData();
    detailDecision(payment);
    showToast('Real Diana payment decision created. Connect your wallet and review the signing prompts.');
  } catch (error) { showToast(error.message, true); }
}

async function executeDecision(id) {
  const decision = state.decisions.find((item) => item.id === id);
  const actionIssue = dianaActionIssue(decision?.action);
  if (actionIssue) { showToast(actionIssue, true); return; }
  if (!state.execution?.ready) { showToast(state.execution?.error ?? 'Diana execution is not configured.', true); return; }
  const storageKey = `veldriz:diana:transaction:${id}`;
  let transactionId = localStorage.getItem(storageKey);
  try {
    if (!transactionId) {
      const { provider, address } = await connectDianaEvmWallet();
      const prepared = await api(`/v1/decisions/${encodeURIComponent(id)}/prepare`, { method: 'POST', body: '{}' });
      if (address.toLowerCase() !== prepared.expectedSigner.toLowerCase()) throw new Error(`Connect the configured decision signer wallet (${prepared.expectedSigner}) to continue.`);
      const signature = await provider.request({ method: 'eth_signTypedData_v4', params: [address, JSON.stringify(prepared.typedData)] });
      const transaction = await api(`/v1/decisions/${encodeURIComponent(id)}/transaction`, { method: 'POST', body: JSON.stringify({ signature, approval: prepared.typedData.message }) });
      transactionId = await provider.request({ method: 'eth_sendTransaction', params: [{ from: address, to: transaction.to, data: transaction.data, value: transaction.value }] });
      localStorage.setItem(storageKey, transactionId);
      showToast('Wallet submitted the Diana transaction. Waiting for on-chain confirmation.');
    }
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const result = await api(`/v1/decisions/${encodeURIComponent(id)}/confirm`, { method: 'POST', body: JSON.stringify({ transactionId }) });
      if (!result.pending) {
        localStorage.removeItem(storageKey);
        byId('detail-modal').close(); await loadData(); showToast(`Diana transaction confirmed: ${result.transactionId}`); return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    showToast(`Transaction ${transactionId} was submitted and is still pending. Click execute again later to check it.`);
  } catch (error) { await loadData(); showToast(error.message, true); }
}

async function editEvidence(id) {
  const item = state.evidence.find((entry) => entry.id === id); if (!item) return;
  const content = prompt('Update evidence content. Pending decisions using this source will be invalidated.', item.content);
  if (content === null || content === item.content) return;
  try { await api(`/v1/evidence/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ content }) }); byId('detail-modal').close(); await loadData(); showToast('Evidence updated. Dependent pending decisions were invalidated.'); }
  catch (error) { showToast(error.message, true); }
}

async function revokeEvidence(id) {
  if (!confirm('Revoke this evidence? Pending decisions that reference it will be invalidated.')) return;
  try { await api(`/v1/evidence/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: '{}' }); byId('detail-modal').close(); await loadData(); showToast('Evidence revoked and dependent decisions invalidated.'); }
  catch (error) { showToast(error.message, true); }
}

document.addEventListener('click', async (event) => {
  const pageLink = event.target.closest('[data-page]');
  if (pageLink) { event.preventDefault(); state.page = pageLink.dataset.page; location.hash = state.page; byId('sidebar').classList.remove('open'); render(); return; }
  const control = event.target.closest('[data-action]'); if (!control) return;
  const { action, id } = control.dataset;
  if (action === 'connect-wallet') {
    try { const { address } = await connectDianaEvmWallet(); showToast(`QoreX connected: ${address}`); }
    catch (error) { showToast(error.message, true); }
    return;
  }
  if (action === 'create-payment-from-decision') { await createPaymentFromDecision(id, control); return; }
  if (action === 'new-decision') openDecisionModal();
  if (action === 'close-decision') { byId('decision-form').reset(); byId('decision-modal').close('cancel'); }
  if (action === 'new-agent') byId('agent-modal').showModal();
  if (action === 'new-evidence') byId('evidence-modal').showModal();
  if (action === 'close-evidence') { byId('evidence-form').reset(); byId('evidence-modal').close(); }
  if (action === 'refresh') loadData();
  if (action === 'decision-detail') { const item = state.decisions.find((entry) => entry.id === id); if (item) detailDecision(item); }
  if (action === 'evidence-detail') { const item = state.evidence.find((entry) => entry.id === id); if (item) openEvidenceDetail(item); }
  if (action === 'execute') executeDecision(id);
  if (action === 'edit-evidence') editEvidence(id);
  if (action === 'revoke-evidence') revokeEvidence(id);
  if (action === 'agent-status') updateAgentStatus(id, control.dataset.status);
  if (action === 'close-detail') byId('detail-modal').close();
});

byId('decision-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  if (event.submitter?.value === 'cancel') {
    formElement.reset();
    byId('decision-modal').close('cancel');
    return;
  }
  const form = new FormData(formElement);
  const evidenceIds = form.getAll('evidenceIds');
  if (!evidenceIds.length) { showToast('Select at least one current evidence record.', true); return; }
  const action = { type: String(form.get('type')).trim() };
  if (form.get('amount') !== '') action.amount = Number(form.get('amount'));
  if (form.get('currency')) action.currency = String(form.get('currency')).trim();
  if (form.get('destination')) action.destination = String(form.get('destination')).trim();
  const policy = {};
  if (form.get('maxAmount') !== '') policy.maxAmount = Number(form.get('maxAmount'));
  if (form.get('policyCurrency')) policy.currency = String(form.get('policyCurrency')).trim();
  if (form.get('allowedDestinations')) policy.allowedDestinations = String(form.get('allowedDestinations')).split(',').map((value) => value.trim()).filter(Boolean);
  const body = { agentId: String(form.get('agentId')).trim(), action, evidenceIds, policy };
  try { const decision = await api('/v1/decisions', { method: 'POST', body: JSON.stringify(body) }); byId('decision-modal').close(); formElement.reset(); await loadData(); state.page = 'decisions'; location.hash = 'decisions'; render(); detailDecision(decision); showToast(decision.status === 'pending' ? 'Decision created and ready for review.' : 'Decision created but policy rejected the action.'); }
  catch (error) { showToast(error.message, true); }
});

async function updateAgentStatus(id, status) {
  try { await api(`/v1/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await loadData(); showToast(`Agent ${status}.`); }
  catch (error) { showToast(error.message, true); }
}

byId('agent-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  if (event.submitter?.value === 'cancel') {
    formElement.reset();
    byId('agent-modal').close();
    return;
  }
  const form = new FormData(formElement);
  try {
    await api('/v1/agents', { method: 'POST', body: JSON.stringify({ id: String(form.get('id')).trim(), name: String(form.get('name')).trim(), description: String(form.get('description')).trim() }) });
    byId('agent-modal').close(); formElement.reset(); await loadData(); showToast('Agent registered.');
  } catch (error) { showToast(error.message, true); }
});

byId('evidence-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const formElement = event.currentTarget; const form = new FormData(formElement); let metadata = {};
  try { if (form.get('metadata')) metadata = JSON.parse(String(form.get('metadata'))); }
  catch { showToast('Metadata must be valid JSON.', true); return; }
  try { await api('/v1/evidence', { method: 'POST', body: JSON.stringify({ source: String(form.get('source')).trim(), content: String(form.get('content')), metadata }) }); byId('evidence-modal').close(); formElement.reset(); await loadData(); state.page = 'evidence'; location.hash = 'evidence'; render(); showToast('Evidence added to the register.'); }
  catch (error) { showToast(error.message, true); }
});

byId('refresh-button').addEventListener('click', loadData);
byId('mobile-menu').addEventListener('click', () => byId('sidebar').classList.toggle('open'));
window.addEventListener('hashchange', () => { const page = location.hash.slice(1); if (['overview', 'decisions', 'evidence', 'ledger', 'network', 'settings', 'agents', 'policies'].includes(page)) { state.page = page; render(); } });
if (['overview', 'decisions', 'evidence', 'ledger', 'network', 'settings', 'agents', 'policies'].includes(location.hash.slice(1))) state.page = location.hash.slice(1);
render(); loadData();
