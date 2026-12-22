import { LINK_START, type WorldView } from '@world-building/core';
import DOMPurify from 'dompurify';
import { Marked, type Token, type Tokens } from 'marked';
import { esc } from './ui.ts';

export interface PageLink extends Tokens.Generic { type: 'pagelink'; name: string; text: string }

/** Markdown with [Page name] links. They take the place of Markdown's reference links. */
function parser(link: (t: PageLink) => string, image: (name: string, alt: string) => string) {
  return new Marked({
    gfm: true,
    tokenizer: { def: () => undefined, reflink: () => undefined },
    extensions: [{
      name: 'pagelink', level: 'inline',
      start: (src: string) => { const i = src.indexOf('['); return i < 0 ? undefined : i; },
      tokenizer(src: string): PageLink | undefined {
        const m = LINK_START.exec(src);
        return m && m[1].trim() ? { type: 'pagelink', raw: m[0], name: m[1].trim(), text: (m[2] ?? m[1]).trim() } : undefined;
      },
      renderer: (t) => link(t as PageLink),
    }],
    renderer: { image(t) { return t.href.startsWith('image:') ? image(t.href.slice(6), t.text) : false; } },
  });
}

DOMPurify.addHook('afterSanitizeAttributes', (el) => {
  if (el.tagName === 'A' && !el.getAttribute('href')?.startsWith('#')) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
});

/** A page's text as safe HTML. */
export function toHtml(md: string, view: WorldView, urls: Record<string, string>, canEdit: boolean): string {
  const html = parser(
    (t) => {
      const p = view.byName(t.name);
      if (p) return `<a class="pl" href="#/${view.data.world.id}/page/${p.id}">${esc(t.text)}</a>`;
      return `<span class="pl missing"${canEdit ? ` role="button" tabindex="0" data-create="${esc(t.name)}" title="Create ${esc(t.name)}"` : ' title="Not written yet"'}>${esc(t.text)}</span>`;
    },
    (name, alt) => {
      const img = view.data.images.find((i) => i.name === name), url = img && urls[img.id];
      return url ? `<img src="${esc(url)}" alt="${esc(alt)}" title="${esc(alt)}" loading="lazy">` : `<span class="noimg">No image called ${esc(name)}</span>`;
    },
  ).parse(md, { async: false });
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe'], FORBID_ATTR: ['style', 'id', 'name'], ADD_ATTR: ['target'] });
}
/** The same Markdown as tokens, for the PDF. */
export const toTokens = (md: string): Token[] => parser(() => '', () => '').lexer(md);
