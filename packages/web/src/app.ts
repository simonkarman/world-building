import { Api } from './api.ts';
import type { WebConfig } from './auth.ts';
import { mountGraph } from './graph.ts';
import { IC } from './icons.ts';
import { mountMap, mountMaps } from './maps.ts';
import { flush, forgetPages, mountPage, type Mounted } from './page.ts';
import { mountSettings, newWorld, settingsHooks } from './settings.ts';
import { accountMenu, bindSidebar, goTo, paintSidebar, reveal, sidebarHooks } from './sidebar.ts';
import { S, canEdit, closeAllTabs, closeTab, loadUrls, newPage, openTab, reload, restoreTabs, showing, whenChanged, worldId } from './state.ts';
import { mountTimeline } from './timeline.ts';
import { $, attempt, esc, local, menu } from './ui.ts';

const SCREENS: Record<string, string> = { timeline: 'Timeline', graph: 'Graph', maps: 'Maps', settings: 'Settings' };
let mounted: { key: string; view: Mounted } | undefined;
let shown: string | undefined;

export async function startApp(cfg: WebConfig) {
  S.cfg = cfg;
  S.api = new Api(cfg);
  settingsHooks.worlds = async (go) => { S.me = await S.api.me(); if (go) await openWorld(go); else paint(); };
  sidebarHooks.switchTo = (id) => void attempt(() => openWorld(id));
  sidebarHooks.close = () => $('#app').classList.remove('side');
  whenChanged(paint);
  S.me = await S.api.me();
  const first = S.me.worlds.find((w) => w.id === (location.hash.split('/')[1] ?? '')) ?? S.me.worlds.find((w) => w.id === local.get('world')) ?? S.me.worlds[0];
  if (!first) { noWorlds(); return; }
  await openWorld(first.id, true);
  addEventListener('popstate', () => void route());
  addEventListener('keydown', keys);
  addEventListener('click', newTabClick);
  addEventListener('auxclick', newTabClick);
  // An AI may be writing in the same world.
  const look = () => { if (!document.hidden) void reload().catch(() => undefined); };
  addEventListener('focus', look);
  setInterval(look, 30_000);
  setInterval(() => void loadUrls().then(paint, () => undefined), 45 * 60_000); // image links last an hour
}

function noWorlds() {
  $('#app').className = 'lone';
  $('#app').innerHTML = `<div class="empty"><h1>${S.me.admin ? 'Start your first world' : 'No worlds yet'}</h1><p>${S.me.admin ? 'A world holds pages, a timeline and maps.' : `Ask an admin to add ${esc(S.me.email)} to a world.`}</p>
    ${S.me.admin ? '<button class="btn primary" data-new>New world</button>' : '<button class="btn" data-again>Try again</button>'}<button class="btn" data-me>Account</button></div>`;
  $('[data-me]').onclick = (e) => menu(e.currentTarget as HTMLElement, accountMenu());
  const n = document.querySelector<HTMLElement>('[data-new]'), again = document.querySelector<HTMLElement>('[data-again]');
  if (n) n.onclick = newWorld;
  if (again) again.onclick = () => location.reload();
}

async function openWorld(id: string, first = false) {
  if (!first && !(await flush())) return;
  const w = S.me.worlds.find((x) => x.id === id)!;
  mounted?.view.dispose();
  mounted = undefined;
  shown = undefined;
  S.editing.clear();
  forgetPages();
  S.world = S.api.world(id);
  S.role = w.role;
  S.view = undefined as never;
  S.tabs = [];
  S.active = undefined;
  whenChanged(() => undefined);
  await reload();
  whenChanged(paint);
  local.set('world', id);
  shell();
  restoreTabs();
  if (location.hash.startsWith(`#/${id}/`)) await route();
  else { history.replaceState(null, '', `#/${id}${S.active ? `/${S.active}` : ''}`); paint(); }
}

function shell() {
  $('#app').className = local.get('sidebar') === 'closed' && innerWidth > 760 ? 'noside' : '';
  $('#app').innerHTML = `<aside class="sidebar" id="sidebar" aria-label="World"></aside><div class="shade"></div>
    <div class="work"><div class="tabbar"><button class="ib bar" id="sidebtn" aria-label="Pages">${IC.sidebar}</button><div class="tabs" role="tablist"></div><button class="ib" id="closeall" title="Close all tabs" aria-label="Close all tabs" hidden>${IC.closeAll}</button><span class="bar barend"><a class="ib" id="barset" href="#/${worldId()}/settings" aria-label="Settings">${IC.gear}</a><button class="ib" id="barme" aria-label="Account">${IC.user}</button></span></div><main id="main"></main></div>`;
  bindSidebar($('#sidebar'));
  $('.shade').onclick = () => $('#app').classList.remove('side');
  // Only on a phone, where the sidebar is out of sight.
  $('#sidebtn').onclick = () => $('#app').classList.toggle('side');
  $('#barme').onclick = (e) => menu(e.currentTarget as HTMLElement, accountMenu());
  $('#closeall').onclick = () => void closeAll();
  const tabs = $('.tabs');
  tabs.onclick = (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (!t) return;
    if ((e.target as HTMLElement).closest('[data-close]')) void close(t.dataset.tab!);
    else openTab(t.dataset.tab!);
  };
  tabs.oncontextmenu = (e) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (!key) return;
    e.preventDefault();
    menu({ x: e.clientX, y: e.clientY }, [
      { label: 'Close', run: () => void close(key) },
      ...(S.tabs.length > 1 ? [{ label: 'Close others', run: () => void closeAll(key) }] : []),
      { label: 'Close all', run: () => void closeAll() },
    ]);
  };
  tabs.onauxclick = (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]'); if (t && e.button === 1) void close(t.dataset.tab!); };
}
const closeAll = async (except?: string) => { if (await flush()) closeAllTabs(except); };
/** Ctrl, Cmd or the middle button on a link inside the app: a new tab here, not in the browser. */
function newTabClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#/"]');
  if (!a || !(e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey)))) return;
  const [, w, ...rest] = a.getAttribute('href')!.split('/');
  if (w !== worldId()) return;
  e.preventDefault();
  openTab(rest.join('/'), false, true);
}
const close = async (key: string) => { if (key !== S.active || await flush()) closeTab(key); };

/** Links are normal addresses: #/<world>/<tab>. */
async function route() {
  const [, w, ...rest] = location.hash.split('/'), key = rest.join('/');
  if (w && w !== worldId() && S.me.worlds.some((x) => x.id === w)) { await openWorld(w); return; }
  const kind = rest[0];
  if (!key) { S.active = undefined; paint(); } else if (kind in SCREENS || kind === 'page' || kind === 'map') openTab(key);
}

const title = (key: string) => {
  const [kind, id] = key.split('/');
  if (kind === 'page') return S.view.page(id)?.name ?? '';
  if (kind === 'map') return S.view.data.maps.find((m) => m.id === id)?.name ?? '';
  return id ? `Graph: ${S.view.page(id)?.name}` : SCREENS[kind];
};

function paint() {
  if (!document.querySelector('#main')) return;
  const active = showing(), main = $('#main');
  if (S.active && active && active !== shown && active.startsWith('page/')) reveal(active.slice(5));
  paintSidebar($('#sidebar'));
  $('.tabs').innerHTML = S.tabs.map((k) => `<div class="tab" data-tab="${esc(k)}" role="tab" tabindex="0" aria-selected="${k === S.active}"><span>${esc(title(k))}</span><button data-close aria-label="Close ${esc(title(k))}">${IC.x}</button></div>`).join('');
  $('#closeall').hidden = S.tabs.length < 2;
  $('#barset').toggleAttribute('aria-current', active === 'settings');
  if (active !== shown) { $('.tabs [aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); $('#sidebar [aria-current]')?.scrollIntoView({ block: 'nearest' }); }
  shown = active;
  document.title = active ? `${title(active)} · ${S.view.data.world.name}` : S.view.data.world.name;
  if (mounted && mounted.key === active) { mounted.view.refresh(); return; }
  mounted?.view.dispose();
  mounted = undefined;
  if (!active) {
    main.innerHTML = `<div class="empty"><h1>${esc(S.view.data.world.name)}</h1><p>No pages yet.</p>${canEdit() ? '<button class="btn primary" data-first>Write the first page</button>' : ''}</div>`;
    const b = main.querySelector<HTMLElement>('[data-first]');
    if (b) b.onclick = () => void newPage(null);
    return;
  }
  const [kind, id] = active.split('/'), root = document.createElement('div');
  root.className = 'view';
  main.replaceChildren(root);
  mounted = { key: active, view: kind === 'page' ? mountPage(root, id) : kind === 'timeline' ? mountTimeline(root) : kind === 'graph' ? mountGraph(root, id) : kind === 'maps' ? mountMaps(root) : kind === 'map' ? mountMap(root, id) : mountSettings(root) };
}

function keys(e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey, typing = (e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true],dialog');
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]')) goTo(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void flush(); }
  else if (!mod && !e.altKey && !typing && e.key === 'e' && canEdit() && showing()?.startsWith('page/')) { e.preventDefault(); openTab(showing()!, true); }
  else if (e.key === 'Enter' && (e.target as HTMLElement).matches('.tab')) openTab((e.target as HTMLElement).dataset.tab!);
}
