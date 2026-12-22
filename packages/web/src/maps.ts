import type { Pin } from '@world-building/core';
import { IC } from './icons.ts';
import type { Mounted } from './page.ts';
import { S, canEdit, change, openTab, worldId } from './state.ts';
import { $, ask, attempt, confirm, dialog, esc, menu, panZoom, plural, zoomButtons } from './ui.ts';

/** All maps, and a button to make one. */
export function mountMaps(root: HTMLElement): Mounted {
  const refresh = () => {
    const { maps, images } = S.view.data;
    root.innerHTML = `<div class="sheet"><header class="shtop"><h1>Maps</h1>${canEdit() ? '<button class="btn primary" data-new>New map</button>' : ''}</header>
      ${maps.length ? `<ul class="maps">${maps.map((m) => `<li><a href="#/${worldId()}/map/${m.id}"><img src="${esc(S.urls[m.imageId] ?? '')}" alt="" loading="lazy"><b>${esc(m.name)}</b><small>${plural(m.pins.length, 'pin')}</small></a></li>`).join('')}</ul>`
        : `<p class="blank">No maps yet.${canEdit() ? '<br>Upload an image and put pins on it that open your pages.' : ''}</p>`}</div>`;
    const b = root.querySelector<HTMLElement>('[data-new]');
    if (b) b.onclick = () => dialog('New map', `<form><label>Name<input class="in" name="name" required autofocus></label><label>Image<input class="in" type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
      ${images.length ? `<label>Or one you already have<select class="in" name="image"><option value="">Choose…</option>${images.map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></label>` : ''}<div class="dfoot"><button class="btn primary">Create</button></div></form>`, (el, close) => {
      $<HTMLFormElement>('form', el).onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target as HTMLFormElement), file = f.get('file') as File, name = String(f.get('name')), button = $<HTMLButtonElement>('.dfoot .btn', el);
        if (!file.size && !f.get('image')) { $<HTMLInputElement>('[name=file]', el).focus(); return; }
        button.disabled = true;
        button.textContent = 'Uploading…';
        void change(async () => S.world.createMap(name, file.size ? (await S.world.upload(file, name)).id : String(f.get('image')))).then((m) => { if (m) { close(); openTab(`map/${m.id}`); } else { button.disabled = false; button.textContent = 'Create'; } });
      };
    });
  };
  refresh();
  return { dispose: () => undefined, refresh };
}

/** One map: move around, open pages from their pins, and place pins in edit mode. */
export function mountMap(root: HTMLElement, id: string): Mounted {
  const map = () => S.view.data.maps.find((m) => m.id === id)!;
  let edit = false, placed = false;
  root.innerHTML = `<div class="full mp"><div class="mlayer"><img alt="" draggable="false"></div><div class="pins"></div><div class="mbar"></div>${zoomButtons}</div>`;
  const el = $('.mp', root), layer = $('.mlayer', root), img = $<HTMLImageElement>('img', layer), pins = $('.pins', root), bar = $('.mbar', root);
  const view = { x: 0, y: 0, k: 1 };
  const fit = () => { const w = el.clientWidth, h = el.clientHeight; view.k = Math.min(w / img.naturalWidth, h / img.naturalHeight); view.x = (w - img.naturalWidth * view.k) / 2; view.y = (h - img.naturalHeight * view.k) / 2; };
  const place = (p: Pin) => `left:${view.x + (p.x / 100) * img.naturalWidth * view.k}px;top:${view.y + (p.y / 100) * img.naturalHeight * view.k}px`;
  const paint = () => {
    layer.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
    for (const b of pins.children as HTMLCollectionOf<HTMLElement>) { const p = map().pins.find((x) => x.id === b.dataset.pin); if (p) b.style.cssText = place(p); }
  };
  const text = (p: Pin) => p.label || (p.pageId && S.view.page(p.pageId)?.name) || 'Deleted page';
  const refresh = () => {
    if (!map()) return;
    const src = S.urls[map().imageId] ?? '';
    if (img.getAttribute('src')?.split('?')[0] !== src.split('?')[0]) { img.src = src; img.onload = () => { if (!placed) fit(); placed = true; draw(); }; }
    else if (placed) draw();
  };
  const draw = () => {
    pins.innerHTML = map().pins.map((p) => `<button class="pin${p.pageId ? '' : ' plain'}" data-pin="${esc(p.id)}">${IC.pin}<span>${esc(text(p))}</span></button>`).join('');
    bar.innerHTML = `<b>${esc(map().name)}</b>${canEdit() ? `${edit ? '<span class="hint">Click the map to add a pin. Drag a pin to move it.</span><button class="btn small primary" data-do="edit">Done</button>' : `<button class="ib" data-do="edit" title="Edit pins" aria-label="Edit pins">${IC.edit}</button><button class="ib" data-do="more" aria-label="More">${IC.dots}</button>`}` : ''}`;
    el.classList.toggle('edit', edit);
    paint();
  };
  const save = (next: Pin[]) => change(() => S.world.updateMap(id, { pins: next, expectedVersion: map().version }));
  const spot = (e: PointerEvent) => {
    const r = el.getBoundingClientRect(), pc = (n: number, size: number) => Math.min(100, Math.max(0, (n / (size * view.k)) * 100));
    return { x: pc(e.clientX - r.left - view.x, img.naturalWidth), y: pc(e.clientY - r.top - view.y, img.naturalHeight) };
  };
  const pinDialog = (at: { x: number; y: number }, old?: Pin) => dialog(old ? 'Pin' : 'New pin', `<form><label>Page<input class="in" name="page" list="pinpages" autofocus autocomplete="off" value="${esc(old?.pageId ? S.view.page(old.pageId)?.name ?? '' : '')}"></label><datalist id="pinpages">${S.view.data.pages.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
    <label>Other text<input class="in" name="label" autocomplete="off" value="${esc(old?.label ?? '')}" placeholder="Leave empty to show the page name"></label><p class="hint warn" hidden></p><div class="dfoot">${old ? '<button type="button" class="btn danger" data-del>Remove</button>' : ''}<button class="btn primary">${old ? 'Save' : 'Add'}</button></div></form>`, (d, close) => {
    const rest = () => map().pins.filter((p) => p.id !== old?.id);
    if (old) $('[data-del]', d).onclick = () => { close(); void save(rest()); };
    $<HTMLFormElement>('form', d).onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement), name = String(f.get('page')).trim(), label = String(f.get('label')).trim() || undefined, page = name ? S.view.byName(name) : undefined, warn = $('.warn', d);
      if ((name && !page) || (!page && !label)) { warn.hidden = false; warn.textContent = name ? `There is no page called ${name}.` : 'Choose a page, or fill in a text.'; return; }
      close();
      void save([...rest(), { ...at, id: old?.id ?? '', pageId: page?.id, label }]);
    };
  });

  let drag: { pin: Pin; el: HTMLElement; moved: boolean } | undefined, down: { x: number; y: number } | undefined;
  const zoomAt = panZoom(el, view, { min: 0.02, max: 8, change: paint, grab: (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.mbar,.zoom')) return true;
    const b = t.closest<HTMLElement>('[data-pin]');
    if (b) { drag = { pin: map().pins.find((p) => p.id === b.dataset.pin)!, el: b, moved: false }; if (edit) b.setPointerCapture(e.pointerId); return true; }
    down = { x: e.clientX, y: e.clientY };
    return false;
  } });
  el.addEventListener('pointermove', (e) => {
    if (!drag || !edit || !e.buttons) return;
    drag.moved ||= Math.abs(e.movementX) + Math.abs(e.movementY) > 1;
    if (drag.moved) { Object.assign(drag.pin, spot(e)); paint(); }
  });
  el.addEventListener('pointerup', (e) => {
    const d = drag, from = down;
    drag = down = undefined;
    if (d) { if (d.moved) void save(map().pins); else if (edit) pinDialog({ x: d.pin.x, y: d.pin.y }, d.pin); else if (d.pin.pageId && S.view.page(d.pin.pageId)) openTab(`page/${d.pin.pageId}`); }
    else if (edit && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4) pinDialog(spot(e));
  });
  pins.onkeydown = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pin]'), p = b && map().pins.find((x) => x.id === b.dataset.pin); if (e.key === 'Enter' && p) { if (edit) pinDialog(p, p); else if (p.pageId) openTab(`page/${p.pageId}`); } };
  bar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-do]');
    if (b?.dataset.do === 'edit') { edit = !edit; draw(); }
    if (b?.dataset.do === 'more') menu(b, [
      { label: 'Rename', run: () => ask('Rename map', map().name, 'Rename', async (name) => { await S.world.updateMap(id, { name }); await change(async () => undefined); }) },
      { label: 'Delete', danger: true, run: () => confirm(`Delete ${map().name}?`, 'The map and its pins go. The image and your pages stay. To bring a map back you need a backup.', 'Delete', () => change(() => S.world.deleteMap(id))) },
    ]);
  };
  $('.zoom', el).onclick = (e) => {
    const z = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]')?.dataset.zoom;
    if (z === 'fit') { fit(); paint(); } else if (z) zoomAt(el.clientWidth / 2, el.clientHeight / 2, z === 'in' ? 1.4 : 1 / 1.4);
  };
  void attempt(async () => refresh());
  return { dispose: () => undefined, refresh };
}
