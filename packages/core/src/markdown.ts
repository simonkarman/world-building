import { parse, stringify } from 'yaml';
import { UserError } from './errors.ts';
import type { Meta, Span } from './model.ts';

/* ---------- names ---------- */

/** Two names that give the same key are the same page. */
export const nameKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function checkName(raw: unknown, what = 'page'): string {
  const name = String(raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name) throw new UserError(`A ${what} needs a name.`);
  if (name.length > 120) throw new UserError(`Keep a ${what} name under 120 characters.`);
  if (/[[\]|\\"`\u0000-\u001f]/.test(name) || name.startsWith('^')) throw new UserError(`A ${what} name can't contain [ ] | \\ " or \`, or start with ^.`);
  return name;
}

/* ---------- front matter ---------- */

const FRONT = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** Splits a page file into its front matter and its text. */
export function splitPage(content: string): { meta: Meta; body: string } {
  const m = FRONT.exec(content);
  if (!m) return { meta: {}, body: content };
  let meta: unknown;
  try { meta = parse(m[1] ?? '', { maxAliasCount: 0 }) ?? {}; } catch (e) { throw new UserError(`The front matter is not valid YAML: ${(e as Error).message.split('\n')[0]}`); }
  if (typeof meta !== 'object' || Array.isArray(meta)) throw new UserError('The front matter must be a list of "key: value" lines.');
  return { meta: meta as Meta, body: content.slice(m[0].length).replace(/^\r?\n/, '') };
}

/** The page file for this front matter and text. */
export function joinPage(meta: Meta, body: string): string {
  return Object.keys(meta).length ? `---\n${stringify(meta, { lineWidth: 0 })}---\n\n${body}` : body;
}

/* ---------- years ---------- */

const YEAR_KEYS = ['year', 'start', 'end'] as const;

/** What is wrong with the years in this front matter, or undefined when they are fine. */
export function yearProblem(meta: Meta): string | undefined {
  const has = (k: string) => meta[k] !== undefined && meta[k] !== null && meta[k] !== '';
  for (const k of YEAR_KEYS) if (has(k) && !Number.isSafeInteger(meta[k])) return `${k} must be a whole number, such as 1204 or -300.`;
  if (has('year') && (has('start') || has('end'))) return 'Use year for a single year, or start and end for a range; not both.';
  if (has('end') && !has('start')) return 'end needs a start.';
  if (has('start') && has('end') && (meta.end as number) < (meta.start as number)) return 'end is before start.';
  return undefined;
}

export function spanOf(meta: Meta): Span | undefined {
  if (yearProblem(meta)) return undefined;
  if (typeof meta.year === 'number') return { start: meta.year, end: meta.year };
  if (typeof meta.start !== 'number') return undefined;
  return typeof meta.end === 'number' ? { start: meta.start, end: meta.end } : { start: meta.start };
}

export const spanText = (s: Span) => s.end === undefined ? `${s.start} –` : s.end === s.start ? `${s.start}` : `${s.start} – ${s.end}`;

/* ---------- links: [Page name] or [Page name|other text] ---------- */

/** A page link at the start of a text. Not a normal [text](link). */
export const LINK_START = /^\[([^[\]\n|\\^][^[\]\n|\\]*)(?:\\?\|([^[\]\n]+))?\](?!\()/;
const LINK = /(?<![!\\])\[([^[\]\n|\\^][^[\]\n|\\]*)(?:(\\?\|)([^[\]\n]+))?\](?!\()/g;
const IMAGE = /!\[[^\]\n]*\]\(image:([^)\s]+)\)/g;
const CODE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))|(`+)(?!`)[\s\S]*?[^`]\2(?!`)/gm;

/** The same text with code replaced by spaces, so positions stay the same. */
const withoutCode = (text: string) => text.replace(CODE, (c) => c.replace(/[^\n]/g, ' '));
/** "- [ ]" and "- [x]" are checkboxes, not links. */
const isCheckbox = (text: string, at: number, name: string) => /^[ xX]$/.test(name) && /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+$/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));

function eachLink(text: string, fn: (m: RegExpMatchArray) => void) {
  const masked = withoutCode(text);
  for (const m of masked.matchAll(LINK)) if (m[1].trim() && !isCheckbox(masked, m.index, m[1])) fn(m);
}

const strings = (v: unknown): string[] => typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];

/** Names a page links to, in its text and its front matter, each once. */
export function linksIn(meta: Meta, body: string): string[] {
  const out = new Map<string, string>();
  for (const text of [...strings(meta), body]) eachLink(text, (m) => { const k = nameKey(m[1]); if (!out.has(k)) out.set(k, m[1].trim().replace(/\s+/g, ' ')); });
  return [...out.values()];
}

export const imagesIn = (body: string): string[] => [...new Set([...withoutCode(body).matchAll(IMAGE)].map((m) => m[1]))];

function renameInText(text: string, from: string, to: string): string {
  let out = '', last = 0;
  eachLink(text, (m) => {
    if (nameKey(m[1]) !== nameKey(from)) return;
    out += text.slice(last, m.index) + `[${to}${m[3] ? m[2] + m[3] : ''}]`;
    last = m.index! + m[0].length;
  });
  return out + text.slice(last);
}

const mapStrings = (v: unknown, fn: (s: string) => string): unknown =>
  typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map((x) => mapStrings(x, fn))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, fn)])) : v;

/** Points every link to one page at its new name. */
export function renameLinks(content: string, from: string, to: string): string {
  const { meta, body } = splitPage(content);
  return joinPage(mapStrings(meta, (s) => renameInText(s, from, to)) as Meta, renameInText(body, from, to));
}
