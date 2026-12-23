import { TOP, nameKey, type Folder, type Page } from '@world-building/core';
import { logout } from './auth.ts';
import { IC } from './icons.ts';
import { lensDots } from './lenses.ts';
import { deletePage } from './page.ts';
import { S, canEdit, change, newPage, openPage, openTab, worldId } from './state.ts';
import { $, ask, attempt, confirm, dialog, esc, local, menu, plural, toast } from './ui.ts';

const openKey = () => `open:${worldId()}`;
let open = new Set<string>(), openFor = '';
const opened = () => {
  if (openFor !== worldId()) { openFor = worldId(); try { open = new Set(JSON.parse(local.get(openKey()) ?? '[]') as string[]); } catch { open = new Set(); } }
  return open;
};
const setOpen = (id: string, on: boolean) => { if (on) opened().add(id); else opened().delete(id); local.set(openKey(), JSON.stringify([...open])); };

/** Which world is chosen next, set by the app. */
export const sidebarHooks = { switchTo: (_id: string) => undefined as void, close: () => undefined as void };

const narrow = matchMedia('(max-width:760px)');
/** Closed to a strip of icons. On a phone the sidebar is out of sight instead. */
const isStrip = () => $('#app').classList.contains('noside') && !narrow.matches;
export function setSidebar(root: HTMLElement, on: boolean) {
  $('#app').classList.toggle('noside', !on);
  local.set('sidebar', on ? 'open' : 'closed');
  paintSidebar(root);
}

/** The closed sidebar: folders open it again, the screens below just open. */
function paintStrip(root: HTMLElement) {
  const { world } = S.view.data, [kind, id] = S.active?.split('/') ?? [];
  let top = kind === 'page' ? S.view.folder(S.view.page(id)?.folderId) : undefined;
  while (top?.parentId) top = S.view.folder(top.parentId);
  const screen = (key: string, icon: string, label: string) => `<a class="ib" href="#/${world.id}/${key}" title="${label}" aria-label="${label}" ${kind === key || (key === 'maps' && kind === 'map') ? 'aria-current="page"' : ''}>${icon}</a>`;
  root.innerHTML = `<div class="shead"><button class="ib" data-do="open" title="${esc(world.name)}" aria-label="Open the sidebar">${world.icon ? `<span class="emoji">${esc(world.icon)}</span>` : IC.sidebar}</button></div>
    <div class="tree"><button class="ib" data-do="find" title="Go to page (Ctrl K)" aria-label="Go to page">${IC.search}</button>
      ${S.view.foldersIn(null).map((f) => `<button class="ib" data-show="${f.id}" title="${esc(f.name)}" aria-label="Open folder ${esc(f.name)}" ${f === top ? 'aria-current="true"' : ''}>${f.icon ? `<span class="emoji">${esc(f.icon)}</span>` : `<span class="letter">${esc([...f.name][0].toUpperCase())}</span>`}</button>`).join('')}</div>
    <nav class="screens" aria-label="Screens">${screen('timeline', IC.timeline, 'Timeline')}${screen('graph', IC.graph, 'Graph')}${screen('maps', IC.map, 'Maps')}${screen('settings', IC.gear, 'Settings')}
      <button class="ib" data-do="me" title="${esc(S.me.email)}" aria-label="Account">${IC.user}</button></nav>`;
}

export function paintSidebar(root: HTMLElement) {
  if (isStrip()) { paintStrip(root); return; }
  const { world } = S.view.data, many = S.me.worlds.length > 1, scroll = root.querySelector('.tree')?.scrollTop ?? 0;
  const active = S.active?.split('/') ?? [];
  const pageRow = (p: Page, d: number) => `<li><a class="trow" style="--d:${d}" draggable="${canEdit()}" data-page="${p.id}" href="#/${world.id}/page/${p.id}" ${active[0] === 'page' && active[1] === p.id ? 'aria-current="page"' : ''}><span class="tn">${esc(p.name)}</span>${lensDots(p)}</a></li>`;
  const folderRow = (f: Folder, d: number): string => {
    const on = opened().has(f.id);
    return `<li><div class="trow folder" style="--d:${d}" draggable="${canEdit()}" data-folder="${f.id}"><button class="tbtn" data-toggle="${f.id}" aria-expanded="${on}"><span class="chev">${IC.chev}</span>${f.icon ? `<span class="emoji">${esc(f.icon)}</span>` : ''}<span class="tn">${esc(f.name)}</span></button>
      ${canEdit() ? `<span class="tacts"><button class="ib" data-more="${f.id}" aria-label="More for ${esc(f.name)}">${IC.dots}</button><button class="ib" data-new="${f.id}" aria-label="New page in ${esc(f.name)}" title="New page">${IC.plus}</button></span>` : ''}</div>
      ${on ? `<ul>${level(f.id, d + 1) || `<li class="tempty" data-empty="${f.id}" style="--d:${d + 1}">Empty</li>`}</ul>` : ''}</li>`;
  };
  const level = (id: string | null, d: number) => S.view.children(id).map((c) => c.kind === 'folder' ? folderRow(c.item, d) : pageRow(c.item, d)).join('');
  const screen = (key: string, icon: string, label: string) => `<a class="trow" href="#/${world.id}/${key}" ${active[0] === key || (key === 'maps' && active[0] === 'map') ? 'aria-current="page"' : ''}>${icon}<span class="tn">${label}</span></a>`;

  root.innerHTML = `
    <div class="shead">
      ${many ? `<button class="wname" data-do="switch" title="Switch world">${world.icon ? `<span class="emoji">${esc(world.icon)}</span>` : ''}<b>${esc(world.name)}</b>${IC.switch}</button>`
        : `<span class="wname">${world.icon ? `<span class="emoji">${esc(world.icon)}</span>` : ''}<b>${esc(world.name)}</b></span>`}
      <button class="ib" data-do="find" title="Go to page (Ctrl K)" aria-label="Go to page">${IC.search}</button>
      ${canEdit() ? `<button class="ib" data-do="new" title="New page or folder" aria-label="New page or folder">${IC.plus}</button>` : ''}
    </div>
    <ul class="tree" aria-label="Pages">${level(null, 0) || `<li class="tempty">${canEdit() ? 'No pages yet. Use + to write the first one.' : 'No pages yet.'}</li>`}</ul>
    <nav class="screens" aria-label="Screens">
      ${screen('timeline', IC.timeline, 'Timeline')}${screen('graph', IC.graph, 'Graph')}${screen('maps', IC.map, 'Maps')}${screen('settings', IC.gear, 'Settings')}
      <button class="trow" data-do="me">${IC.user}<span class="tn">${esc(S.me.email)}</span></button>
    </nav>`;
  $('.tree', root).scrollTop = scroll;
}

export function bindSidebar(root: HTMLElement) {
  narrow.onchange = () => paintSidebar(root);
  root.onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-show],[data-toggle],[data-more],[data-new],[data-do]');
    if (!el) { if ((e.target as HTMLElement).closest('a')) sidebarHooks.close(); return; }
    const d = el.dataset;
    if (d.show) { setOpen(d.show, true); setSidebar(root, true); $(`[data-toggle="${d.show}"]`, root).focus(); }
    else if (d.do === 'open') setSidebar(root, true);
    else if (d.toggle) { setOpen(d.toggle, !opened().has(d.toggle)); paintSidebar(root); $(`[data-toggle="${d.toggle}"]`, root).focus({ preventScroll: true }); }
    else if (d.new) { setOpen(d.new, true); sidebarHooks.close(); void newPage(d.new); }
    else if (d.more) folderMenu(S.view.folder(d.more)!, el);
    else if (d.do === 'find') goTo();
    else if (d.do === 'new') menu(el, [
      { label: 'New page', icon: IC.edit, run: () => { sidebarHooks.close(); void newPage(null); } },
      { label: 'New folder', icon: IC.folder, run: () => newFolder(null) },
      ...(S.view.data.order[TOP] ? ['-' as const, { label: 'Sort top level by name', run: () => sortByName(null) }] : [])]);
    else if (d.do === 'switch') menu(el, S.me.worlds.map((w) => ({ label: w.name, icon: esc(w.icon ?? ''), current: w.id === worldId(), run: () => sidebarHooks.switchTo(w.id) })), 'Switch world');
    else if (d.do === 'me') menu(el, accountMenu());
  };
  root.oncontextmenu = (e) => {
    if (!canEdit()) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-page],[data-folder]');
    if (!el) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    if (el.dataset.folder) folderMenu(S.view.folder(el.dataset.folder)!, at);
    else {
      const p = S.view.page(el.dataset.page!)!;
      menu(at, [{ label: 'Open in new tab', run: () => openTab(`page/${p.id}`, false, true) }, { label: 'Edit', run: () => openPage(p, true) }, '-', ...upDown(p.id, p.folderId), { label: 'Move to…', run: () => moveDialog('page', p.id) }, '-', { label: 'Delete', danger: true, run: () => deletePage(p) }]);
    }
  };

  /* Drag a page or folder: on a folder to put it in there, or between two rows to give it that place. */
  let drag: { kind: 'page' | 'folder'; id: string } | undefined;
  type Target = { to: string | null; row?: HTMLElement; mark: 'into' | 'before' | 'after'; before?: string };
  const target = (e: DragEvent): Target | undefined => {
    const el = e.target as HTMLElement, empty = el.closest<HTMLElement>('[data-empty]');
    if (empty) return { to: empty.dataset.empty!, row: empty, mark: 'into' };
    const row = el.closest<HTMLElement>('[data-folder],[data-page]');
    if (!row) return el.closest('.tree') ? { to: null, mark: 'into' } : undefined;
    const r = row.getBoundingClientRect(), y = (e.clientY - r.top) / r.height, f = row.dataset.folder, id = (f ?? row.dataset.page)!;
    const parent = (f ? S.view.folder(f)?.parentId : S.view.page(id)?.folderId) ?? null;
    if (f && y > 0.25 && (y < 0.75 || opened().has(f))) return { to: f, row, mark: 'into' };
    if (y < 0.5) return { to: parent, row, mark: 'before', before: id };
    const near = S.view.children(parent).map((c) => c.item.id).filter((x) => x !== drag?.id);
    return { to: parent, row, mark: 'after', before: near[near.indexOf(id) + 1] };
  };
  /** A folder can't go inside itself. */
  const allowed = (t: Target | undefined): t is Target => !!t && !!drag && !(drag.kind === 'folder' && t.to && S.view.under(drag.id).has(t.to));
  const clear = () => root.querySelectorAll('.into,.before,.after').forEach((x) => x.classList.remove('into', 'before', 'after'));
  root.ondragstart = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-page],[data-folder]');
    drag = el ? { kind: el.dataset.page ? 'page' : 'folder', id: (el.dataset.page ?? el.dataset.folder)! } : undefined;
  };
  root.ondragover = (e) => {
    const t = target(e);
    clear();
    if (!allowed(t)) return;
    e.preventDefault();
    (t.row ?? root.querySelector('.tree'))?.classList.add(t.mark);
  };
  root.ondragleave = (e) => { if (!root.contains(e.relatedTarget as Node)) clear(); };
  root.ondragend = () => { clear(); drag = undefined; };
  root.ondrop = (e) => {
    const t = target(e), d = drag;
    clear();
    if (!allowed(t) || !d) return;
    e.preventDefault();
    drag = undefined;
    if (t.mark === 'into') void move(d.kind, d.id, t.to); else void place(d.kind, d.id, t.to, t.before);
  };
}

export function accountMenu() {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  return [
    { label: dark ? 'Light theme' : 'Dark theme', run: () => { const t = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = t; local.set('theme', t); } },
    ...(S.cfg.local ? [] : [{ label: 'Sign out', run: () => logout(S.cfg) }]),
  ];
}

/** Puts a page or folder at a place in a folder. The order is saved for everyone. */
async function place(kind: 'page' | 'folder', id: string, to: string | null, before: string | undefined) {
  const from = kind === 'page' ? S.view.page(id)?.folderId : S.view.folder(id)?.parentId;
  const now = S.view.children(to).map((c) => c.item.id), ids = now.filter((x) => x !== id), i = before ? ids.indexOf(before) : -1;
  ids.splice(i < 0 ? ids.length : i, 0, id);
  if (from === to && ids.join() === now.join()) return;
  await change(async () => {
    if (from !== to) await (kind === 'page' ? S.world.movePage(id, to) : S.world.updateFolder(id, { parentId: to }));
    await S.world.setOrder(to, ids);
  });
}
const sortByName = (id: string | null) => void change(() => S.world.setOrder(id, []));
function upDown(id: string, parent: string | null) {
  const all = S.view.children(parent), i = all.findIndex((c) => c.item.id === id), kind = all[i].kind;
  return [
    ...(i > 0 ? [{ label: 'Move up', run: () => void place(kind, id, parent, all[i - 1].item.id) }] : []),
    ...(i < all.length - 1 ? [{ label: 'Move down', run: () => void place(kind, id, parent, all[i + 2]?.item.id) }] : []),
  ];
}
async function move(kind: 'page' | 'folder', id: string, to: string | null) {
  const from = kind === 'page' ? S.view.page(id)?.folderId : S.view.folder(id)?.parentId;
  if (from === to || (kind === 'folder' && id === to)) return;
  if (to) setOpen(to, true);
  await change(() => kind === 'page' ? S.world.movePage(id, to) : S.world.updateFolder(id, { parentId: to }));
}
export function moveDialog(kind: 'page' | 'folder', id: string) {
  const what = kind === 'page' ? S.view.page(id)! : S.view.folder(id)!, not = kind === 'folder' ? S.view.under(id) : new Set<string>();
  const rows = (p: string | null, d: number): string => S.view.foldersIn(p).filter((f) => !not.has(f.id)).map((f) => `<li><button style="--d:${d}" data-to="${f.id}">${f.icon ? `${esc(f.icon)} ` : ''}${esc(f.name)}</button></li>${rows(f.id, d + 1)}`).join('');
  dialog(`Move ${what.name}`, `<ul class="pick"><li><button data-to="">No folder</button></li>${rows(null, 0)}</ul>`, (el, close) => {
    $('.pick', el).onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-to]'); if (b) { close(); void move(kind, id, b.dataset.to || null); } };
  });
}
function newFolder(parentId: string | null) {
  ask('New folder', '', 'Create', async (name) => { const f = await S.world.createFolder({ name, parentId }); if (parentId) setOpen(parentId, true); setOpen(f.id, true); await change(async () => undefined); });
}

function folderMenu(f: Folder, at: HTMLElement | { x: number; y: number }) {
  menu(at, [
    { label: 'New page', run: () => { setOpen(f.id, true); void newPage(f.id); } },
    { label: 'New folder', run: () => newFolder(f.id) },
    '-',
    { label: f.icon ? 'Change icon' : 'Add icon', run: () => iconDialog(f) },
    { label: 'Rename', run: () => ask('Rename folder', f.name, 'Rename', async (name) => { await S.world.updateFolder(f.id, { name }); await change(async () => undefined); }) },
    ...upDown(f.id, f.parentId),
    { label: 'Move to…', run: () => moveDialog('folder', f.id) },
    ...(S.view.data.order[f.id] ? [{ label: 'Sort contents by name', run: () => sortByName(f.id) }] : []),
    '-',
    { label: 'Delete', danger: true, run: () => {
      const ids = S.view.under(f.id), n = S.view.data.pages.filter((p) => p.folderId && ids.has(p.folderId)).length;
      confirm(`Delete ${f.name}?`, `${n ? `The ${plural(n, 'page')} in it ${n === 1 ? 'goes' : 'go'} too. ` : 'It has no pages. '}You can bring it back for 48 hours.`, 'Delete', async () => {
        const d = await change(() => S.world.deleteFolder(f.id));
        if (d) toast(`Deleted ${f.name}.`, { label: 'Undo', run: () => void change(() => S.world.restoreDeleted(d.id)) });
      });
    } },
  ]);
}

const EMOJI = '🌍 🗺️ 🏔️ 🌋 🏝️ 🌊 🌲 🏜️ 🏰 🏛️ 🏙️ 🏠 ⛪ 🛖 ⚓ 🚢 🛰️ 🚀 🪐 ⭐ 🌙 ☀️ 🔥 ❄️ ⚡ 👤 👥 👑 🧙 🧝 🧛 🤖 👽 👻 🐉 🐺 🦅 🐟 🐾 🌿 🍄 ⚔️ 🛡️ 🏹 🗡️ 🔮 🪄 💎 🔑 📜 📖 🎭 🎵 🍺 ⚙️ 🧪 💰 🏴 🚩 ⏳ 📅 🕯️ 🏮 💀 ❤️ 💡 ❓'.split(' ');
function iconDialog(f: Folder) {
  dialog(`Icon for ${f.name}`, `<div class="emojis">${EMOJI.map((x) => `<button data-e="${x}">${x}</button>`).join('')}</div>
    <form class="line"><input class="in" placeholder="Or type any emoji" aria-label="Any emoji" value="${esc(f.icon ?? '')}"><button class="btn primary">Use</button>${f.icon ? '<button type="button" class="btn" data-e="">Remove</button>' : ''}</form>`, (el, close) => {
    const use = async (icon: string) => { if (await attempt(() => S.world.updateFolder(f.id, { icon }))) { close(); await change(async () => undefined); } };
    el.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-e]'); if (b) void use(b.dataset.e!); });
    $<HTMLFormElement>('form', el).onsubmit = (e) => { e.preventDefault(); void use($<HTMLInputElement>('input', el).value); };
  });
}

/** Ctrl K: type part of a name and go there. */
export function goTo() {
  dialog('Go to page', '<input class="in" autofocus placeholder="Page name" aria-label="Page name" autocomplete="off"><ul class="pick found"></ul>', (el, close) => {
    const input = $<HTMLInputElement>('input', el), list = $('.found', el);
    let at = 0, hits: (Page | undefined)[] = [];
    const paint = () => {
      const q = nameKey(input.value), score = (p: Page) => { const n = nameKey(p.name); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(` ${q}`) ? 2 : 3; };
      hits = S.view.data.pages.filter((p) => nameKey(p.name).includes(q)).sort((a, b) => (q ? score(a) - score(b) : b.updatedAt.localeCompare(a.updatedAt)) || a.name.localeCompare(b.name)).slice(0, 12);
      if (q && canEdit() && !S.view.byName(input.value)) hits.push(undefined);
      at = Math.min(at, Math.max(0, hits.length - 1));
      list.innerHTML = hits.map((p, i) => `<li><button data-i="${i}" class="${i === at ? 'on' : ''}">${p ? `${esc(p.name)}<small>${esc(S.view.path(p.folderId).join(' / '))}</small>` : `Create “${esc(input.value.trim())}”`}</button></li>`).join('') || '<li class="none">No page with that name.</li>';
    };
    const go = (i: number) => { const p = hits[i], name = input.value.trim(); if (i >= hits.length) return; close(); sidebarHooks.close(); if (p) openPage(p); else void newPage(null, name); };
    input.oninput = () => { at = 0; paint(); };
    input.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(1, hits.length); paint(); }
      if (e.key === 'Enter') { e.preventDefault(); go(at); }
    };
    list.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (b) go(Number(b.dataset.i)); };
    paint();
  });
}
/** Opens every folder above a page, so it can be seen in the tree. */
export function reveal(pageId: string) {
  for (let f = S.view.folder(S.view.page(pageId)?.folderId); f; f = S.view.folder(f.parentId)) if (!opened().has(f.id)) setOpen(f.id, true);
}
