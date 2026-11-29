import 'dotenv/config';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService, DomainError } from './domain.js';
import { QoreChainAdapter } from './chain-adapter.js';
import { JsonStore } from './store.js';
import { QoreChainRpc } from './qorechain.js';
import { readFile } from 'node:fs/promises';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const store = await new JsonStore(process.env.VELDRIZ_DATA_DIR ?? resolve(root, 'data')).init();
const executionMode = 'onchain';
const adapter = new QoreChainAdapter();
const service = createService(store, adapter);
const qorechain = new QoreChainRpc();
const port = Number(process.env.PORT ?? 8787);
const bodyLimit = 1024 * 1024;
const publicDir = resolve(root, 'public');

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw new DomainError(413, 'body_too_large', 'Request body exceeds 1 MiB');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new DomainError(400, 'invalid_json', 'Request body must be valid JSON'); }
}

function send(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function sendAsset(response, file, contentType) {
  try {
    const data = await readFile(resolve(publicDir, file));
    response.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    response.end(data);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
    const path = url.pathname;
    if (request.method === 'GET' && path === '/') return sendAsset(response, 'landing.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && (path === '/app' || path === '/app/')) return sendAsset(response, 'index.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && (path === '/qorex-demo' || path === '/qorex-demo/')) return sendAsset(response, 'qorex-demo.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && path === '/qorex-demo.js') return sendAsset(response, 'qorex-demo.js', 'text/javascript; charset=utf-8');
    if (request.method === 'GET' && path === '/qorex-demo.css') return sendAsset(response, 'qorex-demo.css', 'text/css; charset=utf-8');
    if (request.method === 'GET' && path === '/app.css') return sendAsset(response, 'app.css', 'text/css; charset=utf-8');
    if (request.method === 'GET' && path === '/app.js') return sendAsset(response, 'app.js', 'text/javascript; charset=utf-8');
    if (request.method === 'GET' && path === '/site.css') return sendAsset(response, 'site.css', 'text/css; charset=utf-8');
    if (request.method === 'GET' && path === '/site.js') return sendAsset(response, 'site.js', 'text/javascript; charset=utf-8');
    if (request.method === 'GET' && path === '/dashboard-theme.css') return sendAsset(response, 'dashboard-theme.css', 'text/css; charset=utf-8');
    if (request.method === 'GET' && path === '/health') return send(response, 200, { status: 'ok', service: 'veldriz', executionMode });
    if (request.method === 'GET' && path === '/v1/execution') return send(response, 200, await adapter.getStatus());
    if (request.method === 'GET' && path === '/v1/network') {
      try { return send(response, 200, await qorechain.getNetworkStatus()); }
      catch (error) { return send(response, 503, { connected: false, network: 'QoreChain Diana Testnet', rpcUrl: qorechain.url, error: error.message }); }
    }
    if (request.method === 'GET' && path === '/v1/ledger') return send(response, 200, { entries: await service.getLedger() });
    if (request.method === 'GET' && path === '/v1/agents') return send(response, 200, { entries: await service.listAgents() });
    if (request.method === 'POST' && path === '/v1/agents') return send(response, 201, await service.registerAgent(await readBody(request)));
    if (request.method === 'GET' && path === '/v1/evidence') return send(response, 200, { entries: await service.listEvidence() });
    if (request.method === 'GET' && path === '/v1/decisions') return send(response, 200, { entries: await service.listDecisions() });
    if (request.method === 'POST' && path === '/v1/evidence') return send(response, 201, await service.addEvidence(await readBody(request)));
    if (request.method === 'POST' && path === '/v1/decisions') return send(response, 201, await service.createDecision(await readBody(request)));
    const evidenceMatch = path.match(/^\/v1\/evidence\/([^/]+)(?:\/(revoke))?$/);
    if (evidenceMatch && request.method === 'GET' && !evidenceMatch[2]) return send(response, 200, await service.getEvidence(decodeURIComponent(evidenceMatch[1])));
    if (evidenceMatch && request.method === 'POST' && evidenceMatch[2] === 'revoke') return send(response, 200, await service.revokeEvidence(decodeURIComponent(evidenceMatch[1])));
    if (evidenceMatch && request.method === 'PUT' && !evidenceMatch[2]) return send(response, 200, await service.updateEvidence(decodeURIComponent(evidenceMatch[1]), await readBody(request)));
    const decisionMatch = path.match(/^\/v1\/decisions\/([^/]+)(?:\/(execute))?$/);
    const agentMatch = path.match(/^\/v1\/agents\/([^/]+)$/);
    if (agentMatch && request.method === 'GET') return send(response, 200, await service.getAgent(decodeURIComponent(agentMatch[1])));
    if (agentMatch && request.method === 'PATCH') return send(response, 200, await service.setAgentStatus(decodeURIComponent(agentMatch[1]), (await readBody(request)).status));
    if (decisionMatch && request.method === 'GET' && !decisionMatch[2]) return send(response, 200, await service.getDecision(decodeURIComponent(decisionMatch[1])));
    if (decisionMatch && request.method === 'POST' && decisionMatch[2] === 'execute') return send(response, 200, await service.executeDecision(decodeURIComponent(decisionMatch[1])));
    return send(response, 404, { error: { code: 'not_found', message: 'Route not found' } });
  } catch (error) {
    if (error instanceof DomainError) return send(response, error.status, { error: { code: error.code, message: error.message } });
    console.error(error);
    return send(response, 500, { error: { code: 'internal_error', message: 'Internal server error' } });
  }
});

server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  console.log(`Veldriz API listening on http://127.0.0.1:${address.port} (${executionMode} execution)`);
});
