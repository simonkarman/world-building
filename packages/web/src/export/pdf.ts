import { lensName, partsOf, spanText, splitPage, type LensColour, type Page } from '@world-building/core';
import bold from '@expo-google-fonts/literata/600SemiBold/Literata_600SemiBold.ttf?url';
import boldItalic from '@expo-google-fonts/literata/600SemiBold_Italic/Literata_600SemiBold_Italic.ttf?url';
import regular from '@expo-google-fonts/literata/400Regular/Literata_400Regular.ttf?url';
import italic from '@expo-google-fonts/literata/400Regular_Italic/Literata_400Regular_Italic.ttf?url';
import type { Token, Tokens } from 'marked';
import pdfMake from 'pdfmake/build/pdfmake';
import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces';
import { toTokens, type PageLink } from '../render.ts';
import type { Exported } from './collect.ts';

const INK = '#1a1f22', MUTE = '#667178', LINE = '#d5dbde', ACCENT = '#23566e';
const WIDTH = 595.28 - 2 * 72;
/** The PDF's font has no emoji; without this they would show as empty boxes. */
const plain = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D\u20E3]/gu, '').replace(/ {2,}/g, ' ');

const LENS: Record<LensColour | 'grey', [ground: string, ink: string]> = { blue: ['#e3effc', '#1d5796'], green: ['#e2f3e4', '#23693a'], amber: ['#fbeecb', '#7d5200'], pink: ['#fbe5ee', '#9c2a5c'], violet: ['#ece7fb', '#5a3fa8'], grey: ['#eceeef', '#4d585e'] };

type Run = ContentText & { text: string };

/** A book of the whole world: title page, contents, and all pages in the order of the tree. */
export async function makePdf({ view, texts, images }: Exported): Promise<Blob> {
  const { world } = view.data;
  const pictures: Record<string, string> = {}, sizes = new Map<string, { w: number; h: number }>();
  for (const [name, blob] of images) { const p = await picture(blob); if (p) { pictures[name] = p.data; sizes.set(name, p); } }

  /* ---------- Markdown to PDF ---------- */
  const link = (p: Page) => ({ linkToDestination: p.id, color: ACCENT });
  const runs = (tokens: Token[] | undefined, style: Partial<ContentText> = {}): Run[] => (tokens ?? []).flatMap((t): Run[] => {
    switch (t.type) {
      case 'strong': return runs(t.tokens, { ...style, bold: true });
      case 'em': return runs(t.tokens, { ...style, italics: true });
      case 'del': return runs(t.tokens, { ...style, decoration: 'lineThrough' });
      case 'codespan': return [{ ...style, text: plain((t as Tokens.Codespan).text), background: '#eef1f2' }];
      case 'br': return [{ text: '\n' }];
      case 'link': return runs(t.tokens, { ...style, link: (t as Tokens.Link).href, color: ACCENT, decoration: 'underline' });
      case 'pagelink': { const l = t as PageLink, p = view.byName(l.name); return [{ ...style, text: plain(l.text), ...(p ? link(p) : { color: MUTE }) }]; }
      case 'image': case 'html': case 'checkbox': return [];
      default: return 'tokens' in t && t.tokens ? runs(t.tokens, style) : [{ ...style, text: plain('text' in t ? String(t.text) : t.raw) }];
    }
  });
  const image = (t: Tokens.Image): Content[] => {
    const name = t.href.startsWith('image:') ? t.href.slice(6) : '', size = sizes.get(name);
    if (!size) return t.text ? [{ text: `[${plain(t.text)}]`, color: MUTE, italics: true, margin: [0, 0, 0, 8] }] : [];
    const w = Math.min(WIDTH, size.w * 0.75, (420 * size.w) / size.h);
    return [{ image: name, width: w, alignment: 'center', margin: [0, 6, 0, t.text ? 3 : 10] }, ...(t.text ? [{ text: plain(t.text), fontSize: 9, color: MUTE, alignment: 'center' as const, margin: [0, 0, 0, 10] as [number, number, number, number] }] : [])];
  };
  /** Text and images of a paragraph, in order: an image gets its own line. */
  const flow = (tokens: Token[] | undefined, margin: [number, number, number, number]): Content[] => {
    const out: Content[] = [];
    let line: Token[] = [];
    const end = () => { const text = runs(line); if (text.some((r) => r.text.trim())) out.push({ text, margin }); line = []; };
    for (const t of tokens ?? []) if (t.type === 'image') { end(); out.push(...image(t as Tokens.Image)); } else line.push(t);
    end();
    return out;
  };
  const blocks = (tokens: Token[]): Content[] => tokens.flatMap((t): Content[] => {
    switch (t.type) {
      case 'heading': { const h = t as Tokens.Heading; return [{ text: runs(h.tokens), bold: true, fontSize: [14, 12.5, 11.5][h.depth - 1] ?? 10.5, margin: [0, 8, 0, 4], headlineLevel: 9 }]; }
      case 'paragraph': return flow(t.tokens, [0, 0, 0, 8]);
      case 'text': return flow(t.tokens ?? [t], [0, 0, 0, 3]);
      case 'blockquote': return [{ table: { widths: ['*'], body: [[{ stack: blocks(t.tokens ?? []), italics: true, color: '#3f4a50' }]] }, margin: [0, 2, 0, 8],
        layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 2 : 0), vLineColor: () => ACCENT, paddingLeft: () => 10, paddingTop: () => 2, paddingBottom: () => 0 } }];
      case 'list': {
        const l = t as Tokens.List;
        const items = l.items.map((i): Content => ({ stack: [...(i.task ? [{ text: i.checked ? 'Done:' : 'To do:', color: MUTE, fontSize: 9 }] : []), ...blocks(i.tokens)] }));
        return [l.ordered ? { ol: items, start: Number(l.start) || 1, margin: [0, 0, 0, 8] } : { ul: items, margin: [0, 0, 0, 8] }];
      }
      case 'code': return [{ table: { widths: ['*'], body: [[{ text: plain((t as Tokens.Code).text), fontSize: 9, preserveLeadingSpaces: true, fillColor: '#f3f5f6' }]] }, layout: 'noBorders', margin: [0, 2, 0, 8] }];
      case 'hr': return [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: WIDTH, y2: 0, lineWidth: 0.7, lineColor: LINE }], margin: [0, 6, 0, 12] }];
      case 'table': {
        const b = t as Tokens.Table, cell = (c: Tokens.TableCell, i: number, head = false): Content => ({ text: runs(c.tokens), bold: head, alignment: b.align[i] ?? 'left' });
        return [{ table: { headerRows: 1, widths: b.header.map(() => '*'), body: [b.header.map((c, i) => cell(c, i, true)), ...b.rows.map((r) => r.map((c, i) => cell(c, i)))] }, margin: [0, 2, 0, 10],
          layout: { hLineWidth: (i: number) => (i === 0 ? 0 : 0.6), vLineWidth: () => 0, hLineColor: () => LINE, paddingLeft: (i: number) => (i ? 6 : 0), paddingTop: () => 4, paddingBottom: () => 4 } }];
      }
      default: return []; // blank lines and HTML
    }
  });

  /* ---------- pages ---------- */
  const value = (v: unknown): Run[] => {
    const s = Array.isArray(v) ? v.map((x) => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
    return toTokens(s).flatMap((t) => runs('tokens' in t ? t.tokens : [t]));
  };
  /** The story, with each note as a coloured block where it stands. */
  const text = (body: string): Content[] => {
    const parts = partsOf(body);
    return parts.flatMap((x): Content[] => {
      if (!x.lens) return blocks(toTokens(x.text));
      const [fillColor, color] = LENS[world.lenses?.find((l) => l.id === x.lens)?.colour ?? 'grey'], many = parts.filter((o) => o.lens === x.lens).length > 1;
      return [{ table: { widths: ['*'], body: [[{ fillColor, stack: [{ text: `${lensName(x.lens)}${many ? ` ${x.number}` : ''}`, bold: true, fontSize: 9, color, margin: [0, 0, 0, 3] }, ...blocks(toTokens(x.text))] }]] }, margin: [0, 2, 0, 10],
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 7, paddingBottom: () => 1 } }];
    });
  };
  const page = (p: Page, depth: number): Content[] => {
    const { meta, body } = splitPage(texts.get(p.id) ?? ''), from = view.linkedFrom(p);
    const facts = Object.entries(meta).filter(([k]) => k !== 'without' && !(p.span && ['year', 'start', 'end'].includes(k)));
    return [
      { text: plain(p.name) || p.name, id: p.id, tocItem: true, tocMargin: [depth * 14, 2, 0, 0], fontSize: 18, bold: true, headlineLevel: 2, margin: [0, 18, 0, p.span ? 0 : 6] },
      ...(p.span ? [{ text: spanText(p.span), color: MUTE, margin: [0, 0, 0, 8] as [number, number, number, number], headlineLevel: 9 }] : []),
      ...(facts.length ? [{ table: { widths: ['auto', '*'], body: facts.map(([k, v]) => [{ text: plain(k), color: MUTE, fontSize: 9.5 }, { text: value(v), fontSize: 9.5 }]) }, margin: [0, 0, 0, 10] as [number, number, number, number],
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 14, paddingTop: () => 1, paddingBottom: () => 1 } }] : []),
      ...text(body),
      ...(from.length ? [{ text: [{ text: 'Linked from ' }, ...from.flatMap((x, i) => [...(i ? [{ text: ', ' }] : []), { text: plain(x.name), ...link(x) }])], fontSize: 9, color: MUTE, margin: [0, 2, 0, 6] as [number, number, number, number] }] : []),
    ];
  };
  const content: Content[] = [];
  const walk = (id: string | null, depth: number) => {
    let afterFolder = false;
    for (const c of view.children(id)) {
      if (c.kind === 'page') {
        const [title, ...rest] = page(c.item, depth);
        // At the top, a page after a folder starts on a new sheet, so it doesn't look like part of it.
        content.push(afterFolder && !depth ? { ...(title as ContentText), pageBreak: 'before' } : title, ...rest);
        afterFolder = false;
        continue;
      }
      const f = c.item;
      if (![...view.under(f.id)].some((x) => view.pagesIn(x).length)) continue;
      content.push({ text: plain(f.name), tocItem: true, tocStyle: { bold: true }, tocMargin: [depth * 14, depth ? 5 : 12, 0, 1], fontSize: depth ? 20 : 28, color: ACCENT, headlineLevel: 1, margin: [0, depth ? 26 : 0, 0, 4], ...(depth || !content.length ? {} : { pageBreak: 'before' as const }) });
      walk(f.id, depth + 1);
      afterFolder = true;
    }
  };
  walk(null, 0);

  const doc: TDocumentDefinitions = {
    pageSize: 'A4', pageMargins: [72, 72, 72, 72],
    info: { title: world.name, subject: world.description },
    defaultStyle: { font: 'Literata', fontSize: 10.5, lineHeight: 1.3, color: INK },
    images: pictures,
    footer: (n: number) => n < 2 ? '' : { columns: [{ text: plain(world.name), color: MUTE }, { text: String(n), alignment: 'right', color: MUTE }], fontSize: 8.5, margin: [72, 26, 72, 0] },
    // A heading never stays behind alone at the bottom of a page.
    pageBreakBefore: (node) => !!node.headlineLevel && !!node.startPosition && node.startPosition.top > 700,
    content: [
      { text: plain(world.name), fontSize: 40, bold: true, lineHeight: 1.1, margin: [0, 210, 0, 14] },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 64, y2: 0, lineWidth: 3, lineColor: ACCENT }], margin: [0, 0, 0, 18] },
      ...(world.description ? [{ text: plain(world.description), fontSize: 13, color: '#3f4a50', margin: [0, 0, 60, 0] as [number, number, number, number] }] : []),
      { text: `${view.data.pages.length} pages. ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`, color: MUTE, fontSize: 10, margin: [0, 24, 0, 0], pageBreak: 'after' },
      ...(content.length ? [{ toc: { title: { text: 'Contents', fontSize: 22, bold: true, margin: [0, 0, 0, 6] as [number, number, number, number] }, numberStyle: { color: MUTE } }, pageBreak: 'after' as const }, ...content] : []),
    ],
  };
  const url = (u: string) => new URL(u, location.href).href;
  pdfMake.addFonts({ Literata: { normal: url(regular), bold: url(bold), italics: url(italic), bolditalics: url(boldItalic) } });
  return pdfMake.createPdf(doc).getBlob() as unknown as Promise<Blob>;
}

/** An image as JPEG or PNG at a size that prints well. A PDF can't hold WebP or GIF. */
async function picture(blob: Blob): Promise<{ data: string; w: number; h: number } | undefined> {
  const bmp = await createImageBitmap(blob).catch(() => undefined);
  if (!bmp) return undefined;
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/jpeg', 0.86), w: bmp.width, h: bmp.height };
}
