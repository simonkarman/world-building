import { joinPage, spanOf, splitPage, withoutLenses, yearProblem, type Meta, type Page } from '@world-building/core';
import { ApiError } from './api.ts';
import { markdownEditor, type MarkdownEditor } from './editor.ts';
import { IC } from './icons.ts';
import { inlineHtml, lensBar, lensView, plainHtml, setLensView, sideHtml, toggleLens, worldLenses, type LensView } from './lenses.ts';
import { setUpLens } from './settings.ts';
import { toHtml } from './render.ts';
import { S, canEdit, change, changed, newPage, openPage, openTab, reload } from './state.ts';
import { $, attempt, confirm, dialog, esc, menu, plural, toast, when } from './ui.ts';
import { moveDialog } from './sidebar.ts';

type Panel = 'info' | 'history';
let panel: Panel | undefined;

/** The text of pages that are open, so switching tabs is instant. */
const cache = new Map<string, { version: number; content: string }>();
/** The page that is being written now. Flushing it saves what is not saved yet. */
let writing: { flush: (keepalive?: boolean) => Promise<boolean>; dirty: () => boolean } | undefined;
export const flush = () => writing?.flush() ?? Promise.resolve(true);
export const unsaved = () => writing?.dirty() ?? false;
addEventListener('pagehide', () => void writing?.flush(true));
addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
export const forgetPages = () => cache.clear();

/** On a phone the panel floats over the page, so it doesn't stay open for the next page. */
const phone = matchMedia('(max-width:760px)');
const valueText = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x !== 'object') ? v.join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
const valueHtml = (v: string) => toHtml(v, S.view, S.urls, canEdit()).replace(/^<p>|<\/p>\n?$/g, '');

export interface Mounted { dispose(): void; refresh(): void }

export function mountPage(root: HTMLElement, id: string): Mounted {
  const page = () => S.view.page(id)!;
  let editor: MarkdownEditor | undefined, meta: Meta = {}, body = '', gone = false, saveTimer = 0, status = '';
  /** The lens to start writing once the editor is there, and the notes that are folded. */
  let writeLens: string | undefined, lensesThen = '';
  const folded = new Set<string>();
  /** Set while this page has changes that are not saved. */
  let dirty = false, saving: Promise<boolean> | undefined;
  /** The page as it was when the editor opened. Coming back to it is no change, however its front matter was written. */
  let opened = { content: '', body: '', meta: '' };
  const open = (content: string, m: Meta) => { opened = { content, body: editor!.text(), meta: JSON.stringify(m) }; };
  const editing = () => S.editing.has(id) && canEdit();

  if (phone.matches) panel = undefined;
  root.innerHTML = '<div class="page"><div class="pmain"><article class="doc"><p class="wait">Loading…</p></article></div><aside class="panel" hidden></aside></div>';
  const doc = $('.doc', root), side = $('.panel', root);

  const load = async () => {
    const c = cache.get(id);
    if (c && c.version === page().version) return c.content;
    const r = await S.world.page(id);
    cache.set(id, { version: r.page.version, content: r.content });
    return r.content;
  };

  /* ---------- saving ---------- */
  const setStatus = (s: string) => { status = s; const el = root.querySelector('.pstat'); if (el) el.textContent = s; };
  const touch = () => { dirty = true; setStatus('Editing'); clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void save(), 1500); };
  const save = async (keepalive = false): Promise<boolean> => {
    clearTimeout(saveTimer);
    if (saving) await saving;
    if (!dirty || !editor) return true;
    const problem = yearProblem(meta);
    if (problem) { setStatus('Not saved: check the years'); return false; }
    const text = editor.text(), content = text === opened.body && JSON.stringify(meta) === opened.meta ? opened.content : joinPage(meta, text);
    dirty = false;
    if (content === cache.get(id)?.content) { setStatus(''); return true; }
    setStatus('Saving…');
    saving = (async () => {
      try {
        const p = await S.world.savePage(id, content, cache.get(id)?.version ?? page().version, keepalive);
        cache.set(id, { version: p.version, content });
        Object.assign(page() ?? {}, { span: undefined }, p);
        setStatus(dirty ? 'Editing' : 'Saved');
        return true;
      } catch (e) {
        dirty = true;
        if (e instanceof ApiError && e.status === 409) conflict(content);
        else { setStatus('Not saved'); toast(e instanceof ApiError ? e.message : 'Could not save. Your text is still here; it will be tried again.'); if (!(e instanceof ApiError)) saveTimer = window.setTimeout(() => void save(), 8000); }
        return false;
      } finally { saving = undefined; }
    })();
    return saving;
  };
  const conflict = (mine: string) => {
    setStatus('Not saved');
    dialog('This page was changed somewhere else', '<p>Someone else, or an AI, saved this page while you were writing. If you keep your text, theirs stays in the history. If you use theirs, yours goes to the clipboard.</p><div class="dfoot"><button class="btn" data-theirs>Use their text</button><button class="btn primary" data-mine>Keep my text</button></div>', (el, close) => {
      $('[data-theirs]', el).onclick = () => { close(); dirty = false; void navigator.clipboard?.writeText(mine).then(() => toast('Your text is on the clipboard.'), () => undefined); void attempt(async () => { cache.delete(id); await reload(); await show(true); }); };
      $('[data-mine]', el).onclick = () => { close(); void attempt(async () => { const p = (await S.world.page(id)).page; cache.set(id, { version: p.version, content: '' }); await save(); await reload(); }); };
    });
  };
  const stop = () => { if (writing === mine) writing = undefined; };
  const mine = { flush: save, dirty: () => dirty };

  const done = async () => {
    if (!(await save())) return;
    S.editing.delete(id);
    await attempt(reload); // links and years on other screens
    await show(true);
  };

  /* ---------- the page ---------- */
  const show = async (force = false) => {
    const content = await attempt(load);
    if (gone || content === undefined) return;
    if (editor && !force) return;
    editor?.destroy();
    editor = undefined;
    const parts = splitPage(content), p = page();
    meta = parts.meta;
    body = parts.body;
    lensesThen = JSON.stringify(worldLenses());
    const edit = editing();
    root.firstElementChild!.classList.toggle('editing', edit);
    doc.innerHTML = `
      <div class="ptop"><span class="crumb">${esc(S.view.path(p.folderId).join(' / '))}</span><span class="pstat" role="status">${esc(edit ? status : '')}</span><span class="lbar"></span><span class="pbtns"></span></div>
      ${edit ? `<input class="ptitle" value="${esc(p.name)}" aria-label="Page name" autocomplete="off">` : `<h1 class="ptitle">${esc(p.name)}</h1>`}
      <dl class="facts" title="Properties"></dl>
      ${edit ? '<div class="ed"></div>' : '<div class="text"></div>'}`;
    buttons();
    facts();
    if (!edit) text();
    if (edit) {
      editor = markdownEditor($('.ed', doc), parts.body, touch, () => void done());
      open(content, meta);
      doc.classList.remove('wide');
      writing = mine;
      const title = $<HTMLInputElement>('.ptitle', doc);
      const rename = async () => {
        const name = title.value.trim();
        if (!name || name === page().name) { title.value = page().name; return; }
        if (!(await save())) return;
        const r = await change(() => S.world.renamePage(id, name));
        if (!r) { title.value = page().name; return; }
        if (r.updated.length) toast(`Renamed. ${plural(r.updated.length, 'page')} that ${r.updated.length === 1 ? 'links' : 'link'} here updated.`);
        // Its own text can hold a link to itself; keep what is being written unless that changed.
        const fresh = await attempt(() => S.world.page(id));
        if (fresh) { const own = splitPage(fresh.content).body; cache.set(id, { version: fresh.page.version, content: fresh.content }); if (!dirty && editor && own !== editor.text()) { editor.set(own); open(fresh.content, meta); } }
      };
      title.onchange = () => void rename();
      title.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); editor?.focus(); } };
      if (/^Untitled( \d+)?$/.test(p.name)) { title.focus(); title.select(); } else if (writeLens) editor.addNote(writeLens); else editor.focus();
      writeLens = undefined;
    } else stop();
    showPanel();
  };
  /** The story and its lenses, in the view this person chose. */
  const text = () => {
    const bar = lensBar(page()), side = !!bar && lensView() === 'side';
    $('.lbar', doc).innerHTML = bar;
    doc.classList.toggle('wide', side);
    $('.text', doc).innerHTML = side ? sideHtml(page(), body) : inlineHtml(page(), body, folded);
  };
  /** Says that this page does, or does not, need a lens. */
  const setNeeded = async (lens: string, needed: boolean) => {
    const without = withoutLenses(meta).filter((x) => x !== lens), next: Meta = { ...meta };
    if (!needed) without.push(lens);
    if (without.length) next.without = without; else delete next.without;
    await change(() => S.world.savePage(id, joinPage(next, body), page().version));
  };
  /** A star was clicked: light up the note and its place in the story. */
  const light = (key: string, from: HTMLElement) => {
    const on = !from.classList.contains('lit');
    for (const x of doc.querySelectorAll('.lit')) x.classList.remove('lit');
    if (!on) return;
    for (const x of doc.querySelectorAll<HTMLElement>('[data-star],[data-note]')) if ((x.dataset.star ?? x.dataset.note) === key) { x.classList.add('lit'); if (!x.contains(from)) x.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  };
  const buttons = () => {
    $('.pbtns', doc).innerHTML = `
      ${canEdit() ? editing() ? `<button class="btn small primary" data-do="done">Done</button>` : `<button class="ib" data-do="edit" title="Edit (E)" aria-label="Edit">${IC.edit}</button>` : ''}
      <button class="ib" data-do="info" title="Properties and links" aria-label="Properties and links" aria-pressed="${panel === 'info'}">${IC.props}</button>
      <button class="ib" data-do="more" title="More" aria-label="More">${IC.dots}</button>`;
  };
  /** All properties in a quiet line under the title. The years are said in words. */
  const facts = () => {
    const s = spanOf(meta), rows: [string, string][] = Object.entries(meta).filter(([k]) => k !== 'without' && !(s && ['year', 'start', 'end'].includes(k))).map(([k, v]) => [k, valueText(v)]);
    if (s) rows.unshift(s.end === undefined ? ['since year', `${s.start}`] : s.end === s.start ? ['year', `${s.start}`] : ['years', `${s.start} to ${s.end}`]);
    $('.facts', doc).innerHTML = rows.filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${valueHtml(v)}</dd></div>`).join('');
  };

  /* ---------- the panel beside it ---------- */
  const showPanel = () => {
    side.hidden = !panel;
    if (!panel) return;
    const head = (t: string) => `<header><h2>${t}</h2><button class="ib" data-do="close" aria-label="Close">${IC.x}</button></header>`;
    if (panel === 'info') { side.innerHTML = `${head('Properties')}<section class="pprops"></section><h2 class="plinksh">Links</h2><section class="plinks"></section>`; props(); links(); }
    else {
      side.innerHTML = `${head('History')}<p class="wait">Loading…</p>`;
      void attempt(() => S.world.history(id)).then((h) => {
        if (!h || gone || panel !== 'history') return;
        side.innerHTML = `${head('History')}<ul class="hist">${h.map((v, i) => `<li><button data-version="${esc(v.id)}"><b>${esc(when(v.at))}</b><span>${esc(v.by)}</span>${v.note ? `<span>${esc(v.note)}</span>` : i === 0 ? '<span>Now</span>' : ''}</button></li>`).join('')}</ul>`;
      });
    }
  };
  const links = () => {
    const p = page(), list = (ps: Page[]) => ps.map((x) => `<li><a href="#/${S.view.data.world.id}/page/${x.id}">${esc(x.name)}</a><small>${esc(S.view.path(x.folderId).join(' / '))}</small></li>`).join('');
    const from = S.view.linkedFrom(p), to = S.view.linksTo(p), missing = S.view.missing(p);
    $('.plinks', side).innerHTML = `<h3>Linked from</h3>${from.length ? `<ul class="plist">${list(from)}</ul>` : '<p class="none">No page links here yet.</p>'}
      <h3>Links to</h3>${to.length || missing.length ? `<ul class="plist">${list(to)}${missing.map((m) => `<li>${canEdit() ? `<button class="pl missing" data-create="${esc(m)}">${esc(m)}</button>` : `<span class="pl missing">${esc(m)}</span>`}<small>Not written yet</small></li>`).join('')}</ul>` : '<p class="none">No links on this page.</p>'}`;
  };

  /** Front matter as a list of names and values. */
  const props = () => {
    const box = $('.pprops', side);
    const show = valueText;
    const lists = new Set(Object.keys(meta).filter((k) => Array.isArray(meta[k]))), objects = new Set(Object.keys(meta).filter((k) => meta[k] && typeof meta[k] === 'object' && show(meta[k]).startsWith('{')));
    if (!editing()) {
      const rows = Object.entries(meta);
      box.innerHTML = `${rows.length ? `<dl class="props">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${valueHtml(show(v))}</dd>`).join('')}</dl>` : '<p class="none">No properties. They can hold years, and anything else you like.</p>'}
        ${canEdit() ? '<button class="btn small" data-do="editprops">Edit properties</button>' : ''}`;
      return;
    }
    const known = [...new Set(['year', 'start', 'end', ...S.view.data.pages.flatMap((p) => Object.keys(p.meta))])];
    const row = (k = '', v = '') => `<div class="prow"><input class="in k" value="${esc(k)}" list="propnames" placeholder="name" aria-label="Name"><input class="in v" value="${esc(v)}" placeholder="value" aria-label="Value" ${objects.has(k) ? 'readonly title="Change this one with an AI, or in an export"' : ''}><button class="ib" data-remove aria-label="Remove">${IC.x}</button></div>`;
    const timed = ['year', 'start', 'end'].some((k) => k in meta);
    box.innerHTML = `<div class="prows">${Object.entries(meta).map(([k, v]) => row(k, show(v))).join('')}</div>
      <datalist id="propnames">${known.map((k) => `<option value="${esc(k)}">`).join('')}</datalist>
      <button class="btn small" data-do="addprop">Add property</button>
      <div class="yearadd" ${timed ? 'hidden' : ''}><p class="hint">Put this page on the timeline:</p><button class="btn small" data-years="year">One year</button><button class="btn small" data-years="start,end">Start and end</button></div>
      <p class="hint warn" role="alert" hidden></p>
      <p class="hint yearhint" ${timed ? '' : 'hidden'}>Use whole numbers; -300 is fine. Leave end empty when it still goes on.</p>
      <p class="hint">A value can link to a page: [Page name].</p>`;
    const rows = $('.prows', side);
    const read = () => {
      const next: Meta = {};
      for (const r of rows.querySelectorAll<HTMLElement>('.prow')) {
        const k = $<HTMLInputElement>('.k', r).value.trim(), raw = $<HTMLInputElement>('.v', r).value.trim();
        if (!k) continue;
        if (objects.has(k)) { next[k] = meta[k]; continue; }
        if (raw === '' && ['year', 'start', 'end'].includes(k)) continue;
        next[k] = lists.has(k) ? raw.split(',').map((x) => x.trim()).filter(Boolean) : /^-?\d{1,15}$/.test(raw) ? Number(raw) : raw;
      }
      meta = next;
      const problem = yearProblem(meta), warn = $('.warn', side), has = [...rows.querySelectorAll<HTMLInputElement>('.k')].some((x) => ['year', 'start', 'end'].includes(x.value.trim()));
      warn.hidden = !problem;
      warn.textContent = problem ?? '';
      $('.yearadd', side).hidden = has;
      $('.yearhint', side).hidden = !has;
      facts();
      touch();
    };
    rows.oninput = read;
    box.onclick = (e) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-remove]')) { el.closest('.prow')!.remove(); read(); }
      const add = el.closest<HTMLElement>('[data-years]')?.dataset.years?.split(',') ?? (el.closest('[data-do=addprop]') ? [''] : []);
      if (!add.length) return;
      rows.insertAdjacentHTML('beforeend', add.map((k) => row(k)).join(''));
      const first = rows.children[rows.children.length - add.length];
      $<HTMLInputElement>(add[0] ? '.v' : '.k', first).focus();
      if (add[0]) { $('.yearadd', side).hidden = true; $('.yearhint', side).hidden = false; }
    };
  };

  const showVersion = (v: string) => void attempt(async () => {
    const { content } = await S.world.version(id, v), { meta: m, body } = splitPage(content);
    dialog('Older version', `${Object.keys(m).length ? `<dl class="props">${Object.entries(m).map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(typeof x === 'object' ? JSON.stringify(x) : x)}</dd>`).join('')}</dl>` : ''}${plainHtml(body)}${canEdit() ? '<div class="dfoot"><button class="btn primary" data-restore>Restore this version</button></div>' : ''}`, (el, close) => {
      const b = el.querySelector<HTMLElement>('[data-restore]');
      if (b) b.onclick = async () => {
        close();
        if (!(await save())) return;
        await change(() => S.world.restoreVersion(id, v), 'Restored. The text you had is in the history.');
        await show(true);
      };
    }, true);
  });

  /** A link to a page that isn't there: only make it after a yes. */
  const createMissing = (name: string) => {
    const at = S.view.path(page().folderId).join(' / ');
    confirm(`Create ${name}?`, `This page doesn't exist yet. It will be made ${at ? `in ${at}` : 'at the top, outside any folder'}.`, 'Create page', () => newPage(page().folderId, name), false);
  };
  /** Start to write. The first page can be on screen without a tab; it gets one then. */
  const edit = () => { if (S.active === `page/${id}`) { S.editing.add(id); void show(true); } else openTab(`page/${id}`, true); };
  const act = (what: string, el: HTMLElement) => {
    const toggle = (p: Panel) => { panel = panel === p ? undefined : p; showPanel(); buttons(); };
    switch (what) {
      case 'edit': status = ''; edit(); break;
      case 'done': void done(); break;
      case 'editprops': edit(); break;
      case 'info': toggle(what); break;
      case 'close': panel = undefined; showPanel(); buttons(); break;
      case 'more': menu(el, [
        { label: 'History', icon: IC.history, run: () => { panel = 'history'; showPanel(); buttons(); } },
        { label: 'Show in graph', icon: IC.graph, run: () => openTab(`graph/${id}`) },
        ...(canEdit() ? ['-' as const,
          { label: 'Move to…', icon: IC.folder, run: () => moveDialog('page', id) },
          { label: 'Delete', icon: IC.x, danger: true, run: () => deletePage(page()) }] : []),
      ]); break;
    }
  };
  root.onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-do],[data-create],[data-version],[data-lens],[data-view],[data-star],[data-fold],[data-write],[data-need],[data-noneed],[data-setup]'), d = el?.dataset ?? {};
    const again = (sel: string) => { text(); doc.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true }); };
    if (e.target === root.firstElementChild && phone.matches && panel) act('close', root); // beside the floating panel
    else if (el?.dataset.do) act(el.dataset.do, el);
    else if (el?.dataset.create) createMissing(el.dataset.create);
    else if (el?.dataset.version) showVersion(el.dataset.version);
    else if (d.lens) { toggleLens(d.lens); again(`[data-lens="${d.lens}"]`); }
    else if (d.view) { setLensView(d.view as LensView); again(`[data-view="${d.view}"]`); }
    else if (d.star) light(d.star, el!);
    else if (d.fold) { if (!folded.delete(d.fold)) folded.add(d.fold); again(`[data-fold="${d.fold}"]`); }
    else if (d.write) { writeLens = d.write; act('edit', el!); }
    else if (d.need ?? d.noneed) void setNeeded((d.need ?? d.noneed)!, !!d.need);
    else if (d.setup) void setUpLens(d.setup);
    else if ((e.target as HTMLElement).closest('.facts') && !(e.target as HTMLElement).closest('a') && panel !== 'info') act('info', root);
    else if ((e.target as HTMLElement).matches('.md img,.lt img')) dialog((e.target as HTMLImageElement).alt || 'Image', `<img class="big" src="${esc((e.target as HTMLImageElement).src)}" alt="">`, () => undefined, true);
  };
  root.onkeydown = (e) => { if (e.key === 'Escape' && panel && phone.matches) act('close', root); if (e.key === 'Enter' && (e.target as HTMLElement).matches('span[data-create]')) (e.target as HTMLElement).click(); };
  void show();

  return {
    dispose() { gone = true; void save(); stop(); editor?.destroy(); root.onclick = root.onkeydown = null; },
    refresh() {
      if (gone || !page()) return;
      const stale = cache.get(id)?.version !== page().version;
      if (editing() !== !!editor || (!editor && (stale || lensesThen !== JSON.stringify(worldLenses()))) || (stale && !dirty && !saving)) void show(true);
      else { if (!editor && body) text(); buttons(); $('.crumb', doc).textContent = S.view.path(page().folderId).join(' / '); if (panel === 'info') links(); }
    },
  };
}

export function deletePage(p: Page) {
  const n = S.view.linkedFrom(p).length;
  confirm(`Delete ${p.name}?`, `${n ? `${plural(n, 'page')} ${n === 1 ? 'links' : 'link'} to it. ` : ''}You can bring it back for 48 hours.`, 'Delete', async () => {
    const d = await change(() => S.world.deletePage(p.id));
    if (d) toast(`Deleted ${p.name}.`, { label: 'Undo', run: () => void change(() => S.world.restoreDeleted(d.id)).then(() => S.view.page(p.id) && openPage(p)) });
    changed();
  });
}
