import { LENS_COLOURS, lensName, unknownLenses, type Lens, type LensColour, type McpKey, type Person, type Role } from '@world-building/core';
import type { BackupInfo } from './api.ts';
import { IC } from './icons.ts';
import { forgetPages, type Mounted } from './page.ts';
import { worldLenses } from './lenses.ts';
import { S, canEdit, change, openTab } from './state.ts';
import { $, attempt, confirm, dialog, esc, plural, toast, when } from './ui.ts';

type Section = 'world' | 'lenses' | 'mcp' | 'export' | 'deleted' | 'people' | 'backups';
/** Where to go in the settings: a selector. Kept, so coming back shows the same part. */
let goal: string | undefined;
/** Set by the app: reads the list of worlds again, and goes to one. */
export const settingsHooks = { worlds: async (_go?: string) => undefined as void };

/** All settings on one page. The names beside it (or above it, when narrow) go to a part and show where you are. */
export function mountSettings(root: HTMLElement): Mounted {
  const all: [Section, string, boolean, (el: HTMLElement) => void][] = [
    ['world', 'World', S.me.admin, worldSection], ['lenses', 'Lenses', S.me.admin, lensSection], ['mcp', 'MCP', S.me.admin, mcpSection], ['export', 'Export', true, exportSection],
    ['deleted', 'Deleted', canEdit(), deletedSection], ['people', 'People', S.me.admin, peopleSection], ['backups', 'Backups', S.me.admin, backupSection],
  ];
  const mine = all.filter(([, , ok]) => ok);
  root.innerHTML = `<div class="sheet settings"><div class="sgrid"><h1>Settings</h1><nav class="subnav" aria-label="Settings">${mine.map(([s, n]) => `<button data-s="${s}">${n}</button>`).join('')}</nav>
    <div class="secs">${mine.map(([s, n]) => `<section data-sec="${s}"><h2>${n}</h2><div class="sbody"></div></section>`).join('')}</div></div></div>`;
  const sheet = $('.sheet', root), nav = $('.subnav', root), secs = [...root.querySelectorAll<HTMLElement>('[data-sec]')];
  const bodyOf = (s: Section) => root.querySelector<HTMLElement>(`[data-sec=${s}] .sbody`);
  for (const [s, , , fill] of mine) fill(bodyOf(s)!);
  /** Follows the goal while parts above it still load, until you scroll yourself. */
  let hold = !!goal;
  const beside = () => getComputedStyle(nav).flexDirection === 'column';
  const mark = (s: string) => {
    for (const b of nav.querySelectorAll<HTMLElement>('[data-s]')) {
      const on = b.dataset.s === s;
      if (on && b.getAttribute('aria-current') !== 'true') nav.scrollTo({ left: b.offsetLeft - nav.clientWidth / 2 + b.clientWidth / 2 });
      b.setAttribute('aria-current', String(on));
    }
  };
  const go = () => {
    const el = goal ? root.querySelector<HTMLElement>(goal) : null;
    if (!el) return;
    // A part starts with a line and space, which go out of sight; the first one shows the title too.
    const over = (beside() ? 0 : nav.offsetHeight) + (el.matches('section') ? -2 : 20);
    if (el === secs[0]) sheet.scrollTop = 0; else sheet.scrollTop += el.getBoundingClientRect().top - sheet.getBoundingClientRect().top - over;
    mark(el.closest<HTMLElement>('[data-sec]')!.dataset.sec!);
  };
  const spy = () => {
    if (hold) return;
    const top = sheet.getBoundingClientRect().top + 120, end = sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 2;
    const at = (end && sheet.scrollTop > 0 ? secs.at(-1) : secs.filter((x) => x.getBoundingClientRect().top <= top).at(-1)) ?? secs[0];
    goal = `[data-sec=${at.dataset.sec}]`;
    mark(at.dataset.sec!);
  };
  nav.onclick = (e) => { const s = (e.target as HTMLElement).dataset.s; if (s) { goal = `[data-sec=${s}]`; hold = true; go(); } };
  sheet.onscroll = spy;
  const free = (e: Event) => { if (!nav.contains(e.target as Node)) hold = false; };
  for (const e of ['wheel', 'touchmove', 'pointerdown', 'keydown']) sheet.addEventListener(e, free, { passive: true });
  const size = new ResizeObserver(() => { if (hold) go(); else spy(); });
  size.observe($('.secs', root));
  if (hold) go(); else spy();
  // What was deleted changes with the pages.
  const pages = () => [...S.view.data.pages, ...S.view.data.folders].map((x) => x.id).sort().join();
  let had = pages();
  return {
    dispose: () => size.disconnect(),
    refresh: () => { const now = pages(), el = bodyOf('deleted'); if (now !== had && el) deletedSection(el); had = now; },
  };
}

const worldFields = (w: { name?: string; icon?: string; description?: string; instructions?: string }) => `
  <div class="two"><label>Name<input class="in" name="name" required value="${esc(w.name)}"></label><label class="narrow">Icon<input class="in" name="icon" value="${esc(w.icon)}" placeholder="🌍"></label></div>
  <label>Description<textarea class="in" name="description" rows="3">${esc(w.description)}</textarea></label>
  <label>Instructions for AI<textarea class="in" name="instructions" rows="6" placeholder="Tone, rules of this world, what to leave alone…">${esc(w.instructions)}</textarea><small>Every AI that connects to this world gets this text.</small></label>`;

function worldSection(el: HTMLElement) {
  el.innerHTML = `<form>${worldFields(S.view.data.world)}<div class="foot"><button class="btn primary">Save</button></div></form>
    <h3>Another world</h3><p>A world has its own pages, timeline, people and MCP keys.</p><button class="btn" data-new>New world</button>`;
  el.onsubmit = (e) => { e.preventDefault(); void change(() => S.world.update(Object.fromEntries(new FormData(e.target as HTMLFormElement)) as never), 'Saved.').then(() => settingsHooks.worlds()); };
  $('[data-new]', el).onclick = newWorld;
}
export function newWorld() {
  dialog('New world', `<form>${worldFields({})}<div class="dfoot"><button class="btn primary">Create</button></div></form>`, (el, close) => {
    $<HTMLFormElement>('form', el).onsubmit = async (e) => {
      e.preventDefault();
      const w = await attempt(() => S.api.createWorld(Object.fromEntries(new FormData(e.target as HTMLFormElement)) as never));
      if (w) { close(); await settingsHooks.worlds(w.id); }
    };
  });
}

/* ---------- lenses ---------- */
const nextColour = (): LensColour => LENS_COLOURS.find((c) => !worldLenses().some((l) => l.colour === c)) ?? LENS_COLOURS[worldLenses().length % LENS_COLOURS.length];
const saveLenses = (lenses: Lens[]) => change(() => S.world.update({ lenses }));
/** Makes a lens that a page uses but the world doesn't have, and goes to its settings. */
export async function setUpLens(id: string) {
  if (!(await saveLenses([...worldLenses(), { id, colour: nextColour(), sidebar: true }]))) return;
  goal = `.lset li:has([data-of="${id}"])`;
  openTab('settings');
  document.querySelector<HTMLInputElement>(`[data-of="${id}"]`)?.focus({ preventScroll: true });
}
function lensSection(el: HTMLElement) {
  const paint = () => {
    const mine = worldLenses(), pages = S.view.inOrder(), other = [...new Set(pages.flatMap((p) => unknownLenses(p, mine)))];
    el.innerHTML = `<p>A lens looks at the same subject in another way, such as how it looks or what it does on a card. On a page, its notes stand between <code>:::name</code> and <code>:::</code>.</p>
      ${mine.length ? `<ul class="lset">${mine.map((l, i) => `<li><div class="lhead"><b>${esc(lensName(l.id))}</b><code>:::${esc(l.id)}</code><span class="grow"></span>
          ${i ? `<button class="ib" data-up="${i}" title="Move up" aria-label="Move ${esc(lensName(l.id))} up">${IC.up}</button>` : ''}<button class="ib" data-drop="${i}" title="Remove" aria-label="Remove ${esc(lensName(l.id))}">${IC.x}</button></div>
        <div class="lopts"><span class="sw" role="group" aria-label="Colour">${LENS_COLOURS.map((c) => `<button class="c-${c}" data-i="${i}" data-colour="${c}" aria-label="${c}" aria-pressed="${l.colour === c}"></button>`).join('')}</span>
          <label class="check"><input type="checkbox" data-side="${i}" ${l.sidebar ? 'checked' : ''}>Show in the sidebar</label></div>
        <label>How an AI should treat it<textarea class="in" rows="2" data-note="${i}" data-of="${esc(l.id)}" placeholder="For example: my exact words, copy them and never reword them.">${esc(l.note)}</textarea></label></li>`).join('')}</ul>`
        : `<p class="none">No lenses yet.</p><button class="btn" data-start>Start with mechanics and art</button>`}
      <form class="line"><input class="in" name="id" placeholder="Name, such as mechanics" aria-label="Name of a new lens" autocomplete="off" required><button class="btn${mine.length ? '' : ' primary'}">Add lens</button></form>
      ${other.length ? `<h3>Used on pages, not set up</h3><ul class="rows">${other.map((id) => `<li><span class="grow"><b>${esc(lensName(id))}</b><small>${esc(pages.filter((p) => p.lenses?.includes(id)).map((p) => p.name).join(', '))}</small></span><button class="btn small" data-setup="${esc(id)}">Set up</button></li>`).join('')}</ul>` : ''}`;
  };
  /** The lenses with the notes as they are typed now, so a click right after typing never loses them. */
  const typed = (): Lens[] => worldLenses().map((l) => ({ ...l, note: el.querySelector<HTMLTextAreaElement>(`[data-of="${l.id}"]`)?.value ?? l.note }));
  const save = async (lenses: Lens[], back?: string) => { const ok = await saveLenses(lenses); paint(); if (back) el.querySelector<HTMLElement>(back)?.focus(); return ok; };
  const edit = (i: string, patch: Partial<Lens>) => typed().map((l, n) => (n === Number(i) ? { ...l, ...patch } : l));
  paint();
  el.onclick = (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-colour],[data-up],[data-drop],[data-start],[data-setup]'), d = t?.dataset;
    if (!d) return;
    if (d.colour) void save(edit(d.i!, { colour: d.colour as LensColour }), `[data-i="${d.i}"][data-colour="${d.colour}"]`);
    else if (d.up) { const l = [...typed()], i = Number(d.up); [l[i - 1], l[i]] = [l[i], l[i - 1]]; void save(l); }
    else if (d.drop) { const l = typed()[Number(d.drop)]; confirm(`Remove ${lensName(l.id)}?`, 'What is written with it stays on the pages, in grey. You can set it up again later.', 'Remove', () => save(typed().filter((x) => x.id !== l.id))); }
    else if (d.setup) void save([...typed(), { id: d.setup, colour: nextColour(), sidebar: true }], `[data-of="${d.setup}"]`);
    else void save([{ id: 'mechanics', colour: 'blue', note: 'The exact words of the owner. Copy them, never reword them.', sidebar: true }, { id: 'art', colour: 'green', note: 'What it looks like. Input for an art prompt, not the prompt itself.', sidebar: true }]);
  };
  el.onchange = (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.side) void save(edit(t.dataset.side, { sidebar: t.checked }), `[data-side="${t.dataset.side}"]`);
    // Without painting again, so the click that left the field still lands.
    if (t.dataset.note) void saveLenses(edit(t.dataset.note, { note: t.value })).then((ok) => ok && toast('Saved.'));
  };
  el.onsubmit = (e) => { e.preventDefault(); const id = String(new FormData(e.target as HTMLFormElement).get('id')); void save([...typed(), { id, colour: nextColour(), sidebar: true }]); };
}

/* ---------- MCP ---------- */
const mcpUrl = () => `${location.origin}/mcp`;
const roleName: Record<Role, string> = { viewer: 'Viewer', editor: 'Editor' };
function mcpSection(el: HTMLElement) {
  const paint = (keys: McpKey[]) => {
    el.innerHTML = `<p>With a key, an AI can use <b>${esc(S.view.data.world.name)}</b> through MCP. A key never reaches another world.</p>
      <form class="line"><input class="in" name="name" placeholder="Name, such as Claude" aria-label="Name" required><select class="in" name="role" aria-label="Role"><option value="editor">Editor: read and change</option><option value="viewer">Viewer: only read</option></select><button class="btn primary">Create key</button></form>
      ${keys.length ? `<ul class="rows">${keys.map((k) => `<li><span class="grow"><b>${esc(k.name)}</b><small>${roleName[k.role]} · ends in ${esc(k.keyHint)} · ${k.lastSeen ? `used ${esc(when(k.lastSeen))}` : 'not used yet'}</small></span><button class="btn small" data-revoke="${esc(k.id)}">Revoke</button></li>`).join('')}</ul>` : '<p class="none">No keys yet.</p>'}
      <h3>Address</h3><p class="copyline"><code>${esc(mcpUrl())}</code><button class="ib" data-copy="${esc(mcpUrl())}" aria-label="Copy address">${IC.copy}</button></p>`;
  };
  const load = async () => { const k = await attempt(() => S.world.keys()); if (k) paint(k); };
  el.innerHTML = '<p class="wait">Loading…</p>';
  void load();
  el.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    void attempt(async () => { const r = await S.world.createKey(String(f.get('name')), f.get('role') as Role); await load(); showKey(r.key); });
  };
  el.onclick = (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-revoke],[data-copy]');
    if (t?.dataset.copy) copy(t.dataset.copy);
    if (t?.dataset.revoke) confirm('Revoke this key?', 'The AI that uses it can\'t reach this world any more.', 'Revoke', async () => { await S.world.revokeKey(t.dataset.revoke!); await load(); });
  };
}
const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast('Copied.'), () => toast('Could not copy. Select the text instead.'));
function showKey(key: string) {
  const name = S.view.data.world.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'world';
  const block = (title: string, code: string) => `<h3>${title}</h3><div class="snip"><pre>${esc(code)}</pre><button class="ib" data-copy="${esc(code)}" aria-label="Copy">${IC.copy}</button></div>`;
  dialog('Your new key', `<p>Copy the key now. It is not shown again.</p>${block('Address', mcpUrl())}${block('Key', key)}
    ${block('Claude Code', `claude mcp add --transport http ${name} ${mcpUrl()} --header "Authorization: Bearer ${key}"`)}
    ${block('Codex (~/.codex/config.toml)', `[mcp_servers.${name}]\nurl = "${mcpUrl()}"\nhttp_headers = { Authorization = "Bearer ${key}" }`)}
    <h3>Claude app</h3><p>Add a custom connector with the address above and the request header <code>Authorization: Bearer</code> followed by the key.</p>`, (el) => {
    el.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]'); if (t) copy(t.dataset.copy!); });
  }, true);
}

/* ---------- export ---------- */
function exportSection(el: HTMLElement) {
  el.innerHTML = `<ul class="rows"><li><span class="grow"><b>PDF</b><small>A book of this world: title page, table of contents, every page with its properties, and links that work.</small></span><button class="btn" data-as="pdf">Make PDF</button></li>
    <li><span class="grow"><b>Zip</b><small>Every page as a Markdown file in its folder, with the images. Good for keeping a copy, or for another app.</small></span><button class="btn" data-as="zip">Make zip</button></li></ul>`;
  el.onclick = async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-as]');
    if (!b) return;
    const label = b.textContent;
    b.disabled = true;
    const say = (s: string) => { b.textContent = s; };
    say('Reading…');
    await attempt(async () => {
      const { collect, save } = await import('./export/collect.ts');
      const data = await collect((n, of) => say(`${n} of ${of}`));
      say('Making…');
      const blob = b.dataset.as === 'pdf' ? await (await import('./export/pdf.ts')).makePdf(data) : await (await import('./export/zip.ts')).makeZip(data);
      save(blob, `${S.view.data.world.name}.${b.dataset.as}`);
    });
    b.disabled = false;
    b.textContent = label;
  };
}

/* ---------- deleted ---------- */
function deletedSection(el: HTMLElement) {
  const load = async () => {
    const list = await attempt(() => S.world.deleted());
    if (list) el.innerHTML = `<p>What was deleted in the last 48 hours can come back. For anything older, use a backup.</p>${list.length ? `<ul class="rows">${list.map((d) => `<li><span class="grow"><b>${esc(d.title)}</b><small>${d.kind === 'folder' ? `Folder with ${plural(d.pages, 'page')}` : 'Page'} · ${esc(when(d.at))} · ${esc(d.by)}</small></span><button class="btn small" data-id="${esc(d.id)}">Restore</button></li>`).join('')}</ul>` : '<p class="none">Nothing here.</p>'}`;
  };
  el.innerHTML = '<p class="wait">Loading…</p>';
  void load();
  el.onclick = async (e) => { const id = (e.target as HTMLElement).dataset.id; if (id) { await change(() => S.world.restoreDeleted(id), 'Restored.'); await load(); } };
}

/* ---------- people ---------- */
function peopleSection(el: HTMLElement) {
  let people: Person[] = [];
  const access = (p: Person) => p.admin ? 'Admin: every world' : S.me.worlds.filter((w) => p.worlds[w.id]).map((w) => `${w.name} (${p.worlds[w.id]})`).join(', ') || 'No worlds yet';
  const load = async () => {
    const r = await attempt(() => S.api.people());
    if (!r) return;
    people = r;
    el.innerHTML = `<p>People see only the worlds you add them to.</p><form class="line"><input class="in" type="email" name="email" placeholder="Email address" aria-label="Email address" required><button class="btn primary">Invite</button></form>
      <ul class="rows">${people.map((p) => `<li><span class="grow"><b>${esc(p.email)}</b><small>${esc(access(p))}${p.status === 'invited' ? ' · has not signed in yet' : ''}</small></span><button class="btn small" data-edit="${esc(p.email)}">Change</button></li>`).join('')}</ul>`;
  };
  const edit = (p: Person) => dialog(p.email, `<form><label class="check"><input type="checkbox" name="admin" ${p.admin ? 'checked' : ''} ${p.email === S.me.email ? 'disabled' : ''}>Admin: can edit every world and manage people, keys and backups</label>
    <div class="roles" ${p.admin ? 'hidden' : ''}>${S.me.worlds.map((w) => `<label class="role"><span>${esc(w.icon ?? '')} ${esc(w.name)}</span><select class="in" name="${w.id}">${(['', 'viewer', 'editor'] as const).map((r) => `<option value="${r}" ${(p.worlds[w.id] ?? '') === r ? 'selected' : ''}>${r ? roleName[r] : 'No access'}</option>`).join('')}</select></label>`).join('')}</div>
    <div class="dfoot">${p.email === S.me.email ? '' : '<button type="button" class="btn danger" data-remove>Remove</button>'}${p.status === 'invited' ? '<button type="button" class="btn" data-again>Send invite again</button>' : ''}<button class="btn primary">Save</button></div></form>`, (d, close) => {
    const form = $<HTMLFormElement>('form', d);
    form.onchange = () => { $('.roles', d).hidden = $<HTMLInputElement>('[name=admin]', d).checked; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const worlds = Object.fromEntries(S.me.worlds.flatMap((w) => { const r = $<HTMLSelectElement>(`[name="${w.id}"]`, d).value as Role | ''; return r ? [[w.id, r]] : []; }));
      const admin = $<HTMLInputElement>('[name=admin]', d).checked;
      if (await attempt(async () => { await S.api.setPerson(p.email, { worlds, ...(admin === p.admin ? {} : { admin }) }); return true; })) { close(); await load(); }
    };
    const again = d.querySelector<HTMLElement>('[data-again]'), remove = d.querySelector<HTMLElement>('[data-remove]');
    if (again) again.onclick = () => void attempt(async () => { await S.api.resend(p.email); toast('Invite sent.'); });
    if (remove) remove.onclick = () => { close(); confirm(`Remove ${p.email}?`, 'They can\'t sign in any more. What they wrote stays.', 'Remove', async () => { await S.api.removePerson(p.email); await load(); }); };
  });
  el.innerHTML = '<p class="wait">Loading…</p>';
  void load();
  el.onclick = (e) => { const p = people.find((x) => x.email === (e.target as HTMLElement).dataset.edit); if (p) edit(p); };
  el.onsubmit = (e) => {
    e.preventDefault();
    const email = String(new FormData(e.target as HTMLFormElement).get('email')).trim().toLowerCase();
    void attempt(async () => { await S.api.invite(email); await load(); const p = people.find((x) => x.email === email); if (p) edit(p); });
  };
}

/* ---------- backups ---------- */
function backupSection(el: HTMLElement) {
  const kind: Record<BackupInfo['kind'], string> = { nightly: 'Nightly', manual: 'Made by hand', 'before-restore': 'Before a restore' };
  const name = esc(S.view.data.world.name);
  const load = async () => {
    const list = await attempt(() => S.api.backups());
    if (list) el.innerHTML = `<p>A backup of all worlds is made every night and kept for a year. Restoring puts back <b>${name}</b> only; people and keys stay as they are.</p><button class="btn" data-make>Back up now</button>
      ${list.length ? `<ul class="rows">${list.map((b) => `<li><span class="grow"><b>${esc(when(b.createdAt))}</b><small>${kind[b.kind]} · ${Math.max(1, Math.round(b.size / 1000))} KB</small></span><button class="btn small" data-restore="${esc(b.name)}">Restore</button><button class="ib" data-del="${esc(b.name)}" aria-label="Delete backup">${IC.x}</button></li>`).join('')}</ul>` : '<p class="none">No backups yet.</p>'}`;
  };
  const restore = async (b: string) => {
    const r = await change(() => S.world.restore(b));
    forgetPages();
    await load();
    if (r) toast(`Restored ${plural(r.pages, 'page')}.`, { label: 'Undo', run: () => void restore(r.safety) });
  };
  el.innerHTML = '<p class="wait">Loading…</p>';
  void load();
  el.onclick = (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-make],[data-restore],[data-del]');
    if (!t) return;
    if ('make' in t.dataset) void attempt(async () => { await S.api.backup(); toast('Backup made.'); await load(); });
    else if (t.dataset.restore) confirm(`Restore ${S.view.data.world.name}?`, 'Pages, folders, maps and history go back to how they were then. A backup of now is made first, so you can undo this.', 'Restore', () => restore(t.dataset.restore!));
    else confirm('Delete this backup?', 'This can\'t be undone.', 'Delete', async () => { await S.api.removeBackup(t.dataset.del!); await load(); });
  };
}
