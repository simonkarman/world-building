import { strToU8, zip, type Zippable } from 'fflate';
import type { Exported } from './collect.ts';

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '').replace(/[. ]+$/, '') || '-';

/** Every page as Markdown in its folder, the images, and world.json with the rest. */
export async function makeZip({ view, texts, images }: Exported): Promise<Blob> {
  const files: Zippable = {};
  for (const p of view.data.pages) {
    const path = view.path(p.folderId).map(safe);
    let at = [...path, safe(p.name)].join('/');
    while (`${at}.md` in files) at += '-';
    // image:name only means something in this app; a normal path works everywhere.
    files[`${at}.md`] = strToU8((texts.get(p.id) ?? '').replace(/(!\[[^\]\n]*\]\()image:/g, `$1${'../'.repeat(path.length)}images/`));
  }
  for (const [name, blob] of images) files[`images/${name}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  const { world, folders, maps } = view.data;
  files['world.json'] = strToU8(JSON.stringify({
    name: world.name, icon: world.icon, description: world.description, instructions: world.instructions, lenses: world.lenses,
    folders: folders.map((f) => ({ path: view.path(f.id).join('/'), icon: f.icon })),
    order: view.inOrder().map((p) => p.name),
    maps: maps.map((m) => ({ name: m.name, image: view.data.images.find((i) => i.id === m.imageId)?.name, pins: m.pins.map((x) => ({ x: x.x, y: x.y, page: x.pageId && view.page(x.pageId)?.name, label: x.label })) })),
  }, null, 2));
  return new Promise((ok, fail) => zip(files, (e, data) => e ? fail(e) : ok(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))));
}
