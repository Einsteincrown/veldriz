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
const bodyLimit = 1024 * 1024;
const publicDir = resolve(root, 'public');

let application;
let initialization;

async function getApplication() {
  if (application) return application;
  if (!initialization) initialization = (async () => {
    const hosted = process.env.VERCEL === '1';
    const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
    const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (hosted && (!redisUrl || !redisToken)) {
      throw new DomainError(503, 'storage_not_configured', 'Configure UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in Vercel to enable persistent API storage.');
    }
    const dataDirectory = process.env.VELDRIZ_DATA_DIR
      ?? (hosted ? '/tmp/veldriz-data' : resolve(root, 'data'));
    const store = await new JsonStore(dataDirectory, { redisUrl, redisToken }).init();
    const adapter = new QoreChainAdapter();
    application = {
      executionMode: 'onchain',
      adapter,
      service: createService(store, adapter),
      qorechain: new QoreChainRpc(),
    };
    return application;
  })();
  try { return await initialization; }
  catch (error) { initialization = undefined; throw error; }
}

async function readBody(request) {
  if (request.body !== undefined) {
    const parsedBody = request.body;
    if (typeof parsedBody === 'string' || Buffer.isBuffer(parsedBody)) {
      if (Buffer.byteLength(parsedBody) > bodyLimit) throw new DomainError(413, 'body_too_large', 'Request body exceeds 1 MiB');
      try { return JSON.parse(parsedBody.toString()); }
      catch { throw new DomainError(400, 'invalid_json', 'Request body must be valid JSON'); }
    }
    if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
      if (Buffer.byteLength(JSON.stringify(parsedBody)) > bodyLimit) throw new DomainError(413, 'body_too_large', 'Request body exceeds 1 MiB');
      return parsedBody;
    }
    throw new DomainError(400, 'invalid_json', 'Request body must be a JSON object');
  }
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

export async function handler(request, response) {
  try {
    const { executionMode, adapter, service, qorechain } = await getApplication();
    const url = new URL(request.url, `http://${request.headers.host ?? 'localhost'}`);
    const path = url.pathname;
    if (request.method === 'GET' && path === '/') return sendAsset(response, 'index.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && (path === '/app' || path === '/app/')) return sendAsset(response, 'workspace.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && (path === '/qorex-demo' || path === '/qorex-demo/')) return sendAsset(response, 'qorex-demo.html', 'text/html; charset=utf-8');
    if (request.method === 'GET' && path === '/favicon.svg') return sendAsset(response, 'favicon.svg', 'image/svg+xml');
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
    const decisionMatch = path.match(/^\/v1\/decisions\/([^/]+)(?:\/(prepare|transaction|confirm|execute))?$/);
    const agentMatch = path.match(/^\/v1\/agents\/([^/]+)$/);
    if (agentMatch && request.method === 'GET') return send(response, 200, await service.getAgent(decodeURIComponent(agentMatch[1])));
    if (agentMatch && request.method === 'PATCH') return send(response, 200, await service.setAgentStatus(decodeURIComponent(agentMatch[1]), (await readBody(request)).status));
    if (decisionMatch && request.method === 'GET' && !decisionMatch[2]) return send(response, 200, await service.getDecision(decodeURIComponent(decisionMatch[1])));
    if (decisionMatch && request.method === 'POST' && decisionMatch[2] === 'prepare') return send(response, 200, await service.prepareDecision(decodeURIComponent(decisionMatch[1])));
    if (decisionMatch && request.method === 'POST' && decisionMatch[2] === 'transaction') return send(response, 200, await service.buildDecisionTransaction(decodeURIComponent(decisionMatch[1]), await readBody(request)));
    if (decisionMatch && request.method === 'POST' && decisionMatch[2] === 'confirm') return send(response, 200, await service.confirmDecision(decodeURIComponent(decisionMatch[1]), (await readBody(request)).transactionId));
    if (decisionMatch && request.method === 'POST' && decisionMatch[2] === 'execute') return send(response, 410, { error: { code: 'wallet_execution_required', message: 'Use the wallet prepare and confirmation flow to execute a decision.' } });
    return send(response, 404, { error: { code: 'not_found', message: 'Route not found' } });
  } catch (error) {
    if (error instanceof DomainError) return send(response, error.status, { error: { code: error.code, message: error.message } });
    console.error(error);
    return send(response, 500, { error: { code: 'internal_error', message: 'Internal server error' } });
  }
}

if (process.env.VERCEL !== '1') {
  const port = Number(process.env.PORT ?? 8787);
  createServer(handler).listen(port, '127.0.0.1', () => {
    console.log(`Veldriz API listening on http://127.0.0.1:${port} (onchain execution)`);
  });
}
