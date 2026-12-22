import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConditionFailed, type Op, type Row, type Store } from './store.ts';

/** Records in memory, for tests. With a file they are kept on disk too, for local runs. */
export class MemoryStore implements Store {
  private readonly rows = new Map<string, Row>();
  constructor(private readonly file?: string) {
    if (!file) return;
    try { for (const r of JSON.parse(readFileSync(file, 'utf8')) as Row[]) this.rows.set(key(r), r); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  private all() { const now = Date.now() / 1000; return [...this.rows.values()].filter((r) => !r.expiresAt || r.expiresAt > now); }
  private sorted(rows: Row[]) { return rows.sort((a, b) => (a.sk < b.sk ? -1 : 1)).map((r) => structuredClone(r)); }

  async get(pk: string, sk: string) { const r = this.rows.get(key({ pk, sk })); return r && structuredClone(r); }
  async query(pk: string, prefix = '') { return this.sorted(this.all().filter((r) => r.pk === pk && r.sk.startsWith(prefix))); }
  async find(gsi1pk: string) { return this.sorted(this.all().filter((r) => r.gsi1pk === gsi1pk)); }
  async scan() { return this.sorted(this.all()); }
  async write(ops: Op[]) {
    if (ops.length > 100) throw new Error('Too many operations for one write');
    ops.forEach((op, i) => {
      const cur = this.rows.get(key('put' in op ? op.put : op.delete));
      if ('ifNew' in op && op.ifNew && cur) throw new ConditionFailed(i);
      if (op.ifVersion !== undefined && cur?.version !== op.ifVersion) throw new ConditionFailed(i);
    });
    await this.bulk(ops);
  }
  async bulk(ops: Op[]) {
    for (const op of ops) {
      // Through JSON, like the real table: undefined fields are dropped.
      if ('put' in op) this.rows.set(key(op.put), JSON.parse(JSON.stringify(op.put)) as Row);
      else this.rows.delete(key(op.delete));
    }
    if (this.file) {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.rows.values()], null, 1));
      renameSync(`${this.file}.tmp`, this.file);
    }
  }
}
const key = (r: { pk: string; sk: string }) => `${r.pk}\n${r.sk}`;
