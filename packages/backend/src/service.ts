import {
  Forbidden, IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_PAGE_BYTES, NotFound, RESTORE_HOURS, TOP, UserError, VersionConflict, WorldView, checkName, imagesIn, joinPage, lensesIn,
  linksIn, nameKey, renameLinks, spanOf, splitPage, yearProblem,
  type Deletion, type Folder, type Image, type Meta, type Page, type PageVersion, type Pin, type Role, type World, type WorldData, type WorldMap,
} from '@world-building/core';
import { newFileId, newId } from './keys.ts';
import { imageKey, pageKey, type Files } from './store/files.ts';
import { ConditionFailed, type Op, type Row, type Store } from './store/store.ts';

/** Edits by the same person within this time become one entry in the history, and one file. */
export const MERGE_MS = 2 * 60_000;

export interface Edit { old_text: string; new_text: string }
export interface NewPage { name: string; content?: string; folderId?: string | null }

/** Everything that can be done inside one world, by the web app and by MCP. Viewers can only read. */
export class WorldService {
  private readonly pk: string;
  constructor(
    private readonly store: Store, private readonly files: Files, readonly worldId: string,
    /** Who makes the changes: an email address, or the name of an MCP key. */
    private readonly author: string, readonly role: Role, private readonly now: () => Date = () => new Date(),
  ) { this.pk = `WORLD#${worldId}`; }

  private mustEdit() { if (this.role !== 'editor') throw new Forbidden('You can read this world, but not change it.'); }
  private row(sk: string, data: unknown, more: Partial<Row> = {}): Row { return { pk: this.pk, sk, data, ...more }; }

  /* ---------- reading ---------- */

  async load(): Promise<WorldData> {
    const list = async <T>(prefix: string) => (await this.store.query(this.pk, prefix)).map((r) => r.data as T);
    const [world, folders, pages, images, maps, order] = await Promise.all([
      this.world(), list<Folder>('FOLDER#'), list<Page>('PAGE#'), list<Image>('IMAGE#'), list<WorldMap>('MAP#'), this.store.query(this.pk, 'ORDER#'),
    ]);
    return { world, folders, pages, images, maps, order: Object.fromEntries(order.map((r) => [r.sk.slice('ORDER#'.length), r.data as string[]])) };
  }
  async view() { return new WorldView(await this.load()); }

  async world(): Promise<World> {
    const r = await this.store.get('WORLDS', this.pk);
    if (!r) throw new NotFound('That world does not exist.');
    return r.data as World;
  }

  async page(id: string): Promise<Page> {
    const r = await this.store.get(this.pk, `PAGE#${id}`);
    if (!r) throw new NotFound('That page does not exist any more.');
    return r.data as Page;
  }

  /** The whole page file: front matter and text. */
  async content(page: Pick<Page, 'id' | 'file'>): Promise<string> { return (await this.files.get(pageKey(this.worldId, page.id, page.file))).toString('utf8'); }

  /* ---------- pages ---------- */

  /** What the text of a page says about it. Refuses text that can't be saved. */
  private facts(content: string): Pick<Page, 'meta' | 'links' | 'images' | 'lenses' | 'span'> {
    if (Buffer.byteLength(content) > MAX_PAGE_BYTES) throw new UserError(`A page can be ${MAX_PAGE_BYTES / 1000} KB at most. Split it up.`);
    const { meta, body } = splitPage(content);
    if (JSON.stringify(meta).length > 20_000) throw new UserError('The front matter is too long.');
    const problem = yearProblem(meta);
    if (problem) throw new UserError(problem);
    return { meta, span: spanOf(meta), links: linksIn(meta, body), images: imagesIn(body), lenses: lensesIn(body) };
  }

  private async checkFolder(id: string | null | undefined) {
    if (id && !(await this.store.get(this.pk, `FOLDER#${id}`))) throw new NotFound('That folder does not exist any more.');
    return id ?? null;
  }

  async createPage(p: NewPage): Promise<Page> {
    this.mustEdit();
    const name = checkName(p.name), content = p.content ?? '', facts = this.facts(content);
    const folderId = await this.checkFolder(p.folderId);
    const now = this.now(), at = now.toISOString(), id = newId('p'), file = newFileId(now);
    const page: Page = { id, name, folderId, file, ...facts, version: 1, createdAt: at, updatedAt: at, updatedBy: this.author };
    const entry: PageVersion = { id: file, pageId: id, name, startedAt: at, at, by: this.author, size: Buffer.byteLength(content) };
    const key = pageKey(this.worldId, id, file);
    await this.files.put(key, content, 'text/markdown; charset=utf-8');
    try {
      await this.store.write([
        { put: this.row(`NAME#${nameKey(name)}`, { pageId: id }), ifNew: true },
        { put: this.row(`PAGE#${id}`, page, { version: 1 }), ifNew: true },
        { put: this.row(`VERSION#${id}#${file}`, entry) },
      ]);
    } catch (e) {
      await this.files.remove(key);
      if (e instanceof ConditionFailed) throw new UserError(`There is already a page called ${name}. Every page needs its own name.`);
      throw e;
    }
    return page;
  }

  async savePage(id: string, content: string, expectedVersion: number | undefined, note?: string): Promise<Page> {
    this.mustEdit();
    const cur = await this.page(id);
    if (expectedVersion !== undefined && cur.version !== expectedVersion) throw new VersionConflict(cur.name, cur.version);
    const facts = this.facts(content);
    if (!note && content === await this.content(cur)) return cur;
    const now = this.now(), at = now.toISOString(), file = newFileId(now);
    const last = (await this.store.get(this.pk, `VERSION#${id}#${cur.file}`))?.data as PageVersion | undefined;
    const merge = !!last && !note && !last.note && last.by === this.author && now.getTime() - Date.parse(last.startedAt) < MERGE_MS;
    if (merge) {
      const back = await this.undone(cur, last, content, facts);
      if (back) return back;
    }
    const page: Page = { ...cur, span: undefined, ...facts, file, version: cur.version + 1, updatedAt: at, updatedBy: this.author };
    const entry: PageVersion = { id: file, pageId: id, name: cur.name, startedAt: merge ? last.startedAt : at, at, by: this.author, size: Buffer.byteLength(content), note };
    const key = pageKey(this.worldId, id, file);
    await this.files.put(key, content, 'text/markdown; charset=utf-8');
    try {
      await this.store.write([
        { put: this.row(`PAGE#${id}`, page, { version: page.version }), ifVersion: cur.version },
        { put: this.row(`VERSION#${id}#${file}`, entry) },
        ...(merge ? [{ delete: { pk: this.pk, sk: `VERSION#${id}#${last.id}` } }] : []),
      ]);
    } catch (e) {
      await this.files.remove(key);
      if (e instanceof ConditionFailed) throw new VersionConflict(cur.name);
      throw e;
    }
    if (merge) await this.dropMerged(pageKey(this.worldId, id, last.id), last.at);
    return page;
  }

  /** When a save brings back the text from before the last one, it takes that one out of the history instead. */
  private async undone(cur: Page, last: PageVersion, content: string, facts: ReturnType<WorldService['facts']>): Promise<Page | undefined> {
    const all = await this.history(cur.id), before = all[all.findIndex((v) => v.id === last.id) + 1];
    if (!before || before.size !== Buffer.byteLength(content) || content !== await this.content({ id: cur.id, file: before.id })) return undefined;
    const page: Page = { ...cur, span: undefined, ...facts, file: before.id, version: cur.version + 1, updatedAt: before.at, updatedBy: before.by };
    try {
      await this.store.write([{ put: this.row(`PAGE#${cur.id}`, page, { version: page.version }), ifVersion: cur.version }, { delete: { pk: this.pk, sk: `VERSION#${cur.id}#${last.id}` } }]);
    } catch (e) {
      if (e instanceof ConditionFailed) throw new VersionConflict(cur.name);
      throw e;
    }
    await this.dropMerged(pageKey(this.worldId, cur.id, last.id), last.at);
    return page;
  }

  /**
   * Removes the file of an entry that was merged into a newer one, unless a backup may point to it.
   * A backup notes its start before it reads any record, and this looks at that note after the
   * record has changed. So a backup that still saw the old record is always noticed here.
   */
  private async dropMerged(key: string, writtenAt: string) {
    const started = ((await this.store.get('BACKUPS', 'LAST'))?.data as { at: string } | undefined)?.at;
    if (started && Date.parse(started) >= Date.parse(writtenAt) - 60_000) return;
    await this.files.remove(key);
  }

  /** Replaces passages. Each old text must be on the page exactly once. */
  async editPage(id: string, edits: Edit[], expectedVersion: number | undefined): Promise<Page> {
    this.mustEdit();
    const cur = await this.page(id);
    let text = await this.content(cur);
    for (const e of edits) {
      if (typeof e?.old_text !== 'string' || typeof e.new_text !== 'string' || !e.old_text) throw new UserError('Every edit needs old_text and new_text.');
      const n = text.split(e.old_text).length - 1;
      if (n !== 1) throw new UserError(`${n ? `This text is on the page ${n} times` : 'This text is not on the page'}, so nothing was changed: "${e.old_text.slice(0, 80)}"`);
      text = text.replace(e.old_text, () => e.new_text);
    }
    return this.savePage(id, text, expectedVersion ?? cur.version);
  }

  /** Sets front matter keys; null removes one. */
  async setMeta(id: string, changes: Meta, expectedVersion: number | undefined): Promise<Page> {
    this.mustEdit();
    const cur = await this.page(id);
    const { meta, body } = splitPage(await this.content(cur));
    for (const [k, v] of Object.entries(changes)) if (v === null) delete meta[k]; else meta[k] = v;
    return this.savePage(id, joinPage(meta, body), expectedVersion ?? cur.version);
  }

  async movePage(id: string, folderId: string | null): Promise<Page> {
    this.mustEdit();
    const cur = await this.page(id), to = await this.checkFolder(folderId);
    return this.change(cur, { ...cur, folderId: to });
  }

  private async change(cur: Page, next: Page, more: Op[] = []): Promise<Page> {
    const page: Page = { ...next, version: cur.version + 1, updatedAt: this.now().toISOString(), updatedBy: this.author };
    try {
      await this.store.write([...more, { put: this.row(`PAGE#${cur.id}`, page, { version: page.version }), ifVersion: cur.version }]);
    } catch (e) {
      if (e instanceof ConditionFailed && e.index < more.length) throw new UserError(`There is already a page called ${next.name}. Every page needs its own name.`);
      if (e instanceof ConditionFailed) throw new VersionConflict(cur.name);
      throw e;
    }
    return page;
  }

  /** Renames a page and points every link at the new name. */
  async renamePage(id: string, rawName: string): Promise<{ page: Page; updated: string[] }> {
    this.mustEdit();
    const name = checkName(rawName), view = await this.view();
    const cur = view.page(id);
    if (!cur) throw new NotFound('That page does not exist any more.');
    if (name === cur.name) return { page: cur, updated: [] };
    const from = nameKey(cur.name), to = nameKey(name);
    let page = await this.change(cur, { ...cur, name }, from === to ? [] : [
      { put: this.row(`NAME#${to}`, { pageId: id }), ifNew: true },
      { delete: { pk: this.pk, sk: `NAME#${from}` } },
    ]);
    const updated: string[] = [];
    for (const p of view.data.pages.filter((x) => x.links.some((l) => nameKey(l) === from))) {
      // Someone may be editing a page that links here; read it again and retry.
      for (let attempt = 0; ; attempt++) {
        try {
          const fresh = await this.page(p.id);
          const saved = await this.savePage(p.id, renameLinks(await this.content(fresh), cur.name, name), fresh.version);
          if (p.id === id) page = saved; else updated.push(p.name);
          break;
        } catch (e) {
          if (e instanceof NotFound) break;
          if (!(e instanceof VersionConflict) || attempt >= 4) throw e;
        }
      }
    }
    return { page, updated };
  }

  /* ---------- history ---------- */

  async history(pageId: string): Promise<PageVersion[]> {
    return (await this.store.query(this.pk, `VERSION#${pageId}#`)).map((r) => r.data as PageVersion).sort((a, b) => b.at.localeCompare(a.at));
  }
  async versionContent(pageId: string, versionId: string): Promise<string> {
    if (!(await this.store.get(this.pk, `VERSION#${pageId}#${versionId}`))) throw new NotFound('That version does not exist.');
    return this.content({ id: pageId, file: versionId });
  }
  /** Brings back an older text as a new version, so this can be undone too. */
  async restoreVersion(pageId: string, versionId: string): Promise<Page> {
    this.mustEdit();
    const old = (await this.store.get(this.pk, `VERSION#${pageId}#${versionId}`))?.data as PageVersion | undefined;
    if (!old) throw new NotFound('That version does not exist.');
    return this.savePage(pageId, await this.versionContent(pageId, versionId), undefined, `Restored from ${old.at.slice(0, 16).replace('T', ' ')} UTC`);
  }

  /* ---------- folders ---------- */

  private async clearName(view: WorldView, name: string, parentId: string | null, self?: string) {
    if (view.foldersIn(parentId).some((f) => f.id !== self && nameKey(f.name) === nameKey(name))) throw new UserError(`There is already a folder called ${name} here.`);
  }
  async createFolder(rawName: string, parentId: string | null, icon?: string): Promise<Folder> {
    this.mustEdit();
    const name = checkFolderName(rawName), view = await this.view();
    if (parentId && !view.folder(parentId)) throw new NotFound('That folder does not exist any more.');
    await this.clearName(view, name, parentId);
    const f: Folder = { id: newId('f'), name, parentId: parentId ?? null, icon: checkIcon(icon) };
    await this.store.write([{ put: this.row(`FOLDER#${f.id}`, f), ifNew: true }]);
    return f;
  }
  /** The folder at a path such as "Places/Cities"; missing folders are made. */
  async ensureFolder(path: string | undefined | null): Promise<string | null> {
    let parent: string | null = null;
    for (const part of (path ?? '').split('/').map((s) => s.trim()).filter(Boolean)) {
      const view: WorldView = await this.view();
      parent = (view.foldersIn(parent).find((f) => nameKey(f.name) === nameKey(part)) ?? await this.createFolder(part, parent)).id;
    }
    return parent;
  }
  async updateFolder(id: string, patch: { name?: string; parentId?: string | null; icon?: string | null }): Promise<Folder> {
    this.mustEdit();
    const view = await this.view(), cur = view.folder(id);
    if (!cur) throw new NotFound('That folder does not exist any more.');
    const next: Folder = {
      ...cur,
      ...(patch.name !== undefined ? { name: checkFolderName(patch.name) } : {}),
      ...(patch.parentId !== undefined ? { parentId: patch.parentId } : {}),
      ...(patch.icon !== undefined ? { icon: checkIcon(patch.icon) } : {}),
    };
    if (next.parentId && !view.folder(next.parentId)) throw new NotFound('That folder does not exist any more.');
    if (next.parentId && view.under(id).has(next.parentId)) throw new UserError('A folder can\'t move inside itself.');
    await this.clearName(view, next.name, next.parentId, id);
    await this.store.write([{ put: this.row(`FOLDER#${id}`, next) }]);
    return next;
  }

  /** Sets the order of what is in a folder, for everyone. An empty list goes back to sorting by name. */
  async setOrder(folderId: string | null, ids: unknown): Promise<string[]> {
    this.mustEdit();
    if (!Array.isArray(ids) || ids.length > 5000) throw new UserError('The order must be a list of ids.');
    const view = await this.view();
    if (folderId && !view.folder(folderId)) throw new NotFound('That folder does not exist any more.');
    const inside = new Set(view.children(folderId).map((c) => c.item.id)), order = [...new Set(ids.map(String))].filter((id) => inside.has(id));
    const sk = `ORDER#${folderId ?? TOP}`;
    await this.store.write([order.length ? { put: this.row(sk, order) } : { delete: { pk: this.pk, sk } }]);
    return order;
  }

  /* ---------- deleting ---------- */

  async deletePage(id: string): Promise<Deletion> {
    this.mustEdit();
    const p = await this.page(id);
    return this.remove({ title: p.name, kind: 'page' }, [p], []);
  }
  /** Deletes a folder with everything in it. */
  async deleteFolder(id: string): Promise<Deletion> {
    this.mustEdit();
    const view = await this.view(), f = view.folder(id);
    if (!f) throw new NotFound('That folder does not exist any more.');
    const ids = view.under(id);
    return this.remove({ title: f.name, kind: 'folder' }, view.data.pages.filter((p) => p.folderId && ids.has(p.folderId)), view.data.folders.filter((x) => ids.has(x.id)));
  }
  private async remove(what: Pick<Deletion, 'title' | 'kind'>, pages: Page[], folders: Folder[]): Promise<Deletion> {
    const now = this.now(), expires = new Date(now.getTime() + RESTORE_HOURS * 3600_000), expiresAt = Math.floor(expires.getTime() / 1000);
    const d: Deletion = { id: newId('d'), ...what, pages: pages.length, at: now.toISOString(), by: this.author, expiresAt: expires.toISOString() };
    // Copies first, then the entry that lists them, then the records themselves: nothing is lost if a step fails.
    await this.store.bulk([
      ...pages.map((p) => ({ put: this.row(`DELETED#${d.id}#PAGE#${p.id}`, p, { expiresAt }) })),
      ...folders.map((f) => ({ put: this.row(`DELETED#${d.id}#FOLDER#${f.id}`, f, { expiresAt }) })),
    ]);
    await this.store.bulk([{ put: this.row(`DELETED#${d.id}`, d, { expiresAt }) }]);
    await this.store.bulk([
      ...pages.flatMap((p) => [{ delete: { pk: this.pk, sk: `PAGE#${p.id}` } }, { delete: { pk: this.pk, sk: `NAME#${nameKey(p.name)}` } }]),
      ...folders.map((f) => ({ delete: { pk: this.pk, sk: `FOLDER#${f.id}` } })),
    ]);
    return d;
  }
  async listDeleted(): Promise<Deletion[]> {
    return (await this.store.query(this.pk, 'DELETED#')).filter((r) => r.sk.split('#').length === 2).map((r) => r.data as Deletion).sort((a, b) => b.at.localeCompare(a.at));
  }
  async restoreDeleted(id: string): Promise<{ restored: string[] }> {
    this.mustEdit();
    const rows = (await this.store.query(this.pk, `DELETED#${id}`)).filter((r) => r.sk === `DELETED#${id}` || r.sk.startsWith(`DELETED#${id}#`));
    if (!rows.some((r) => r.sk === `DELETED#${id}`)) throw new NotFound(`That deletion can't be undone: it is unknown, or older than ${RESTORE_HOURS} hours.`);
    const of = <T>(kind: string) => rows.filter((r) => r.sk.startsWith(`DELETED#${id}#${kind}#`)).map((r) => r.data as T);
    const view = await this.view(), folders = of<Folder>('FOLDER'), pages = of<Page>('PAGE');
    const taken = pages.filter((p) => view.byName(p.name));
    if (taken.length) throw new UserError(`These names are in use again: ${taken.map((p) => p.name).join(', ')}. Rename those pages first.`);
    const there = new Set([...folders, ...view.data.folders].map((f) => f.id));
    const parent = (f: string | null) => (f && there.has(f) ? f : null); // a folder that is gone: back at the top
    await this.store.bulk(folders.map((f) => ({ put: this.row(`FOLDER#${f.id}`, { ...f, parentId: parent(f.parentId) }) })));
    for (const p of pages) {
      const page = { ...p, folderId: parent(p.folderId), version: p.version + 1 };
      await this.store.write([
        { put: this.row(`NAME#${nameKey(p.name)}`, { pageId: p.id }), ifNew: true },
        { put: this.row(`PAGE#${p.id}`, page, { version: page.version }), ifNew: true },
      ]);
    }
    await this.store.bulk(rows.map((r) => ({ delete: { pk: r.pk, sk: r.sk } })));
    return { restored: pages.map((p) => p.name) };
  }

  /* ---------- images ---------- */

  private async imageName(raw: string, type: string): Promise<{ name: string; ext: string }> {
    const ext = Object.hasOwn(IMAGE_TYPES, type) ? IMAGE_TYPES[type] : undefined;
    if (!ext) throw new UserError('Use a PNG, JPEG, WebP or GIF image.');
    const base = raw.replace(/\.[a-z0-9]+$/i, '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'image';
    const taken = new Set((await this.store.query(this.pk, 'IMAGE#')).map((r) => (r.data as Image).name));
    let name = `${base}.${ext}`;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}.${ext}`;
    return { name, ext };
  }
  private async putImage(id: string, name: string, type: string, size: number): Promise<Image> {
    const img: Image = { id, name, type, size, at: this.now().toISOString(), by: this.author };
    await this.store.write([{ put: this.row(`IMAGE#${id}`, img), ifNew: true }]);
    return img;
  }
  /** Step one of an upload from the browser: a link to send the file to. */
  async startImage(type: string, size: number): Promise<{ id: string; uploadUrl: string }> {
    this.mustEdit();
    const { ext } = await this.imageName('image', type);
    if (!Number.isInteger(size) || size <= 0 || size > MAX_IMAGE_BYTES) throw new UserError(`An image can be ${MAX_IMAGE_BYTES / 1e6} MB at most.`);
    const id = newId('i');
    return { id, uploadUrl: await this.files.uploadUrl(imageKey(this.worldId, id, ext), type, size) };
  }
  /** Step two, once the file is there. */
  async finishImage(id: string, rawName: string, type: string): Promise<Image> {
    this.mustEdit();
    if (!/^i-[0-9a-f]+$/.test(id)) throw new UserError('Not an image id.');
    const { name, ext } = await this.imageName(rawName, type);
    const f = await this.files.head(imageKey(this.worldId, id, ext));
    if (!f) throw new UserError('The upload did not finish. Try again.');
    return this.putImage(id, name, type, f.size);
  }
  async addImage(rawName: string, type: string, data: Buffer): Promise<Image> {
    this.mustEdit();
    const { name, ext } = await this.imageName(rawName, type);
    if (sniff(data) !== type) throw new UserError(`This data is not a ${type} image.`);
    const id = newId('i');
    await this.files.put(imageKey(this.worldId, id, ext), data, type);
    return this.putImage(id, name, type, data.length);
  }
  async imageUrls(): Promise<Record<string, string>> {
    const images = (await this.store.query(this.pk, 'IMAGE#')).map((r) => r.data as Image);
    return Object.fromEntries(await Promise.all(images.map(async (i) => [i.id, await this.files.url(imageKey(this.worldId, i.id, IMAGE_TYPES[i.type]))])));
  }
  imageData(i: Image): Promise<Buffer> { return this.files.get(imageKey(this.worldId, i.id, IMAGE_TYPES[i.type])); }

  /* ---------- maps ---------- */

  async createMap(rawName: string, imageId: string): Promise<WorldMap> {
    this.mustEdit();
    if (!(await this.store.get(this.pk, `IMAGE#${imageId}`))) throw new NotFound('That image does not exist.');
    const m: WorldMap = { id: newId('m'), name: checkName(rawName, 'map'), imageId, pins: [], version: 1 };
    await this.store.write([{ put: this.row(`MAP#${m.id}`, m, { version: 1 }), ifNew: true }]);
    return m;
  }
  async updateMap(id: string, patch: { name?: string; pins?: Pin[] }, expectedVersion?: number): Promise<WorldMap> {
    this.mustEdit();
    const cur = (await this.store.get(this.pk, `MAP#${id}`))?.data as WorldMap | undefined;
    if (!cur) throw new NotFound('That map does not exist any more.');
    if (expectedVersion !== undefined && expectedVersion !== cur.version) throw new VersionConflict(cur.name, cur.version);
    const next: WorldMap = {
      ...cur, version: cur.version + 1,
      ...(patch.name !== undefined ? { name: checkName(patch.name, 'map') } : {}),
      ...(patch.pins !== undefined ? { pins: checkPins(patch.pins) } : {}),
    };
    try { await this.store.write([{ put: this.row(`MAP#${id}`, next, { version: next.version }), ifVersion: cur.version }]); }
    catch (e) { if (e instanceof ConditionFailed) throw new VersionConflict(cur.name); throw e; }
    return next;
  }
  async deleteMap(id: string) { this.mustEdit(); await this.store.write([{ delete: { pk: this.pk, sk: `MAP#${id}` } }]); }
}

const checkFolderName = (raw: string) => {
  const name = checkName(raw, 'folder');
  if (name.includes('/')) throw new UserError('A folder name can\'t contain /.');
  return name;
};
export const checkIcon = (raw: unknown): string | undefined => {
  const icon = typeof raw === 'string' ? raw.trim() : '';
  if (!icon) return undefined;
  if (icon.length > 16 || [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(icon)].length !== 1) throw new UserError('Use one emoji as the icon.');
  return icon;
};
function checkPins(raw: unknown): Pin[] {
  if (!Array.isArray(raw) || raw.length > 1000) throw new UserError('Pins must be a list of at most 1000.');
  return raw.map((p: Partial<Pin>) => {
    const ok = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 100;
    if (!ok(p.x) || !ok(p.y)) throw new UserError('A pin needs x and y: percentages from the left and the top, 0 to 100.');
    if (!p.pageId && !p.label) throw new UserError('A pin needs a page or a label.');
    return { id: p.id || newId('n'), x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, pageId: p.pageId || undefined, label: p.label ? String(p.label).slice(0, 120) : undefined };
  });
}
/** The real type of an image, from its first bytes. */
function sniff(b: Buffer): string | undefined {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}
