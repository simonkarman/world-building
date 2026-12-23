/** The data model. A world holds folders, pages, images and maps; nothing is shared between worlds. */

export type Role = 'viewer' | 'editor';

export interface World {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  /** Sent to every AI client that connects to this world. */
  instructions?: string;
  /** Ways to look at a page besides its story, in the order they are shown. */
  lenses?: Lens[];
  createdAt: string;
}

export const LENS_COLOURS = ['blue', 'green', 'amber', 'pink', 'violet'] as const;
export type LensColour = (typeof LENS_COLOURS)[number];
/** A lens such as mechanics or art. Its id is what stands after ::: on a page (see lenses.ts). */
export interface Lens {
  id: string;
  colour: LensColour;
  /** How an AI should treat it. */
  note?: string;
  /** Show per page in the sidebar whether it is written. */
  sidebar: boolean;
}

export interface Folder { id: string; name: string; parentId: string | null; icon?: string }

/** Front matter: free form, with a few keys that mean something (year, start, end). */
export type Meta = Record<string, unknown>;

/** When a page takes place: one year (start = end), or a range. Without an end it goes on. */
export interface Span { start: number; end?: number }

/** What is known about a page without reading its text. The text is a file in S3. */
export interface Page {
  id: string;
  name: string;
  folderId: string | null;
  /** The file that holds the current text: worlds/<world>/pages/<page id>/<file>.md */
  file: string;
  meta: Meta;
  span?: Span;
  /** Names this page links to, as written. They may point to pages that don't exist (yet). */
  links: string[];
  /** Names of the images it shows. */
  images: string[];
  /** Lenses its text has notes for. Not there on pages from before there were lenses. */
  lenses?: string[];
  /** Goes up by one on every change, so two writers can't overwrite each other. */
  version: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

/** One entry in a page's history. Its id is the name of the file with the text. */
export interface PageVersion {
  id: string;
  pageId: string;
  name: string;
  /** When the first edit in this entry was made; later edits within two minutes are merged into it. */
  startedAt: string;
  at: string;
  by: string;
  size: number;
  note?: string;
}

export interface Image { id: string; name: string; type: string; size: number; at: string; by: string }

export interface Pin { id: string; x: number; y: number; pageId?: string; label?: string }
export interface WorldMap { id: string; name: string; imageId: string; pins: Pin[]; version: number }

/** Everything about a world except the text of its pages. */
export interface WorldData {
  world: World; folders: Folder[]; pages: Page[]; images: Image[]; maps: WorldMap[];
  /** The order people gave a folder: ids of the pages and folders in it, by folder id (TOP for the top). */
  order: Record<string, string[]>;
}
export const TOP = 'top';

export interface McpKey {
  id: string;
  worldId: string;
  name: string;
  role: Role;
  /** The last characters, to recognise it by. */
  keyHint: string;
  createdAt: string;
  createdBy: string;
  lastSeen?: string;
}

export interface Person { email: string; status: 'invited' | 'active' | 'other'; admin: boolean; worlds: Record<string, Role> }

/** A deletion that can still be undone, as a whole. */
export interface Deletion {
  id: string;
  title: string;
  kind: 'page' | 'folder';
  pages: number;
  at: string;
  by: string;
  expiresAt: string;
}

export const RESTORE_HOURS = 48;
export const MAX_PAGE_BYTES = 200_000;
export const MAX_IMAGE_BYTES = 20_000_000;
/** Image types that can be uploaded. No SVG: it can carry scripts. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
