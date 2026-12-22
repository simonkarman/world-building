import { spanText, type Page } from '@world-building/core';
import type { Mounted } from './page.ts';
import { S } from './state.ts';
import { $, esc, panZoom, zoomButtons } from './ui.ts';

const ROW = 30, HEAD = 34, GROUP = 30, STEPS = [1, 2, 5];

/** Pages with years, in a row per page and a group per folder. */
export function mountTimeline(root: HTMLElement): Mounted {
  root.innerHTML = `<div class="full tl"><div class="tlaxis"></div><div class="tlbody"></div>${zoomButtons}</div>`;
  const el = $('.tl', root), axis = $('.tlaxis', root), body = $('.tlbody', root);
  /** x: where year 0 is, in pixels; k: pixels per year; y: how far it is scrolled down. */
  const view = { x: 0, y: 0, k: 1 };
  let pages: Page[] = [], lo = 0, hi = 1, height = 0;

  const read = () => {
    pages = S.view.dated();
    lo = Math.min(...pages.map((p) => p.span!.start));
    hi = Math.max(...pages.map((p) => p.span!.end ?? p.span!.start));
    if (hi - lo < 10) { lo -= 5; hi += 5; }
  };
  const fit = () => { const w = el.clientWidth; view.k = (w * 0.8) / (hi - lo); view.x = w * 0.06 - lo * view.k; view.y = 0; };

  const paint = () => {
    if (!pages.length) return;
    const w = el.clientWidth, X = (y: number) => view.x + y * view.k;
    view.y = Math.min(0, Math.max(view.y, Math.min(0, el.clientHeight - HEAD - height - 40)));
    // Ticks at round years, at least 80 pixels apart.
    const raw = 80 / view.k, pow = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, (STEPS.find((s) => s * pow >= raw) ?? 10) * pow);
    const ticks: number[] = [];
    for (let y = Math.ceil(-view.x / view.k / step) * step; X(y) < w; y += step) ticks.push(y);
    axis.innerHTML = ticks.map((y) => `<span style="left:${X(y)}px">${y}</span>`).join('');
    const groups = new Map<string, Page[]>();
    for (const p of pages) { const g = S.view.path(p.folderId).join(' / '); groups.set(g, [...(groups.get(g) ?? []), p]); }
    let top = 0;
    const out: string[] = ticks.map((y) => `<i class="tick" style="left:${X(y)}px"></i>`);
    for (const [name, list] of [...groups].sort((a, b) => a[1][0].span!.start - b[1][0].span!.start)) {
      const icon = S.view.folder(list[0].folderId)?.icon;
      out.push(`<h3 style="top:${top + view.y}px">${icon ? `${esc(icon)} ` : ''}${esc(name || 'No folder')}</h3>`);
      top += GROUP;
      // Each page goes in the first row where it fits, its name included. Eras that follow each other share a row.
      const rows: number[] = [];
      for (const p of list) {
        const s = p.span!, point = s.end === s.start, x0 = X(s.start), x1 = point ? x0 : s.end === undefined ? Math.max(x0 + 60, w + 40) : Math.max(x0 + 6, X(s.end));
        const label = p.name.length * 7.2 + 24, inside = !point && Math.min(x1, w) - Math.max(x0, 0) > label, right = inside ? x1 : x1 + label;
        let r = rows.findIndex((end) => end <= x0 + 1);
        if (r < 0) r = rows.length;
        rows[r] = right;
        if (right < 0 || x0 > w) continue;
        const y = top + r * ROW + view.y;
        out.push(`<a href="#/${S.view.data.world.id}/page/${p.id}" class="ev${point ? ' point' : ''}${s.end === undefined ? ' open' : ''}" title="${esc(`${p.name}, ${spanText(s)}`)}" style="top:${y}px;left:${x0}px;${point ? '' : `width:${x1 - x0}px;`}"><span style="${inside ? `left:${Math.max(0, -x0) + 10}px` : `left:${point ? 14 : x1 - x0 + 8}px`}" >${esc(p.name)}</span></a>`);
      }
      top += rows.length * ROW + 14;
    }
    height = top;
    body.innerHTML = out.join('');
  };
  const refresh = () => {
    const first = !pages.length;
    read0();
    if (pages.length) { if (first) fit(); paint(); }
  };
  const read0 = () => {
    if (S.view.data.pages.some((p) => p.span)) { read(); el.classList.remove('nothing'); } else { pages = []; el.classList.add('nothing'); body.innerHTML = '<p class="blank">Nothing on the timeline yet.<br>Give a page a year, or a start and an end, under its Properties.</p>'; axis.innerHTML = ''; }
  };
  const zoomAt = panZoom(el, view, { min: 0.0001, max: 200, change: paint, grab: (e) => !!(e.target as HTMLElement).closest('a,button') });
  $('.zoom', el).onclick = (e) => {
    const z = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]')?.dataset.zoom;
    if (z === 'fit') { fit(); paint(); } else if (z) zoomAt(el.clientWidth / 2, 0, z === 'in' ? 1.5 : 1 / 1.5);
    view.y = Math.min(0, view.y);
  };
  const size = new ResizeObserver(() => paint());
  size.observe(el);
  refresh();
  return { dispose: () => size.disconnect(), refresh };
}
