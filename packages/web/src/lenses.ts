/** How the notes on a page look: beside the story, or in it. */
import { lensName, lensState, partsOf, unknownLenses, type Lens, type Page, type Part } from '@world-building/core';
import { IC } from './icons.ts';
import { toHtml } from './render.ts';
import { S, canEdit, worldId } from './state.ts';
import { esc, local } from './ui.ts';

export type LensView = 'side' | 'inline';
export const lensView = (): LensView => (local.get('lens-view') === 'inline' ? 'inline' : 'side');
export const setLensView = (v: LensView) => local.set('lens-view', v);
const hiddenKey = () => `lenses-hidden:${worldId()}`;
export const hiddenLenses = (): string[] => { try { return JSON.parse(local.get(hiddenKey()) ?? '[]') as string[]; } catch { return []; } };
export const toggleLens = (id: string) => { const h = hiddenLenses(); local.set(hiddenKey(), JSON.stringify(h.includes(id) ? h.filter((x) => x !== id) : [...h, id])); };
const shown = (id: string) => !hiddenLenses().includes(id);

export const worldLenses = (): Lens[] => S.view.data.world.lenses ?? [];
/** The colour class of a lens. A lens that is not set up is grey, so a typo stands out. */
export const lensClass = (id: string) => `c-${worldLenses().find((l) => l.id === id)?.colour ?? 'grey'}`;
/** The lenses to show with a page: those of the world, then others it uses. */
export const lensesFor = (p: Pick<Page, 'lenses'>): string[] => [...worldLenses().map((l) => l.id), ...unknownLenses(p, worldLenses())];

const isKnown = (id: string) => worldLenses().some((l) => l.id === id);
const html = (md: string) => toHtml(md, S.view, S.urls, canEdit());
const setUp = (id: string) => isKnown(id) ? '' : `<span class="un">Not set up in this world.${S.me.admin ? ` <button data-setup="${esc(id)}">Set up</button>` : ''}</span>`;
const star = (id: string, n: number) => `<button class="star ${lensClass(id)}" data-star="${esc(id)}${n}" aria-label="${esc(lensName(id))} ${n}">${IC.star}${n}</button>`;

/** The buttons above a page that show or hide a lens, and the switch between the two views. */
export function lensBar(p: Page): string {
  const ids = lensesFor(p);
  if (!ids.length) return '';
  const chips = ids.filter((id) => lensState(p, id) !== 'not needed').map((id) =>
    `<button class="chip ${lensClass(id)}${lensState(p, id) === 'missing' ? ' miss' : ''}" data-lens="${esc(id)}" aria-pressed="${shown(id)}" title="Show or hide ${esc(lensName(id))}">${esc(lensName(id))}</button>`).join('');
  const view = (v: LensView, icon: string, label: string) => `<button data-view="${v}" aria-pressed="${lensView() === v}" title="${label}" aria-label="${label}">${icon}</button>`;
  return `${chips}<span class="seg" role="group" aria-label="View">${view('side', IC.side, 'Lenses beside the story')}${view('inline', IC.inline, 'Lenses in the story')}</span>`;
}

const emptyBox = (p: Page, id: string) => {
  const name = esc(lensName(id)), b = (what: string, label: string) => canEdit() ? `<button data-${what}="${esc(id)}">${label}</button>` : '';
  return lensState(p, id) === 'not needed' ? `<div class="lempty ok"><span>${name} is not needed here</span>${b('need', 'Undo')}</div>`
    : `<div class="lempty"><span>No ${name.toLowerCase()} yet</span>${b('write', 'Write it')}${b('noneed', 'Not needed')}</div>`;
};
const nothing = '<p class="wait">Nothing written here yet.</p>';

/** One note in the story. Its number only shows when the page has more of the same lens. */
function note(x: Part, all: Part[], folded: Set<string>): string {
  const key = `${x.lens}${x.number}`, on = !folded.has(key), many = all.filter((o) => o.lens === x.lens).length > 1;
  return `<section class="note ${lensClass(x.lens!)}"><button class="fold" data-fold="${esc(key)}" aria-expanded="${on}">${IC.chev}${esc(lensName(x.lens!))}${many ? ` ${x.number}` : ''}</button>${on ? `<div class="lt">${html(x.text)}</div>${setUp(x.lens!)}` : ''}</section>`;
}

/** A page with its notes between the paragraphs. */
export function inlineHtml(p: Page, body: string, folded: Set<string>): string {
  const parts = partsOf(body), ids = lensesFor(p);
  return `<div class="md">${parts.some((x) => !x.lens) ? '' : nothing}${parts.map((x) => !x.lens ? html(x.text) : shown(x.lens) ? note(x, parts, folded) : '').join('')}</div>
    <div class="lrest">${ids.filter((id) => shown(id) && lensState(p, id) !== 'written').map((id) => emptyBox(p, id)).join('')}</div>`;
}
/** Any text with its notes, to look at only; for an older version. */
export const plainHtml = (body: string) => { const parts = partsOf(body); return `<div class="md">${parts.map((x) => x.lens ? note(x, parts, new Set()) : html(x.text)).join('')}</div>`; };

/** The story with a star where each note stands, and the notes of each lens together beside it. */
export function sideHtml(p: Page, body: string): string {
  const parts = partsOf(body), ids = lensesFor(p).filter(shown), box = document.createElement('div');
  let first = '';
  for (const x of parts) {
    if (!x.lens) { const t = document.createElement('template'); t.innerHTML = html(x.text); if (first) { put(t.content, first); first = ''; } box.append(t.content); continue; }
    if (!shown(x.lens)) continue;
    const s = star(x.lens, x.number!);
    if (box.childElementCount) put(box, s); else first += s; // a note before any story: at its first paragraph
  }
  const has = (id: string) => lensState(p, id) === 'written', full = ids.filter((id) => has(id) || lensState(p, id) === 'missing'), fine = ids.filter((id) => lensState(p, id) === 'not needed');
  const lens = (id: string) => `<section class="lens ${lensClass(id)}"><h2>${esc(lensName(id))}${setUp(id)}</h2>${parts.filter((x) => x.lens === id).map((x) => `<div class="lnote" data-note="${esc(id)}${x.number}">${star(id, x.number!)}<div class="lt">${html(x.text)}</div></div>`).join('')}</section>`;
  const boxes = [...full.map((id) => has(id) ? lens(id) : emptyBox(p, id)), ...fine.map((id) => emptyBox(p, id))].join('');
  return `<div class="lgrid${full.length ? ' beside' : ''}"><div class="md">${parts.some((x) => !x.lens) ? box.innerHTML : nothing}</div>${boxes ? `<div class="lboxes">${boxes}</div>` : ''}</div>`;
}
/** Puts a star at the end of the last line of text in here. */
function put(root: HTMLElement | DocumentFragment, s: string) {
  let el = root.lastElementChild;
  if (!el) return;
  while (el.lastElementChild && /^(UL|OL|LI|BLOCKQUOTE)$/.test(el.tagName) && /^(UL|OL|LI|P|BLOCKQUOTE)$/.test(el.lastElementChild.tagName)) el = el.lastElementChild;
  if (/^(P|LI|H[1-6]|BLOCKQUOTE)$/.test(el.tagName)) el.insertAdjacentHTML('beforeend', s);
  else if (el.classList.contains('stars')) el.insertAdjacentHTML('beforeend', s);
  else el.insertAdjacentHTML('afterend', `<p class="stars">${s}</p>`);
}

/** Dots behind a page in the sidebar, for the lenses an admin chose to show there. */
export function lensDots(p: Page): string {
  const on = worldLenses().filter((l) => l.sidebar);
  if (!on.length) return '';
  return `<span class="dots" title="${esc(on.map((l) => `${lensName(l.id)}: ${lensState(p, l.id)}`).join('\n'))}">${on.map((l) => `<i class="c-${l.colour} ${{ written: '', missing: 'miss', 'not needed': 'non' }[lensState(p, l.id)]}"></i>`).join('')}</span>`;
}
