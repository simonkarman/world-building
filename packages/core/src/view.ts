import { lensState } from './lenses.ts';
import { nameKey } from './markdown.ts';
import { TOP, type Folder, type Page, type WorldData } from './model.ts';

export type Child = { kind: 'folder'; item: Folder } | { kind: 'page'; item: Page };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });

/** A world with everything that can be worked out from it: the tree, links both ways, loose ends. */
export class WorldView {
  private readonly pages = new Map<string, Page>();
  private readonly names = new Map<string, Page>();
  private readonly folders = new Map<string, Folder>();
  private readonly incoming = new Map<string, Page[]>();

  constructor(readonly data: WorldData) {
    for (const f of data.folders) this.folders.set(f.id, f);
    for (const p of data.pages) { this.pages.set(p.id, p); this.names.set(nameKey(p.name), p); }
    for (const p of data.pages) for (const l of p.links) {
      const to = this.names.get(nameKey(l));
      if (to && to.id !== p.id) this.incoming.set(to.id, [...(this.incoming.get(to.id) ?? []), p]);
    }
  }

  page(id: string) { return this.pages.get(id); }
  byName(name: string) { return this.names.get(nameKey(name)); }
  folder(id: string | null | undefined) { return id ? this.folders.get(id) : undefined; }

  /** What is in a folder, in the order people gave it. The rest follows: folders by name, then pages by name. */
  children(folderId: string | null): Child[] {
    const all: Child[] = [
      ...this.data.folders.filter((f) => f.parentId === folderId).sort(byName).map((item): Child => ({ kind: 'folder', item })),
      ...this.data.pages.filter((p) => p.folderId === folderId).sort(byName).map((item): Child => ({ kind: 'page', item })),
    ];
    const at = new Map(this.data.order[folderId ?? TOP]?.map((id, i) => [id, i]));
    return at.size ? all.sort((a, b) => (at.get(a.item.id) ?? at.size) - (at.get(b.item.id) ?? at.size)) : all;
  }
  foldersIn(parentId: string | null) { return this.children(parentId).flatMap((c) => c.kind === 'folder' ? [c.item] : []); }
  pagesIn(folderId: string | null) { return this.children(folderId).flatMap((c) => c.kind === 'page' ? [c.item] : []); }
  /** All pages in the order of the tree, from top to bottom. */
  inOrder(folderId: string | null = null): Page[] { return this.children(folderId).flatMap((c) => c.kind === 'page' ? [c.item] : this.inOrder(c.item.id)); }
  /** A folder and every folder under it. */
  under(folderId: string): Set<string> {
    const out = new Set([folderId]);
    const walk = (id: string) => { for (const f of this.data.folders) if (f.parentId === id && !out.has(f.id)) { out.add(f.id); walk(f.id); } };
    walk(folderId);
    return out;
  }
  /** Folder names from the top down. */
  path(folderId: string | null): string[] {
    const out: string[] = [], seen = new Set<string>();
    for (let f = this.folder(folderId); f && !seen.has(f.id); f = this.folder(f.parentId)) { seen.add(f.id); out.unshift(f.name); }
    return out;
  }
  folderByPath(path: string): Folder | undefined {
    let parent: string | null = null, cur: Folder | undefined;
    for (const part of path.split('/').map((s) => s.trim()).filter(Boolean)) {
      cur = this.data.folders.find((f) => f.parentId === parent && nameKey(f.name) === nameKey(part));
      if (!cur) return undefined;
      parent = cur.id;
    }
    return cur;
  }

  /** Pages this page links to. */
  linksTo(p: Page): Page[] { return p.links.map((l) => this.byName(l)).filter((x): x is Page => !!x && x.id !== p.id).sort(byName); }
  /** Pages that link to this page. */
  linkedFrom(p: Page): Page[] { return [...(this.incoming.get(p.id) ?? [])].sort(byName); }
  /** Names this page links to that have no page. */
  missing(p: Page): string[] { return p.links.filter((l) => !this.byName(l)); }

  /** Pages within so many links of a page, nearest first. Links count in both directions. */
  around(start: Page, depth: number): { page: Page; distance: number }[] {
    const seen = new Map([[start.id, 0]]);
    const out = [{ page: start, distance: 0 }];
    for (let i = 0; i < out.length; i++) {
      const { page, distance } = out[i];
      if (distance >= depth) continue;
      for (const n of [...this.linksTo(page), ...this.linkedFrom(page)]) {
        if (seen.has(n.id)) continue;
        seen.set(n.id, distance + 1);
        out.push({ page: n, distance: distance + 1 });
      }
    }
    return out;
  }

  /** Pages with years, earliest first; the longest first when they start together. */
  dated(): Page[] {
    const end = (p: Page) => p.span!.end ?? Infinity;
    return this.data.pages.filter((p) => p.span).sort((a, b) => a.span!.start - b.span!.start || end(b) - end(a) || byName(a, b));
  }

  looseEnds() {
    const missing = new Map<string, { name: string; from: string[] }>();
    for (const p of this.data.pages) for (const l of this.missing(p)) {
      const e = missing.get(nameKey(l)) ?? { name: l, from: [] };
      e.from.push(p.name);
      missing.set(nameKey(l), e);
    }
    const lenses = this.data.world.lenses ?? [];
    return {
      missingPages: [...missing.values()].sort((a, b) => b.from.length - a.from.length || byName(a, b)),
      unlinkedPages: this.data.pages.filter((p) => !this.linksTo(p).length && !this.linkedFrom(p).length).sort(byName).map((p) => p.name),
      ...(lenses.length ? { missingLenses: Object.fromEntries(lenses.map((l) => [l.id, this.inOrder().filter((p) => lensState(p, l.id) === 'missing').map((p) => p.name)])) } : {}),
    };
  }
}
