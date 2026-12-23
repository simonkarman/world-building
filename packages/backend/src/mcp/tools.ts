import { MAX_PAGE_BYTES, NotFound, STORY, UserError, lensState, nameKey, partsOf, spanText, splitPage, storyIn, unknownLenses, type Page, type Pin, type Role, type WorldView } from '@world-building/core';
import type { Edit, WorldService } from '../service.ts';

type Json = Record<string, unknown>;
export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export interface ToolDef {
  name: string; title: string; description: string; inputSchema: Json;
  /** Keys with the viewer role only see the tools that read. */
  needs: Role;
  destructive?: boolean;
  run: (s: WorldService, args: Json) => Promise<string | Content[]>;
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const obj = (properties: Json, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const PAGE = str('Page name (capitals don\'t matter) or id.');
const VERSION = num('The version you last read. The change is refused when the page changed since.');
const FOLDER = str('Folder path, e.g. "Places/Cities". Empty for the top.');

const json = (x: unknown) => JSON.stringify(x, null, 2);
const need = (a: Json, k: string): string => {
  const v = a[k];
  if (typeof v !== 'string' || !v) throw new UserError(`${k} is required.`);
  return v;
};
const optNum = (a: Json, k: string) => { const v = a[k]; if (v !== undefined && typeof v !== 'number') throw new UserError(`${k} must be a number.`); return v as number | undefined; };
const find = (v: WorldView, ref: string): Page => {
  const p = v.byName(ref) ?? v.page(ref);
  if (p) return p;
  const q = nameKey(ref), like = v.data.pages.filter((x) => nameKey(x.name).includes(q) || q.includes(nameKey(x.name))).slice(0, 5).map((x) => x.name);
  throw new NotFound(`No page called ${ref}.${like.length ? ` Did you mean: ${like.join(', ')}?` : ''}`);
};
const findFolder = (v: WorldView, path: string) => {
  const f = v.folderByPath(path);
  if (!f) throw new NotFound(`No folder ${path}. get_overview lists the folders.`);
  return f;
};
const line = (v: WorldView, p: Page) => ({ name: p.name, folder: v.path(p.folderId).join('/') || undefined, years: p.span && spanText(p.span) });
/** Says it when a page uses a lens the world doesn't have: most often a typo. */
const lensWarning = async (s: WorldService, p: Page) => {
  if (!p.lenses?.length) return undefined;
  const { lenses = [] } = await s.world(), unknown = unknownLenses(p, lenses);
  return unknown.length ? `This world has no lens called ${unknown.join(' or ')}. Its lenses: ${lenses.map((l) => l.id).join(', ') || 'none'}. The text is saved; check the spelling, or ask the owner to set it up.` : undefined;
};
const saved = async (s: WorldService, p: Page) => json({ saved: p.name, id: p.id, version: p.version, warning: await lensWarning(s, p) });

async function full(s: WorldService, v: WorldView, p: Page) {
  return {
    ...line(v, p), id: p.id, version: p.version, updatedAt: p.updatedAt, updatedBy: p.updatedBy,
    linksTo: v.linksTo(p).map((x) => x.name), linkedFrom: v.linkedFrom(p).map((x) => x.name), missingPages: v.missing(p),
    lenses: v.data.world.lenses?.length ? Object.fromEntries(v.data.world.lenses.map((l) => [l.id, lensState(p, l.id)])) : undefined, content: await s.content(p),
  };
}

export const TOOLS: ToolDef[] = [
  {
    name: 'get_overview', title: 'Overview of the world', needs: 'viewer',
    description: 'What this world is, its folders with the pages in them, in the order people gave them, and its maps. Start here.',
    inputSchema: obj({}),
    run: async (s) => {
      const v = await s.view(), { world } = v.data;
      const out: string[] = [`# ${world.name}`, world.description ?? '', `${v.data.pages.length} pages. You can ${s.role === 'editor' ? 'read and change' : 'only read'} this world.`, ''];
      const walk = (id: string | null, d: number) => {
        for (const { kind, item } of v.children(id)) {
          if (kind === 'folder') { out.push(`${'  '.repeat(d)}- ${item.icon ? `${item.icon} ` : ''}${item.name}/`); walk(item.id, d + 1); }
          else out.push(`${'  '.repeat(d)}- ${item.name}${item.span ? ` (${spanText(item.span)})` : ''}`);
        }
      };
      walk(null, 0);
      if (v.data.maps.length) out.push('', `Maps: ${v.data.maps.map((m) => m.name).join(', ')}`);
      return out.join('\n');
    },
  },
  {
    name: 'list_pages', title: 'List pages', needs: 'viewer',
    description: 'Find pages by part of their name, by folder (with everything under it), or by a front matter key and value. Does not search in the text. They come in the order of the tree.',
    inputSchema: obj({ name: str('Part of a page name.'), folder: FOLDER, key: str('A front matter key the page must have.'), value: str('The value that key must have.') }),
    run: async (s, a) => {
      const v = await s.view(), q = typeof a.name === 'string' ? nameKey(a.name) : '', ids = a.folder ? v.under(findFolder(v, String(a.folder)).id) : undefined;
      const hits = v.inOrder().filter((p) => (!q || nameKey(p.name).includes(q)) && (!ids || (p.folderId !== null && ids.has(p.folderId)))
        && (!a.key || (p.meta[String(a.key)] !== undefined && (a.value === undefined || nameKey(String(p.meta[String(a.key)])) === nameKey(String(a.value))))));
      return hits.length ? json(hits.map((p) => line(v, p))) : 'No pages match.';
    },
  },
  {
    name: 'get_page', title: 'Read a page', needs: 'viewer',
    description: 'One page: its whole text with front matter and the notes of every lens, its version, what it links to and what links to it.',
    inputSchema: obj({ page: PAGE }, ['page']),
    run: async (s, a) => { const v = await s.view(); return json(await full(s, v, find(v, need(a, 'page')))); },
  },
  {
    name: 'get_linked_pages', title: 'Read a page and the pages around it', needs: 'viewer',
    description: 'A page with the pages it links to and the pages that link to it, like a spider web: depth 1 is direct links, 2 also their links, 3 one step more. Nearest pages come first with their text; pages that no longer fit are only named.',
    inputSchema: obj({ page: PAGE, depth: num('How many links away, 1 to 3. Default 1.'), max_chars: num('How much text to return at most. Default 40000, at most 120000.') }, ['page']),
    run: async (s, a) => {
      const v = await s.view(), depth = Math.min(3, Math.max(1, optNum(a, 'depth') ?? 1)), max = Math.min(120_000, optNum(a, 'max_chars') ?? 40_000);
      const web = v.around(find(v, need(a, 'page')), depth);
      const pages: unknown[] = [], leftOut: unknown[] = [];
      let used = 0;
      for (const { page, distance } of web) {
        if (used >= max) { leftOut.push({ ...line(v, page), distance }); continue; }
        const f = await full(s, v, page);
        if (used && used + f.content.length > max) { leftOut.push({ ...line(v, page), distance }); continue; }
        used += f.content.length;
        pages.push({ distance, ...f });
      }
      return json({ pages, notIncluded: leftOut.length ? leftOut : undefined });
    },
  },
  {
    name: 'get_lens', title: 'Read one lens', needs: 'viewer',
    description: `Only the notes of one lens (such as art), or only the ${STORY}, of a page and the pages linked to it. Use it to collect what one job needs, such as everything about how a place and its people look. The number of a note is its place on the page now; it changes when notes are added.`,
    inputSchema: obj({ page: PAGE, lens: str(`The lens, or "${STORY}" for the text of the pages without any lens.`), depth: num('How many links away, 0 (only this page) to 3. Default 1.'), max_chars: num('How much text to return at most. Default 40000, at most 120000.') }, ['page', 'lens']),
    run: async (s, a) => {
      const v = await s.view(), lens = need(a, 'lens').trim().toLowerCase(), known = [STORY, ...(v.data.world.lenses ?? []).map((l) => l.id)];
      if (!known.includes(lens) && !v.data.pages.some((p) => p.lenses?.includes(lens))) throw new NotFound(`This world has no lens called ${lens}. Choose from: ${known.join(', ')}.`);
      const depth = Math.min(3, Math.max(0, optNum(a, 'depth') ?? 1)), max = Math.min(120_000, optNum(a, 'max_chars') ?? 40_000);
      const out: string[] = [], rest: string[] = [];
      let used = 0;
      for (const { page: p } of v.around(find(v, need(a, 'page')), depth)) {
        if (used >= max) { rest.push(`${p.name}: left out, there was no room. Ask for it on its own.`); continue; }
        const { body } = splitPage(await s.content(p));
        const found = lens === STORY ? [storyIn(body)].filter(Boolean).map((text) => `<${STORY} page="${p.name}">\n${text}\n</${STORY}>`)
          : partsOf(body).filter((x) => x.lens === lens).map((x) => `<${lens} page="${p.name}" number="${x.number}">\n${x.text}\n</${lens}>`);
        if (!found.length) rest.push(`${p.name}: ${lens !== STORY && lensState(p, lens) === 'not needed' ? `has no ${lens}, on purpose` : `no ${lens} written yet`}`);
        used += found.join('').length;
        out.push(...found);
      }
      return [...out, rest.join('\n')].filter(Boolean).join('\n\n');
    },
  },
  {
    name: 'get_timeline', title: 'Read the timeline', needs: 'viewer',
    description: 'Pages with years in order, optionally only those that touch a period or are in a folder.',
    inputSchema: obj({ from: num('First year.'), to: num('Last year.'), folder: FOLDER }),
    run: async (s, a) => {
      const v = await s.view(), from = optNum(a, 'from') ?? -Infinity, to = optNum(a, 'to') ?? Infinity, ids = a.folder ? v.under(findFolder(v, String(a.folder)).id) : undefined;
      const hits = v.dated().filter((p) => p.span!.start <= to && (p.span!.end ?? Infinity) >= from && (!ids || (p.folderId !== null && ids.has(p.folderId))));
      return hits.length ? hits.map((p) => `${spanText(p.span!)}: ${p.name}${p.folderId ? ` (${v.path(p.folderId).join('/')})` : ''}`).join('\n') : 'No pages with years here.';
    },
  },
  {
    name: 'find_loose_ends', title: 'Find loose ends', needs: 'viewer',
    description: 'Links to pages that do not exist yet, most wanted first, pages without any links, and per lens the pages where it is still missing.',
    inputSchema: obj({}),
    run: async (s) => json((await s.view()).looseEnds()),
  },
  {
    name: 'get_page_history', title: 'Read a page\'s history', needs: 'viewer',
    description: 'The versions of a page, newest first. With versionId: the text of that version.',
    inputSchema: obj({ page: PAGE, versionId: str('An id from the list.') }, ['page']),
    run: async (s, a) => {
      const p = find(await s.view(), need(a, 'page'));
      if (a.versionId) return s.versionContent(p.id, String(a.versionId));
      return json((await s.history(p.id)).map(({ pageId: _p, startedAt: _s, ...h }) => h));
    },
  },
  {
    name: 'list_images', title: 'List images', needs: 'viewer',
    description: 'The images in this world and the pages that show them. Show one on a page with ![caption](image:<name>).',
    inputSchema: obj({}),
    run: async (s) => {
      const v = await s.view();
      return json(v.data.images.map((i) => ({ name: i.name, kb: Math.round(i.size / 1000), usedOn: v.data.pages.filter((p) => p.images.includes(i.name)).map((p) => p.name) })));
    },
  },
  {
    name: 'get_image', title: 'Look at an image', needs: 'viewer',
    description: 'See one image, by its name from list_images. At most 3 MB.',
    inputSchema: obj({ name: str('Image name, e.g. "kimora.png".') }, ['name']),
    run: async (s, a) => {
      const i = (await s.view()).data.images.find((x) => x.name === need(a, 'name'));
      if (!i) throw new NotFound(`No image ${a.name}. list_images has the names.`);
      if (i.size > 3_000_000) throw new UserError('This image is too large to send here. The owner can open it in the web app.');
      return [{ type: 'image', data: (await s.imageData(i)).toString('base64'), mimeType: i.type }];
    },
  },
  {
    name: 'get_maps', title: 'Read the maps', needs: 'viewer',
    description: 'Every map with its image and its pins. x and y are percentages from the left and the top.',
    inputSchema: obj({}),
    run: async (s) => {
      const v = await s.view();
      return json(v.data.maps.map((m) => ({ map: m.name, image: v.data.images.find((i) => i.id === m.imageId)?.name, pins: m.pins.map((p) => ({ id: p.id, x: p.x, y: p.y, page: p.pageId && v.page(p.pageId)?.name, label: p.label })) })));
    },
  },

  /* ---------- changing ---------- */
  {
    name: 'create_pages', title: 'Create pages', needs: 'editor',
    description: 'Create one or more pages. Folders that don\'t exist are made. Reports per page whether it worked; a name that is taken is refused.',
    inputSchema: obj({
      pages: { type: 'array', maxItems: 25, items: obj({ name: str('Unique in the whole world. It is the title, so don\'t repeat it in the text.'), folder: FOLDER, content: str(`Markdown, optionally starting with front matter between --- lines. At most ${MAX_PAGE_BYTES / 1000} KB.`) }, ['name', 'content']) },
    }, ['pages']),
    run: async (s, a) => {
      if (!Array.isArray(a.pages) || !a.pages.length || a.pages.length > 25) throw new UserError('pages must be a list of 1 to 25 pages.');
      const out: unknown[] = [];
      for (const p of a.pages as Json[]) {
        try {
          const page = await s.createPage({ name: need(p, 'name'), content: String(p.content ?? ''), folderId: await s.ensureFolder(p.folder as string | undefined) });
          out.push({ created: page.name, id: page.id, version: page.version, warning: await lensWarning(s, page) });
        } catch (e) { if (!(e instanceof UserError)) throw e; out.push({ failed: p.name, why: e.message }); }
      }
      return json(out);
    },
  },
  {
    name: 'edit_page', title: 'Edit a page', needs: 'editor',
    description: 'Replace passages on a page. Each old_text must be on the page exactly once, front matter included. All edits happen, or none.',
    inputSchema: obj({ page: PAGE, edits: { type: 'array', minItems: 1, items: obj({ old_text: str('Exact text to replace.'), new_text: str('What to put there.') }, ['old_text', 'new_text']) }, expectedVersion: VERSION }, ['page', 'edits']),
    run: async (s, a) => {
      if (!Array.isArray(a.edits) || !a.edits.length) throw new UserError('edits must be a list.');
      return saved(s, await s.editPage(find(await s.view(), need(a, 'page')).id, a.edits as Edit[], optNum(a, 'expectedVersion')));
    },
  },
  {
    name: 'update_page', title: 'Replace a page\'s text', needs: 'editor',
    description: 'Replace everything on a page, front matter included. For small changes use edit_page.',
    inputSchema: obj({ page: PAGE, content: str('The whole new page.'), expectedVersion: VERSION }, ['page', 'content', 'expectedVersion']),
    run: async (s, a) => {
      if (typeof a.content !== 'string') throw new UserError('content is required.');
      if (typeof a.expectedVersion !== 'number') throw new UserError('expectedVersion is required: read the page first.');
      return saved(s, await s.savePage(find(await s.view(), need(a, 'page')).id, a.content, a.expectedVersion));
    },
  },
  {
    name: 'set_metadata', title: 'Set front matter', needs: 'editor',
    description: 'Set front matter keys on a page and leave the rest alone. null removes a key. year is one year; start with an optional end is a period.',
    inputSchema: obj({ page: PAGE, values: { type: 'object', description: 'For example { "start": 1200, "end": 1250, "year": null, "ruler": "[Ann]" }.', additionalProperties: true }, expectedVersion: VERSION }, ['page', 'values']),
    run: async (s, a) => {
      if (!a.values || typeof a.values !== 'object' || Array.isArray(a.values)) throw new UserError('values must be an object.');
      return saved(s, await s.setMeta(find(await s.view(), need(a, 'page')).id, a.values as Json, optNum(a, 'expectedVersion')));
    },
  },
  {
    name: 'rename_page', title: 'Rename a page', needs: 'editor',
    description: 'Rename a page. Every link to it is updated.',
    inputSchema: obj({ page: PAGE, name: str('The new name.') }, ['page', 'name']),
    run: async (s, a) => { const r = await s.renamePage(find(await s.view(), need(a, 'page')).id, need(a, 'name')); return json({ renamed: r.page.name, version: r.page.version, linksUpdatedOn: r.updated }); },
  },
  {
    name: 'move_page', title: 'Move a page', needs: 'editor',
    description: 'Move a page to another folder, which is made when it doesn\'t exist. Links keep working.',
    inputSchema: obj({ page: PAGE, folder: FOLDER }, ['page', 'folder']),
    run: async (s, a) => { const p = find(await s.view(), need(a, 'page')); return saved(s, await s.movePage(p.id, await s.ensureFolder(a.folder as string))); },
  },
  {
    name: 'restore_version', title: 'Restore a version', needs: 'editor',
    description: 'Bring back an older text of a page as its newest version.',
    inputSchema: obj({ page: PAGE, versionId: str('An id from get_page_history.') }, ['page', 'versionId']),
    run: async (s, a) => saved(s, await s.restoreVersion(find(await s.view(), need(a, 'page')).id, need(a, 'versionId'))),
  },
  {
    name: 'set_folder', title: 'Create or change a folder', needs: 'editor',
    description: 'Create a folder, or change its emoji, name or place. Missing folders on the path are made.',
    inputSchema: obj({ folder: FOLDER, icon: str('One emoji. Empty removes it.'), newName: str('New name.'), newParent: str('Path of the folder to move it into. Empty for the top.') }, ['folder']),
    run: async (s, a) => {
      const id = await s.ensureFolder(need(a, 'folder'));
      if (!id) throw new UserError('folder is required.');
      const f = await s.updateFolder(id, {
        ...(a.icon !== undefined ? { icon: String(a.icon) } : {}), ...(a.newName ? { name: String(a.newName) } : {}),
        ...(a.newParent !== undefined ? { parentId: await s.ensureFolder(String(a.newParent)) } : {}),
      });
      return json({ folder: (await s.view()).path(f.id).join('/'), icon: f.icon });
    },
  },
  {
    name: 'set_order', title: 'Set the order in a folder', needs: 'editor',
    description: 'Set the order of the pages and folders directly inside one folder, for everyone. Name them from first to last; what you leave out comes after, by name. An empty list sorts by name again.',
    inputSchema: obj({ folder: FOLDER, names: { type: 'array', items: { type: 'string' }, description: 'Names of pages and folders in this folder. End a folder with / when a page has the same name.' } }, ['names']),
    run: async (s, a) => {
      if (!Array.isArray(a.names)) throw new UserError('names must be a list.');
      const v = await s.view(), id = a.folder ? findFolder(v, String(a.folder)).id : null, inside = v.children(id);
      const ids = a.names.map((n) => {
        const name = nameKey(String(n).replace(/\/$/, '')), is = (kind: string) => inside.find((c) => c.kind === kind && nameKey(c.item.name) === name);
        const hit = String(n).endsWith('/') ? is('folder') : is('page') ?? is('folder');
        if (!hit) throw new NotFound(`${String(n)} is not directly in this folder.`);
        return hit.item.id;
      });
      await s.setOrder(id, ids);
      return json((await s.view()).children(id).map((c) => c.kind === 'folder' ? `${c.item.name}/` : c.item.name));
    },
  },
  {
    name: 'delete_page', title: 'Delete a page', needs: 'editor', destructive: true,
    description: 'Delete a page. Only after the owner says yes. It can be restored for 48 hours; links to it stay and point to nothing.',
    inputSchema: obj({ page: PAGE }, ['page']),
    run: async (s, a) => json(await s.deletePage(find(await s.view(), need(a, 'page')).id)),
  },
  {
    name: 'delete_folder', title: 'Delete a folder', needs: 'editor', destructive: true,
    description: 'Delete a folder with every page in it. Only after the owner says yes: tell them how many pages go. It can be restored for 48 hours.',
    inputSchema: obj({ folder: FOLDER }, ['folder']),
    run: async (s, a) => json(await s.deleteFolder(findFolder(await s.view(), need(a, 'folder')).id)),
  },
  {
    name: 'list_deleted', title: 'List recently deleted', needs: 'editor',
    description: 'Deletions from the last 48 hours that can still be restored.',
    inputSchema: obj({}),
    run: async (s) => { const d = await s.listDeleted(); return d.length ? json(d) : 'Nothing was deleted in the last 48 hours.'; },
  },
  {
    name: 'restore_deleted', title: 'Restore a deletion', needs: 'editor',
    description: 'Put back a deleted page, or a folder with its pages.',
    inputSchema: obj({ deletionId: str('Id from list_deleted.') }, ['deletionId']),
    run: async (s, a) => json(await s.restoreDeleted(need(a, 'deletionId'))),
  },
  {
    name: 'add_image', title: 'Add an image', needs: 'editor',
    description: 'Add a small image (up to 3 MB) from base64 data. Returns the text that shows it on a page.',
    inputSchema: obj({ name: str('A name for the file, e.g. "kimora harbour".'), mimeType: str('image/png, image/jpeg, image/webp or image/gif.'), data: str('The file as base64.') }, ['name', 'mimeType', 'data']),
    run: async (s, a) => {
      const data = Buffer.from(need(a, 'data').replace(/^data:[^,]*,/, ''), 'base64');
      if (data.length > 3_000_000) throw new UserError('At most 3 MB here. The owner can upload larger images in the web app.');
      const i = await s.addImage(need(a, 'name'), need(a, 'mimeType'), data);
      return `Added. Show it with ![caption](image:${i.name})`;
    },
  },
  {
    name: 'create_map', title: 'Create a map', needs: 'editor',
    description: 'Make a map from an image that is already in the world.',
    inputSchema: obj({ name: str('Name of the map.'), image: str('Image name from list_images.') }, ['name', 'image']),
    run: async (s, a) => {
      const i = (await s.view()).data.images.find((x) => x.name === need(a, 'image'));
      if (!i) throw new NotFound(`No image ${a.image}. list_images has the names.`);
      return json({ map: (await s.createMap(need(a, 'name'), i.id)).name });
    },
  },
  {
    name: 'set_pins', title: 'Change the pins on a map', needs: 'editor',
    description: 'Add, move or remove pins. Look at the map with get_image first.',
    inputSchema: obj({
      map: str('Map name.'),
      pins: { type: 'array', description: 'Pins to add, or to change when they have an id.', items: obj({ id: str('Id of a pin from get_maps.'), x: num('Percentage from the left.'), y: num('Percentage from the top.'), page: PAGE, label: str('Text, for a pin without a page.') }, ['x', 'y']) },
      remove: { type: 'array', description: 'Ids of pins to remove.', items: { type: 'string' } },
    }, ['map']),
    run: async (s, a) => {
      const v = await s.view(), m = v.data.maps.find((x) => nameKey(x.name) === nameKey(need(a, 'map')));
      if (!m) throw new NotFound(`No map ${a.map}. Maps: ${v.data.maps.map((x) => x.name).join(', ') || 'none'}.`);
      const pins = new Map(m.pins.map((p) => [p.id, p]));
      for (const id of (a.remove as string[] | undefined) ?? []) pins.delete(id);
      ((a.pins as Json[] | undefined) ?? []).forEach((p, n) => {
        if (p.id && !pins.has(String(p.id))) throw new NotFound(`No pin ${p.id} on this map.`);
        const old = p.id ? pins.get(String(p.id)) : undefined;
        const pin = { ...old, id: old?.id ?? '', x: p.x, y: p.y, ...(p.page ? { pageId: find(v, String(p.page)).id } : {}), ...(p.label !== undefined ? { label: String(p.label) } : {}) } as Pin;
        pins.set(old?.id ?? `new ${n}`, pin);
      });
      return json((await s.updateMap(m.id, { pins: [...pins.values()] }, m.version)).pins);
    },
  },
];
