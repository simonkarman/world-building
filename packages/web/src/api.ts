import type { Deletion, Folder, Image, McpKey, Page, PageVersion, Person, Pin, Role, World, WorldData, WorldMap } from '@world-building/core';
import { getToken, localUser, login, type WebConfig } from './auth.ts';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export type MyWorld = World & { role: Role };
export interface Me { email: string; admin: boolean; worlds: MyWorld[] }
export interface BackupInfo { name: string; kind: 'nightly' | 'manual' | 'before-restore'; createdAt: string; size: number }

const enc = encodeURIComponent;

/** Calls the web API as the signed-in person. */
export class Api {
  constructor(private readonly cfg: WebConfig) {}

  async call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
    const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
    if (this.cfg.local) headers['x-local-user'] = localUser();
    else {
      const token = await getToken(this.cfg);
      if (!token) { await login(this.cfg); throw new ApiError(401, 'Signing in'); }
      headers.authorization = `Bearer ${token}`;
    }
    const send = () => fetch(`/api${path}`, { method, headers, keepalive, body: body === undefined ? undefined : JSON.stringify(body) });
    let r = await send();
    // Too many calls at once, such as during an export: nothing has happened yet, so wait and try again.
    for (let wait = 400; r.status === 429 && wait < 7000; wait *= 2) { await new Promise((ok) => setTimeout(ok, wait)); r = await send(); }
    if (r.status === 401) { await login(this.cfg); throw new ApiError(401, 'Signing in'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, (data as { error?: string }).error ?? `Request failed (${r.status})`);
    return data as T;
  }

  me() { return this.call<Me>('GET', '/me'); }
  createWorld(f: Partial<World>) { return this.call<World>('POST', '/worlds', f); }
  people() { return this.call<Person[]>('GET', '/people'); }
  invite(email: string) { return this.call('POST', '/people', { email }); }
  resend(email: string) { return this.call('POST', `/people/${enc(email)}/resend`); }
  setPerson(email: string, p: { admin?: boolean; worlds?: Record<string, Role> }) { return this.call('PUT', `/people/${enc(email)}`, p); }
  removePerson(email: string) { return this.call('DELETE', `/people/${enc(email)}`); }
  backups() { return this.call<BackupInfo[]>('GET', '/backups'); }
  backup() { return this.call<BackupInfo>('POST', '/backups'); }
  removeBackup(name: string) { return this.call('DELETE', `/backups/${enc(name)}`); }

  /** Everything inside one world. */
  world(id: string) {
    const at = `/worlds/${id}`;
    const call = <T>(method: string, path: string, body?: unknown, keepalive?: boolean) => this.call<T>(method, at + path, body, keepalive);
    return {
      load: () => call<WorldData>('GET', ''),
      update: (f: Partial<World>) => call<World>('PUT', '', f),
      createPage: (p: { name: string; folderId?: string | null; content?: string }) => call<Page>('POST', '/pages', p),
      page: (p: string) => call<{ page: Page; content: string }>('GET', `/pages/${p}`),
      savePage: (p: string, content: string, expectedVersion: number, keepalive?: boolean) => call<Page>('PUT', `/pages/${p}`, { content, expectedVersion }, keepalive),
      renamePage: (p: string, name: string) => call<{ page: Page; updated: string[] }>('PATCH', `/pages/${p}`, { name }),
      movePage: (p: string, folderId: string | null) => call('PATCH', `/pages/${p}`, { folderId }),
      deletePage: (p: string) => call<Deletion>('DELETE', `/pages/${p}`),
      history: (p: string) => call<PageVersion[]>('GET', `/pages/${p}/versions`),
      version: (p: string, v: string) => call<{ content: string }>('GET', `/pages/${p}/versions/${v}`),
      restoreVersion: (p: string, v: string) => call<Page>('POST', `/pages/${p}/versions/${v}/restore`),
      createFolder: (f: { name: string; parentId?: string | null }) => call<Folder>('POST', '/folders', f),
      updateFolder: (f: string, patch: { name?: string; parentId?: string | null; icon?: string }) => call<Folder>('PATCH', `/folders/${f}`, patch),
      deleteFolder: (f: string) => call<Deletion>('DELETE', `/folders/${f}`),
      setOrder: (folderId: string | null, ids: string[]) => call<string[]>('PUT', '/order', { folderId, ids }),
      deleted: () => call<Deletion[]>('GET', '/deleted'),
      restoreDeleted: (d: string) => call<{ restored: string[] }>('POST', `/deleted/${d}/restore`),
      imageUrls: () => call<Record<string, string>>('GET', '/images'),
      upload: async (file: Blob, name: string): Promise<Image> => {
        const { id: image, uploadUrl } = await call<{ id: string; uploadUrl: string }>('POST', '/images', { type: file.type, size: file.size });
        const r = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': file.type }, body: file });
        if (!r.ok) throw new ApiError(r.status, 'The upload did not work. Try again.');
        return call<Image>('PUT', `/images/${image}`, { name, type: file.type });
      },
      createMap: (name: string, imageId: string) => call<WorldMap>('POST', '/maps', { name, imageId }),
      updateMap: (m: string, patch: { name?: string; pins?: Pin[]; expectedVersion?: number }) => call<WorldMap>('PATCH', `/maps/${m}`, patch),
      deleteMap: (m: string) => call('DELETE', `/maps/${m}`),
      keys: () => call<McpKey[]>('GET', '/keys'),
      createKey: (name: string, role: Role) => call<{ key: string; record: McpKey }>('POST', '/keys', { name, role }),
      revokeKey: (k: string) => call('DELETE', `/keys/${k}`),
      restore: (backup: string) => call<{ pages: number; removed: number; safety: string }>('POST', '/restore', { backup }),
    };
  }
}
export type WorldApi = ReturnType<Api['world']>;
