import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('HTTP workflow registers agents and enforces active status for decision requests', async (t) => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const directory = await mkdtemp(join(tmpdir(), 'veldriz-http-test-'));
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', VELDRIZ_DATA_DIR: directory, QORECHAIN_CONTRACT_ADDRESS: '', DEPLOYER_MNEMONIC: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    await new Promise((resolveExit) => child.once('exit', resolveExit));
    await rm(directory, { recursive: true, force: true });
  });

  let output = '';
  const port = await new Promise((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start. Output: ${output}`)), 10000);
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+) \(onchain execution\)/);
      if (match) { clearTimeout(timer); resolvePort(Number(match[1])); }
    });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited with code ${code}. Output: ${output}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const registerResponse = await fetch(`${base}/v1/agents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'http-agent', name: 'HTTP Agent' }),
  });
  assert.equal(registerResponse.status, 201);
  assert.equal((await (await fetch(`${base}/v1/agents`)).json()).entries[0].id, 'http-agent');

  const evidenceResponse = await fetch(`${base}/v1/evidence`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: 'HTTP fixture', content: 'Valid source' }),
  });
  const item = await evidenceResponse.json();
  const pauseResponse = await fetch(`${base}/v1/agents/http-agent`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'paused' }),
  });
  assert.equal(pauseResponse.status, 200);
  const decisionResponse = await fetch(`${base}/v1/decisions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ agentId: 'http-agent', action: { type: 'review' }, evidenceIds: [item.id] }),
  });
  assert.equal(decisionResponse.status, 409);
  assert.equal((await decisionResponse.json()).error.code, 'agent_paused');
});

test('on-chain mode is announced accurately and stays unready without a vault address', async (t) => {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const directory = await mkdtemp(join(tmpdir(), 'veldriz-onchain-test-'));
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', VELDRIZ_DATA_DIR: directory, QORECHAIN_CONTRACT_ADDRESS: '', DEPLOYER_MNEMONIC: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    await new Promise((resolveExit) => child.once('exit', resolveExit));
    await rm(directory, { recursive: true, force: true });
  });

  let output = '';
  const port = await new Promise((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start. Output: ${output}`)), 10000);
    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+) \(onchain execution\)/);
      if (match) { clearTimeout(timer); resolvePort(Number(match[1])); }
    });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited with code ${code}. Output: ${output}`)); });
  });
  const response = await fetch(`http://127.0.0.1:${port}/v1/execution`);
  const status = await response.json();
  assert.equal(status.mode, 'onchain');
  assert.equal(status.ready, false);
  assert.match(status.error, /QORECHAIN_CONTRACT_ADDRESS/);
});
