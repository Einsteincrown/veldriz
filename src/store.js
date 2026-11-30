import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class JsonStore {
  constructor(directory, { redisUrl, redisToken } = {}) {
    this.directory = directory;
    this.redisUrl = redisUrl?.replace(/\/$/, '');
    this.redisToken = redisToken;
    if (Boolean(this.redisUrl) !== Boolean(this.redisToken)) {
      throw new Error('Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to enable shared hosted storage.');
    }
  }

  async redisCommand(...command) {
    const response = await fetch(this.redisUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.redisToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(command),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.error) {
      throw new Error(`Hosted Veldriz storage request failed: ${payload.error ?? response.statusText}`);
    }
    return payload.result;
  }

  async init() {
    if (!this.redisUrl) await mkdir(this.directory, { recursive: true });
    for (const [name, empty] of [['evidence', {}], ['decisions', {}], ['ledger', []], ['agents', {}]]) {
      if (this.redisUrl) {
        const value = await this.redisCommand('GET', `veldriz:${name}`);
        if (value === null) await this.write(name, empty);
      } else {
        try { await readFile(join(this.directory, `${name}.json`), 'utf8'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; await this.write(name, empty); }
      }
    }
    const decisions = await this.read('decisions');
    let decisionsChanged = false;
    for (const decision of Object.values(decisions)) {
      if (decision.execution?.mode !== 'simulated') continue;
      decision.status = 'pending';
      delete decision.execution;
      delete decision.executedAt;
      decisionsChanged = true;
    }
    if (decisionsChanged) await this.write('decisions', decisions);
    const ledger = await this.read('ledger');
    const confirmedEntries = ledger.filter((entry) => entry.mode !== 'simulated');
    if (confirmedEntries.length !== ledger.length) await this.write('ledger', confirmedEntries);
    return this;
  }
  async read(name) {
    if (this.redisUrl) {
      const value = await this.redisCommand('GET', `veldriz:${name}`);
      if (value === null) throw new Error(`Hosted Veldriz storage key veldriz:${name} is missing.`);
      return JSON.parse(value);
    }
    return JSON.parse(await readFile(join(this.directory, `${name}.json`), 'utf8'));
  }
  async write(name, value) {
    if (this.redisUrl) {
      await this.redisCommand('SET', `veldriz:${name}`, JSON.stringify(value));
      return;
    }
    const target = join(this.directory, `${name}.json`);
    const temporary = `${target}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(temporary, target);
  }
}
