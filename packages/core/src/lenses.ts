import type { Lens, Meta, Page } from './model.ts';

/**
 * A page is a story, with notes in it that look at the same subject through a lens:
 *
 *   The stone falls from the sky.
 *
 *   :::art
 *   Matte, like grey coal.
 *   :::
 *
 * A note runs from ":::<lens>" to ":::", each on a line of its own. Everything else is story.
 */
export interface Part { /** Not there for story. */ lens?: string; /** 1 for the first note of this lens on the page. */ number?: number; text: string }

export type LensState = 'written' | 'missing' | 'not needed';
export const STORY = 'story';
export const isLensId = (id: string) => /^[a-z][a-z0-9-]{0,30}$/.test(id) && id !== STORY;
/** "art-direction" is shown as "Art direction". */
export const lensName = (id: string) => (id[0].toUpperCase() + id.slice(1)).replace(/-/g, ' ');

/** What each line is: which lens it belongs to (undefined for story), and whether it opens or closes a note. */
export function lensLines(lines: string[]): { lens?: string; edge?: 'open' | 'close' }[] {
  let lens: string | undefined, fence: string | undefined;
  return lines.map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length) fence = undefined; return { lens }; }
    if (f) { fence = f; return { lens }; }
    const open = /^:::[ \t]*([a-z][a-z0-9-]*)[ \t]*\r?$/i.exec(line)?.[1].toLowerCase();
    if (open && isLensId(open)) { lens = open; return { lens, edge: 'open' }; }
    if (lens && /^:::[ \t]*\r?$/.test(line)) { const was = lens; lens = undefined; return { lens: was, edge: 'close' }; }
    return { lens };
  });
}

/** The parts of a text in reading order. Empty parts are left out. */
export function partsOf(body: string): Part[] {
  const lines = body.split('\n'), out: Part[] = [], count = new Map<string, number>();
  let lens: string | undefined, chunk: string[] = [];
  const end = () => {
    const text = chunk.join('\n').replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
    if (text.trim()) {
      if (lens) count.set(lens, (count.get(lens) ?? 0) + 1);
      out.push(lens ? { lens, number: count.get(lens), text } : { text });
    }
    chunk = [];
  };
  lensLines(lines).forEach((l, i) => {
    if (l.edge) { end(); lens = l.edge === 'open' ? l.lens : undefined; } else chunk.push(lines[i]);
  });
  end();
  return out;
}

/** The lenses used in a text, each once. */
export const lensesIn = (body: string): string[] => [...new Set(partsOf(body).flatMap((p) => p.lens ? [p.lens] : []))];
export const storyIn = (body: string): string => partsOf(body).flatMap((p) => p.lens ? [] : [p.text]).join('\n\n');

/** Lenses this page says it does not need: "without: [art]" in its front matter. */
export function withoutLenses(meta: Meta): string[] {
  const v = meta.without;
  return (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
}
export const lensState = (page: Pick<Page, 'meta' | 'lenses'>, id: string): LensState =>
  page.lenses?.includes(id) ? 'written' : withoutLenses(page.meta).includes(id) ? 'not needed' : 'missing';
/** Lenses on a page that the world doesn't know: not set up yet, or a typo. */
export const unknownLenses = (page: Pick<Page, 'lenses'>, lenses: Lens[] = []): string[] => (page.lenses ?? []).filter((id) => !lenses.some((l) => l.id === id));
