import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class JsonStore {
  constructor(directory) { this.directory = directory; }
  async init() {
    await mkdir(this.directory, { recursive: true });
    for (const [name, empty] of [['evidence', {}], ['decisions', {}], ['ledger', []], ['agents', {}]]) {
      try { await readFile(join(this.directory, `${name}.json`), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; await this.write(name, empty); }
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
  async read(name) { return JSON.parse(await readFile(join(this.directory, `${name}.json`), 'utf8')); }
  async write(name, value) {
    const target = join(this.directory, `${name}.json`);
    const temporary = `${target}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(temporary, target);
  }
}
