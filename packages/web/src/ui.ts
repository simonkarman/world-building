/** Small shared pieces: escaping, messages, menus and dialogs. */
import { ApiError } from './api.ts';
import { IC } from './icons.ts';

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
export const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const local = {
  get: (k: string) => { try { return localStorage.getItem(k) ?? undefined; } catch { return undefined; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

export const when = (iso: string) => {
  const d = new Date(iso), time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `today ${time}`;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })} ${time}`;
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

let timer = 0;
export function toast(msg: string, action?: { label: string; run: () => void }) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  if (action) $('button', t).onclick = () => { t.hidden = true; action.run(); };
  clearTimeout(timer);
  timer = window.setTimeout(() => { t.hidden = true; }, action ? 8000 : 4000);
}

/** Runs something that can fail and says so when it does. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) {
    if (e instanceof ApiError && e.status === 401) return undefined;
    if (!(e instanceof ApiError)) console.error(e);
    toast(e instanceof ApiError ? e.message : 'That did not work. Check your connection and try again.');
    return undefined;
  }
}

export interface MenuItem { label: string; run: () => void; danger?: boolean; current?: boolean; icon?: string }
let closeMenu: (() => void) | undefined;
/** A menu under a button (or at a point). */
export function menu(at: HTMLElement | { x: number; y: number }, items: (MenuItem | '-')[], title?: string) {
  closeMenu?.();
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = (title ? `<p class="mtitle">${esc(title)}</p>` : '') + items.map((i, n) => i === '-' ? '<hr>'
    : `<button role="menuitem" data-n="${n}" class="${i.danger ? 'danger' : ''}">${i.icon ? `<span class="mi">${i.icon}</span>` : ''}<span>${esc(i.label)}</span>${i.current ? IC.check : ''}</button>`).join('');
  document.body.append(el);
  const r = at instanceof HTMLElement ? at.getBoundingClientRect() : { left: at.x, right: at.x, bottom: at.y, top: at.y };
  const { offsetWidth: w, offsetHeight: h } = el;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  el.style.top = `${r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  const buttons = [...el.querySelectorAll('button')];
  const back = document.activeElement as HTMLElement | null;
  buttons[0]?.focus({ preventScroll: true });
  const close = () => { el.remove(); document.removeEventListener('pointerdown', outside, true); closeMenu = undefined; };
  const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
  closeMenu = close;
  document.addEventListener('pointerdown', outside, true);
  el.onkeydown = (e) => {
    if (e.key === 'Escape') { close(); back?.focus(); }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step) { e.preventDefault(); buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length].focus(); }
  };
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-n]');
    if (!b) return;
    close();
    (items[Number(b.dataset.n)] as MenuItem).run();
  };
}

/** A dialog with your own HTML. Close it with the returned function; Escape works too. */
export function dialog(title: string, html: string, setup: (el: HTMLDialogElement, close: () => void) => void, wide = false) {
  const el = document.createElement('dialog');
  el.className = `dlg${wide ? ' wide' : ''}`;
  el.innerHTML = `<header><h2>${esc(title)}</h2><button class="ib" data-close aria-label="Close">${IC.x}</button></header><div class="dbody">${html}</div>`;
  document.body.append(el);
  const close = () => el.close();
  el.onclose = () => el.remove();
  el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
  $('[data-close]', el).onclick = close;
  setup(el, close);
  el.showModal();
  $<HTMLInputElement>('[autofocus]', el)?.select?.();
  return close;
}

/** Asks for one line of text. */
export function ask(title: string, value: string, button: string, run: (v: string) => Promise<unknown>) {
  dialog(title, `<form><input class="in" name="v" value="${esc(value)}" autofocus autocomplete="off" aria-label="${esc(title)}" required><div class="dfoot"><button class="btn primary">${esc(button)}</button></div></form>`, (el, close) => {
    $<HTMLFormElement>('form', el).onsubmit = async (e) => {
      e.preventDefault();
      if (await attempt(async () => { await run($<HTMLInputElement>('input', el).value.trim()); return true; })) close();
    };
  });
}

/** Asks for a yes first. */
export function confirm(title: string, text: string, button: string, run: () => Promise<unknown>, danger = true) {
  dialog(title, `<p>${esc(text)}</p><div class="dfoot"><button class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes autofocus>${esc(button)}</button></div>`, (el, close) => {
    $('[data-no]', el).onclick = close;
    $('[data-yes]', el).onclick = () => { close(); void attempt(run); };
  });
}

/** Moves and zooms something with the mouse wheel, two fingers, or by dragging the background. */
export function panZoom(el: HTMLElement, view: { x: number; y: number; k: number }, opts: { min: number; max: number; change: () => void; grab?: (e: PointerEvent) => boolean }) {
  const zoomAt = (px: number, py: number, f: number) => {
    const k = Math.min(opts.max, Math.max(opts.min, view.k * f));
    view.x = px - (px - view.x) * (k / view.k);
    view.y = py - (py - view.y) * (k / view.k);
    view.k = k;
    opts.change();
  };
  const pointers = new Map<number, { x: number; y: number }>();
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = el.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });
  el.addEventListener('pointerdown', (e) => {
    if (e.button || opts.grab?.(e)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (pointers.size === 1) { view.x += e.clientX - p.x; view.y += e.clientY - p.y; opts.change(); }
    else {
      const o = [...pointers].find(([id]) => id !== e.pointerId)![1], r = el.getBoundingClientRect();
      const before = Math.hypot(p.x - o.x, p.y - o.y), after = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (before > 0) zoomAt((e.clientX + o.x) / 2 - r.left, (e.clientY + o.y) / 2 - r.top, after / before);
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  const up = (e: PointerEvent) => pointers.delete(e.pointerId);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  return zoomAt;
}
export const zoomButtons = `<div class="zoom"><button class="ib" data-zoom="in" aria-label="Zoom in">${IC.plus}</button><button class="ib" data-zoom="out" aria-label="Zoom out">${IC.minus}</button><button class="ib" data-zoom="fit" aria-label="Show everything">${IC.fit}</button></div>`;
