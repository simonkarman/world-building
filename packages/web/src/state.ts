import { WorldView, nameKey, type Page, type Role } from '@world-building/core';
import type { Api, Me, WorldApi } from './api.ts';
import type { WebConfig } from './auth.ts';
import { attempt, local, toast } from './ui.ts';

/** What the app is showing. One world at a time. */
export const S = {
  cfg: undefined as unknown as WebConfig,
  api: undefined as unknown as Api,
  me: undefined as unknown as Me,
  world: undefined as unknown as WorldApi,
  view: undefined as unknown as WorldView,
  role: 'viewer' as Role,
  urls: {} as Record<string, string>,
  /** Open tabs: "page/<id>", "timeline", "graph", "graph/<page id>", "maps", "map/<id>" or "settings". */
  tabs: [] as string[],
  active: undefined as string | undefined,
  /** Pages that are open in edit mode. */
  editing: new Set<string>(),
};
export const canEdit = () => S.role === 'editor';
export const worldId = () => S.view.data.world.id;
/** The tab on screen. With no tab open, that is the first page of the world. */
export const showing = (): string | undefined => { if (S.active) return S.active; const first = S.view.inOrder()[0]; return first && `page/${first.id}`; };

let onChange: () => void = () => undefined;
export const whenChanged = (fn: () => void) => { onChange = fn; };
export const changed = () => onChange();

/** Reads the world again, after a change here or somewhere else. */
export async function reload() {
  const before = S.view?.data.images.length;
  const data = await S.world.load();
  S.view = new WorldView(data);
  if (data.images.length !== before) await loadUrls();
  S.tabs = S.tabs.filter(exists);
  if (S.active && !S.tabs.includes(S.active)) S.active = S.tabs.at(-1);
  changed();
}
export async function loadUrls() { S.urls = S.view.data.images.length ? await S.world.imageUrls() : {}; }

const exists = (key: string) => {
  const [kind, id] = key.split('/');
  return !id || (kind === 'map' ? S.view.data.maps.some((m) => m.id === id) : !!S.view.page(id));
};

/** Does something, then shows the world as it is now. */
export async function change<T>(fn: () => Promise<T>, done?: string): Promise<T | undefined> {
  const r = await attempt(async () => ({ value: await fn() }));
  await attempt(reload);
  if (r && done) toast(done);
  return r?.value;
}

/* ---------- tabs ---------- */
const tabsKey = () => `tabs:${worldId()}`;
export function restoreTabs() {
  try { S.tabs = (JSON.parse(local.get(tabsKey()) ?? '[]') as string[]).filter(exists); } catch { S.tabs = []; }
  S.active = S.tabs.at(-1);
}
/**
 * Shows something. It takes the place of the tab you are in, like following a link, unless you are
 * writing there or ask for a new tab. What is open already just comes forward.
 */
export function openTab(key: string, edit = false, newTab = false) {
  if (!exists(key)) { toast('That page does not exist any more.'); return; }
  if (!S.tabs.includes(key)) {
    const at = S.active ? S.tabs.indexOf(S.active) : -1, writing = !!S.active?.startsWith('page/') && S.editing.has(S.active.slice(5));
    if (at >= 0 && !writing && !newTab) S.tabs[at] = key; else S.tabs.splice(at < 0 ? S.tabs.length : at + 1, 0, key);
  }
  S.active = key;
  if (edit && canEdit()) S.editing.add(key.split('/')[1]);
  local.set(tabsKey(), JSON.stringify(S.tabs));
  const hash = `#/${worldId()}/${key}`;
  if (location.hash !== hash) history.pushState(null, '', hash);
  changed();
}
export function closeTab(key: string) {
  const i = S.tabs.indexOf(key);
  S.tabs = S.tabs.filter((t) => t !== key);
  S.editing.delete(key.split('/')[1]);
  local.set(tabsKey(), JSON.stringify(S.tabs));
  if (S.active === key) S.active = S.tabs[Math.min(i, S.tabs.length - 1)];
  history.replaceState(null, '', `#/${worldId()}${S.active ? `/${S.active}` : ''}`);
  changed();
}
export function closeAllTabs(except?: string) {
  S.tabs = S.tabs.filter((t) => t === except);
  S.editing.clear();
  S.active = S.tabs[0];
  local.set(tabsKey(), JSON.stringify(S.tabs));
  history.replaceState(null, '', `#/${worldId()}${S.active ? `/${S.active}` : ''}`);
  changed();
}
export const openPage = (p: Pick<Page, 'id'>, edit = false) => openTab(`page/${p.id}`, edit);

/** Makes a page and opens it to write. Without a name it is called Untitled until you name it. */
export async function newPage(folderId: string | null, name?: string) {
  let n = name ?? 'Untitled';
  for (let i = 2; !name && S.view.byName(n); i++) n = `Untitled ${i}`;
  const p = await change(() => S.world.createPage({ name: n, folderId }));
  if (p) openPage(p, true);
}
export const samePage = (a: string, b: string) => nameKey(a) === nameKey(b);
