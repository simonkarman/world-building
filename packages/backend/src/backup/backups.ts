import { gunzipSync, gzipSync } from 'node:zlib';
import { NotFound, UserError } from '@world-building/core';
import type { Files } from '../store/files.ts';
import type { Op, Row, Store } from '../store/store.ts';

export type BackupKind = 'nightly' | 'manual' | 'before-restore';
export interface BackupInfo { name: string; kind: BackupKind; createdAt: string; size: number }
export interface BackupFile { exportedAt: string; count: number; rows: Row[] }

const PREFIX = 'world-building-data/';
const NAME = /^[0-9TZ-]+(-(manual|before-restore))?\.json\.gz$/;
const kindOf = (name: string): BackupKind => name.includes('-before-restore') ? 'before-restore' : name.includes('-manual') ? 'manual' : 'nightly';

/**
 * Backups of the whole table, each one gzipped JSON file:
 *   s3://world-building-backups-<account>/world-building-data/<yyyy-mm-dd>.json.gz
 *
 * They hold no texts or images, only the records that point to those files. That is enough, because
 * files are never changed and stay when a page is edited or deleted (see store/files.ts).
 */
export class Backups {
  constructor(private readonly store: Store, private readonly files: Files) {}

  async list(): Promise<BackupInfo[]> {
    return (await this.files.list(PREFIX)).filter((f) => NAME.test(f.name))
      .map((f) => ({ name: f.name, kind: kindOf(f.name), createdAt: f.at, size: f.size })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async create(kind: BackupKind): Promise<BackupInfo> {
    const exportedAt = new Date().toISOString();
    // First, before any record is read: from now on the files that exist are kept (WorldService.dropMerged).
    await this.store.write([{ put: { pk: 'BACKUPS', sk: 'LAST', data: { at: exportedAt } } }]);
    const rows = await this.store.scan();
    const body = gzipSync(JSON.stringify({ exportedAt, count: rows.length, rows } satisfies BackupFile));
    const name = kind === 'nightly' ? `${exportedAt.slice(0, 10)}.json.gz` : `${exportedAt.slice(0, 19).replace(/:/g, '-')}Z-${kind}.json.gz`;
    await this.files.put(PREFIX + name, body, 'application/gzip');
    return { name, kind, createdAt: exportedAt, size: body.length };
  }
  async read(name: string): Promise<BackupFile> {
    const file = JSON.parse(gunzipSync(await this.files.get(PREFIX + check(name))).toString('utf8')) as BackupFile;
    if (!Array.isArray(file.rows)) throw new UserError('This is not a backup.');
    return file;
  }
  async remove(name: string) { await this.files.remove(PREFIX + check(name)); }

  /**
   * Puts one world back as it was: its settings, folders, pages, history, images and maps. People
   * and MCP keys stay as they are now, and so do other worlds. Makes a backup first, so this can be undone.
   */
  async restore(name: string, worldId: string): Promise<{ pages: number; removed: number; safety: string }> {
    const pk = `WORLD#${worldId}`, now = Date.now() / 1000;
    const ours = (r: Row) => r.pk === pk && !r.sk.startsWith('MEMBER#') && !r.sk.startsWith('KEY#');
    const { rows } = await this.read(name);
    const world = rows.find((r) => r.pk === 'WORLDS' && r.sk === pk);
    if (!world) throw new NotFound('This world is not in that backup.');
    const wanted = rows.filter((r) => ours(r) && !(r.expiresAt && r.expiresAt <= now));
    const safety = await this.create('before-restore');
    const current = (await this.store.query(pk)).filter(ours);
    const keep = new Set(wanted.map((r) => r.sk));
    const versions = new Map(current.map((r) => [r.sk, r.version ?? 0]));
    const puts = wanted.map((r): Op => {
      if (r.version === undefined) return { put: r };
      // Higher than both, so an editor that is still open can't save over the restored text.
      const version = Math.max(r.version, versions.get(r.sk) ?? 0) + 1;
      return { put: { ...r, version, data: { ...(r.data as object), version } } };
    });
    const gone = current.filter((r) => !keep.has(r.sk));
    await this.store.bulk([{ put: world }, ...puts, ...gone.map((r): Op => ({ delete: { pk: r.pk, sk: r.sk } }))]);
    return { pages: wanted.filter((r) => r.sk.startsWith('PAGE#')).length, removed: gone.filter((r) => r.sk.startsWith('PAGE#')).length, safety: safety.name };
  }
}
function check(name: string) { if (!NAME.test(name)) throw new UserError(`Not a backup: ${name}.`); return name; }
