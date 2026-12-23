import { Forbidden, LENS_COLOURS, NotFound, STORY, UserError, checkName, isLensId, type Lens, type McpKey, type Role, type World } from '@world-building/core';
import { hashKey, newId, newKey } from './keys.ts';
import { checkIcon } from './service.ts';
import type { Row, Store } from './store/store.ts';

type Member = { email: string; worldId: string; role: Role };
const EMAIL = /^[^\s@#]+@[^\s@#]+\.[^\s@#]+$/;
export function checkEmail(raw: unknown): string {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw new UserError('That is not an email address.');
  return email;
}
export function checkRole(raw: unknown): Role {
  if (raw !== 'viewer' && raw !== 'editor') throw new UserError('A role is viewer or editor.');
  return raw;
}

/**
 * The worlds, and who may use them. A person has a role in each world they are added to; admins can
 * edit every world. An MCP key belongs to one world and has a role there.
 */
export class Access {
  constructor(private readonly store: Store) {}

  async worlds(): Promise<World[]> { return (await this.store.query('WORLDS')).map((r) => r.data as World).sort((a, b) => a.name.localeCompare(b.name)); }

  async worldsOf(email: string, admin: boolean): Promise<(World & { role: Role })[]> {
    const all = await this.worlds();
    if (admin) return all.map((w) => ({ ...w, role: 'editor' as const }));
    const roles = new Map((await this.store.find(`USER#${email}`)).map((r) => { const m = r.data as Member; return [m.worldId, m.role]; }));
    return all.flatMap((w) => { const role = roles.get(w.id); return role ? [{ ...w, role }] : []; });
  }

  /** The person's role in a world. Read straight from the table, so taking away access works at once. */
  async roleIn(worldId: string, email: string, admin: boolean): Promise<Role> {
    if (admin) return 'editor';
    const m = (await this.store.get(`WORLD#${worldId}`, `MEMBER#${email}`))?.data as Member | undefined;
    if (!m) throw new Forbidden('You don\'t have access to this world.');
    return m.role;
  }

  async createWorld(fields: Record<string, unknown>): Promise<World> {
    const w = applyWorld({ id: newId('w'), name: '', createdAt: new Date().toISOString() }, { name: '', ...fields });
    await this.store.write([{ put: { pk: 'WORLDS', sk: `WORLD#${w.id}`, data: w }, ifNew: true }]);
    return w;
  }
  async updateWorld(id: string, fields: Record<string, unknown>): Promise<World> {
    const r = await this.store.get('WORLDS', `WORLD#${id}`);
    if (!r) throw new NotFound('That world does not exist.');
    const w = applyWorld(r.data as World, fields);
    await this.store.write([{ put: { ...r, data: w } }]);
    return w;
  }

  /* ---------- people ---------- */

  /** Everyone's roles: email, then world, then role. */
  async roles(): Promise<Map<string, Record<string, Role>>> {
    const out = new Map<string, Record<string, Role>>();
    for (const w of await this.worlds()) for (const r of await this.store.query(`WORLD#${w.id}`, 'MEMBER#')) {
      const m = r.data as Member;
      out.set(m.email, { ...out.get(m.email), [w.id]: m.role });
    }
    return out;
  }
  /** Gives a person exactly these roles and no others. */
  async setRoles(email: string, roles: Record<string, unknown>) {
    const worlds = await this.worlds();
    for (const id of Object.keys(roles)) if (!worlds.some((w) => w.id === id)) throw new NotFound('That world does not exist.');
    await this.store.bulk(worlds.map((w) => {
      const pk = `WORLD#${w.id}`, sk = `MEMBER#${email}`;
      if (!Object.hasOwn(roles, w.id)) return { delete: { pk, sk } };
      return { put: { pk, sk, gsi1pk: `USER#${email}`, data: { email, worldId: w.id, role: checkRole(roles[w.id]) } satisfies Member } };
    }));
  }

  /* ---------- MCP keys ---------- */

  async keys(worldId: string): Promise<McpKey[]> { return (await this.store.query(`WORLD#${worldId}`, 'KEY#')).map((r) => r.data as McpKey).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  /** The key itself is only in this answer; it can't be shown again. */
  async createKey(worldId: string, name: unknown, role: unknown, by: string): Promise<{ key: string; record: McpKey }> {
    const k = newKey();
    const record: McpKey = { id: newId('k'), worldId, name: checkName(name, 'key'), role: checkRole(role), keyHint: k.keyHint, createdAt: new Date().toISOString(), createdBy: by };
    await this.store.write([{ put: { pk: `WORLD#${worldId}`, sk: `KEY#${record.id}`, gsi1pk: `KEY#${k.keyHash}`, version: 1, data: record }, ifNew: true }]);
    return { key: k.key, record };
  }
  async revokeKey(worldId: string, id: string) { await this.store.write([{ delete: { pk: `WORLD#${worldId}`, sk: `KEY#${id}` } }]); }
  async findKey(key: string): Promise<McpKey | undefined> {
    const hit = (await this.store.find(`KEY#${hashKey(key)}`))[0];
    // The index can lag behind; the record itself says whether the key still works.
    const row = hit && await this.store.get(hit.pk, hit.sk);
    if (!row) return undefined;
    const k = row.data as McpKey, now = new Date().toISOString();
    if (!k.lastSeen || Date.parse(now) - Date.parse(k.lastSeen) > 15 * 60_000) await this.touch(row, k, now);
    return k;
  }
  private async touch(row: Row, k: McpKey, at: string) {
    // Only when it still exists, or this would bring back a key that was revoked a moment ago.
    await this.store.write([{ put: { ...row, data: { ...k, lastSeen: at } }, ifVersion: 1 }]).catch(() => undefined);
  }
}

function checkLenses(raw: unknown): Lens[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new UserError('A world can have at most 12 lenses.');
  const seen = new Set<string>();
  return raw.map((l: Partial<Lens>): Lens => {
    const id = String(l?.id ?? '').trim().toLowerCase().replace(/\s+/g, '-');
    if (id === STORY) throw new UserError('Story is the text of the page itself, so it can\'t be a lens.');
    if (!isLensId(id)) throw new UserError('A lens name has letters, numbers and dashes, and starts with a letter.');
    if (seen.has(id)) throw new UserError(`There is already a lens called ${id}.`);
    seen.add(id);
    if (!LENS_COLOURS.includes(l.colour!)) throw new UserError(`A lens is ${LENS_COLOURS.join(', ')}.`);
    const note = String(l.note ?? '').trim();
    if (note.length > 1000) throw new UserError('Keep the text about a lens under 1000 characters.');
    return { id, colour: l.colour!, note: note || undefined, sidebar: l.sidebar !== false };
  });
}

function applyWorld(w: World, f: Record<string, unknown>): World {
  const next = { ...w };
  if (f.name !== undefined) next.name = checkName(f.name, 'world');
  if (f.icon !== undefined) next.icon = checkIcon(f.icon);
  if (f.lenses !== undefined) next.lenses = checkLenses(f.lenses);
  for (const k of ['description', 'instructions'] as const) if (f[k] !== undefined) {
    const text = String(f[k] ?? '').trim();
    if (text.length > 10_000) throw new UserError(`Keep the ${k} under 10,000 characters.`);
    next[k] = text || undefined;
  }
  return next;
}
