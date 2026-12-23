import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import type { Page } from '@world-building/core';
import type { Mounted } from './page.ts';
import { S, openPage } from './state.ts';
import { $, panZoom, zoomButtons } from './ui.ts';

interface Node extends SimulationNodeDatum { page: Page; r: number; near: Set<string>; x: number; y: number }

/** Pages as dots and links as lines. With a page: only what is within two links of it. */
export function mountGraph(root: HTMLElement, centre?: string): Mounted {
  root.innerHTML = `<div class="full gr"><canvas role="img" aria-label="Graph of linked pages"></canvas>${centre ? `<p class="gnote"></p>` : ''}${zoomButtons}</div>`;
  const el = $('.gr', root), canvas = $<HTMLCanvasElement>('canvas', root), ctx = canvas.getContext('2d')!;
  const view = { x: 0, y: 0, k: 1 };
  let nodes: Node[] = [], lines: { source: Node; target: Node }[] = [], hover: Node | undefined, shape = '';

  const build = () => {
    const pages = centre ? S.view.around(S.view.page(centre)!, 2).map((x) => x.page) : S.view.data.pages;
    const next = pages.map((p) => `${p.id}:${S.view.linksTo(p).map((x) => x.id)}`).join();
    if (next === shape) { nodes.forEach((n) => { n.page = S.view.page(n.page.id)!; }); paint(); return; }
    shape = next;
    const old = new Map(nodes.map((n) => [n.page.id, n]));
    nodes = pages.map((page, i) => {
      const near = new Set([...S.view.linksTo(page), ...S.view.linkedFrom(page)].map((x) => x.id)), o = old.get(page.id), a = i * 2.4;
      return { page, near, r: 4 + Math.min(10, Math.sqrt(near.size) * 2), x: o?.x ?? Math.cos(a) * 12 * Math.sqrt(i), y: o?.y ?? Math.sin(a) * 12 * Math.sqrt(i) };
    });
    const by = new Map(nodes.map((n) => [n.page.id, n]));
    lines = nodes.flatMap((n) => S.view.linksTo(n.page).flatMap((t) => { const target = by.get(t.id); return target ? [{ source: n, target }] : []; }));
    // Worked out at once instead of moving around: calmer, and the same every time.
    forceSimulation(nodes).force('link', forceLink<Node, { source: Node; target: Node }>(lines).distance(80).strength(0.4)).force('charge', forceManyBody().strength(-260))
      .force('collide', forceCollide<Node>((n) => n.r + 14)).force('x', forceX().strength(0.06)).force('y', forceY().strength(0.08)).force('center', forceCenter()).stop().tick(nodes.length > 600 ? 120 : 320);
    fit();
    paint();
  };
  const fit = () => {
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y), w = el.clientWidth, h = el.clientHeight;
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    view.k = Math.min(1.6, (w - 200) / (x1 - x0 || 1), (h - 120) / (y1 - y0 || 1));
    if (!(view.k > 0)) view.k = 0.5;
    view.x = w / 2 - ((x0 + x1) / 2) * view.k;
    view.y = h / 2 - ((y0 + y1) / 2) * view.k;
  };
  const paint = () => {
    const w = el.clientWidth, h = el.clientHeight, dpr = devicePixelRatio || 1, css = getComputedStyle(document.documentElement);
    // Resolves light-dark() for the canvas.
    const colour = (n: string) => { el.style.setProperty('outline-color', `var(${n})`); return getComputedStyle(el).outlineColor; };
    const ink = colour('--ink'), mute = colour('--mute'), line = colour('--line2'), hot = colour('--hot'), warm = colour('--warm');
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const X = (n: Node) => view.x + n.x * view.k, Y = (n: Node) => view.y + n.y * view.k;
    const lit = (n: Node) => !hover || n === hover || hover.near.has(n.page.id);
    for (const l of lines) {
      const on = hover && (l.source === hover || l.target === hover);
      ctx.strokeStyle = on ? hot : line;
      ctx.globalAlpha = hover && !on ? 0.35 : 1;
      ctx.lineWidth = on ? 1.6 : 1;
      ctx.beginPath(); ctx.moveTo(X(l.source), Y(l.source)); ctx.lineTo(X(l.target), Y(l.target)); ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = `500 12px ${css.getPropertyValue('--ui')}`;
    const taken: [number, number, number, number][] = [];
    for (const n of [...nodes].sort((a, b) => Number(b === hover) - Number(a === hover) || b.near.size - a.near.size)) {
      const x = X(n), y = Y(n), r = Math.max(2.5, n.r * Math.min(1.3, view.k));
      ctx.globalAlpha = lit(n) ? 1 : 0.25;
      ctx.fillStyle = n === hover || n.page.id === centre ? hot : hover?.near.has(n.page.id) ? warm : mute;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      // Names where they fit; the most linked pages go first.
      const half = ctx.measureText(n.page.name).width / 2, box: [number, number, number, number] = [x - half - 4, y + r + 2, x + half + 4, y + r + 18];
      if (n !== hover && (!lit(n) || taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]))) continue;
      taken.push(box);
      ctx.fillStyle = ink;
      ctx.fillText(n.page.name, x, y + r + 14);
    }
    ctx.globalAlpha = 1;
  };
  const at = (e: PointerEvent | MouseEvent) => {
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    return nodes.find((n) => Math.hypot(view.x + n.x * view.k - x, view.y + n.y * view.k - y) < Math.max(12, n.r * view.k + 4));
  };
  let drag: Node | undefined, moved = false;
  const zoomAt = panZoom(el, view, { min: 0.05, max: 6, change: () => paint(), grab: (e) => { if ((e.target as HTMLElement).closest('.zoom')) return true; drag = at(e); moved = false; if (drag) canvas.setPointerCapture(e.pointerId); return !!drag; } });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) { drag.x += e.movementX / view.k; drag.y += e.movementY / view.k; moved ||= Math.abs(e.movementX) + Math.abs(e.movementY) > 1; paint(); return; }
    const h = at(e);
    if (h !== hover) { hover = h; canvas.style.cursor = h ? 'pointer' : ''; paint(); }
  });
  canvas.addEventListener('pointerup', () => { const n = drag; drag = undefined; if (n && !moved) openPage(n.page); });
  $('.zoom', el).onclick = (e) => {
    const z = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]')?.dataset.zoom;
    if (z === 'fit') { fit(); paint(); } else if (z) zoomAt(el.clientWidth / 2, el.clientHeight / 2, z === 'in' ? 1.4 : 1 / 1.4);
  };
  const size = new ResizeObserver(() => paint());
  size.observe(el);
  const refresh = () => {
    if (centre) $('.gnote', el).textContent = `Around ${S.view.page(centre)?.name}`;
    if (S.view.data.pages.length) build();
  };
  refresh();
  return { dispose: () => size.disconnect(), refresh };
}
