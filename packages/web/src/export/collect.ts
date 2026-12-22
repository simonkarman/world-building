import type { Page, WorldView } from '@world-building/core';
import { S, reload } from '../state.ts';

export interface Exported { view: WorldView; texts: Map<string, string>; images: Map<string, Blob> }

/** Reads every page and image of the world, a few at a time. */
export async function collect(progress: (n: number, of: number) => void): Promise<Exported> {
  await reload();
  S.urls = await S.world.imageUrls();
  const { view } = S, texts = new Map<string, string>(), images = new Map<string, Blob>();
  const jobs = [
    ...view.data.pages.map((p: Page) => async () => { texts.set(p.id, (await S.world.page(p.id)).content); }),
    ...view.data.images.map((i) => async () => { const r = await fetch(S.urls[i.id], { cache: 'no-store' }); if (!r.ok) throw new Error(`Could not read ${i.name}`); images.set(i.name, new Blob([await r.arrayBuffer()], { type: i.type })); }),
  ];
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < jobs.length) { await jobs[next++](); progress(++done, jobs.length); } }));
  return { view, texts, images };
}

export function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
