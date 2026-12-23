import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, keymap, placeholder, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { isLensId, lensLines, lensName } from '@world-building/core';
import { lensClass, worldLenses } from './lenses.ts';
import { S } from './state.ts';
import { toast } from './ui.ts';

const look = HighlightStyle.define([
  { tag: t.heading1, class: 'cm-h1' }, { tag: t.heading2, class: 'cm-h2' }, { tag: [t.heading3, t.heading4, t.heading5, t.heading6], class: 'cm-h3' },
  { tag: t.strong, fontWeight: '700' }, { tag: t.emphasis, fontStyle: 'italic' }, { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], class: 'cm-mark' }, { tag: t.monospace, class: 'cm-code' }, { tag: t.quote, class: 'cm-quote' }, { tag: [t.url, t.link], class: 'cm-url' },
]);

/** Colours [Page name] links; missing pages look different. */
const pageLinks = (() => {
  const deco = new MatchDecorator({
    regexp: /(?<![!\\])\[([^[\]\n|\\^][^[\]\n|\\]*)(?:\\?\|[^[\]\n]+)?\](?!\()/g,
    decoration: (m) => /^[ xX]$/.test(m[1]) ? null : Decoration.mark({ class: S.view.byName(m[1]) ? 'cm-pl' : 'cm-pl missing' }),
  });
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(v: EditorView) { this.decorations = deco.createDeco(v); }
    update(u: ViewUpdate) { this.decorations = deco.updateDeco(u, this.decorations); }
  }, { decorations: (v) => v.decorations });
})();

/** Gives the lines of a note the colour of their lens. */
const notes = (() => {
  const build = (v: EditorView): DecorationSet => {
    const doc = v.state.doc, lines = lensLines(doc.toString().split('\n'));
    return Decoration.set(lines.flatMap((l, i) => l.lens ? [Decoration.line({ class: `cm-lens ${lensClass(l.lens)}${l.edge ? ` cm-edge cm-${l.edge}` : ''}` }).range(doc.line(i + 1).from)] : []));
  };
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(v: EditorView) { this.decorations = build(v); }
    update(u: ViewUpdate) { if (u.docChanged) this.decorations = build(u.view); }
  }, { decorations: (v) => v.decorations });
})();

/** After "[": the names of all pages. After "](image:": the names of all images. After ":::": the lenses. */
function complete(c: CompletionContext) {
  const image = c.matchBefore(/\]\(image:[^)\s]*/);
  if (image) return { from: image.from + 8, options: S.view.data.images.map((i): Completion => ({ label: i.name, type: 'image' })) };
  const lens = c.matchBefore(/^:::[a-z0-9-]*/i);
  if (lens) return {
    from: lens.from + 3, validFor: /^[a-z0-9-]*$/i,
    options: worldLenses().map((l): Completion => ({
      label: l.id, detail: lensName(l.id) === l.id ? '' : lensName(l.id), type: 'lens',
      apply: (v, _c, from, to) => v.dispatch({ changes: { from, to, insert: `${l.id}\n\n:::` }, selection: { anchor: from + l.id.length + 1 }, userEvent: 'input.complete' }),
    })),
  };
  const at = c.matchBefore(/(?<!\\)\[[^[\]\n|]*/);
  if (!at) return null;
  return {
    from: at.from + 1, validFor: /^[^[\]\n|]*$/,
    options: S.view.data.pages.map((p): Completion => ({
      label: p.name, detail: S.view.path(p.folderId).join(' / '), type: 'page',
      apply: (v, _c, from, to) => {
        const closed = v.state.sliceDoc(to, to + 1) === ']';
        v.dispatch({ changes: { from, to: closed ? to + 1 : to, insert: `${p.name}]` }, selection: { anchor: from + p.name.length + 1 }, userEvent: 'input.complete' });
      },
    })),
  };
}

export interface MarkdownEditor { text(): string; set(text: string): void; focus(): void; destroy(): void; /** Starts a new note at the end and puts the cursor in it. */ addNote(lens: string): void }

export function markdownEditor(parent: HTMLElement, text: string, onEdit: () => void, onDone: () => void): MarkdownEditor {
  let quiet = false;
  /** Uploads images that are pasted or dropped, and shows them where they landed. */
  const images = (v: EditorView, files: FileList | undefined | null, pos: number) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!list.length) return false;
    void (async () => {
      for (const f of list) {
        const mark = `![Uploading ${f.name.replace(/[[\]]/g, '')}…]()`;
        v.dispatch({ changes: { from: pos, insert: mark } });
        let put = '';
        try {
          const img = await S.world.upload(f, f.name === 'image.png' ? 'pasted image' : f.name);
          S.view.data.images.push(img);
          S.urls = await S.world.imageUrls();
          put = `![${f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[[\]]/g, '')}](image:${img.name})`;
        } catch (e) { toast(e instanceof Error ? e.message : 'The upload did not work.'); }
        const now = v.state.doc.toString().indexOf(mark);
        if (now >= 0) v.dispatch({ changes: { from: now, to: now + mark.length, insert: put } });
        pos = Math.min(v.state.doc.length, Math.max(0, now) + put.length);
      }
    })();
    return true;
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        history(), closeBrackets(), autocompletion({ override: [complete], icons: false }),
        keymap.of([{ key: 'Mod-Enter', run: () => { onDone(); return true; } }, ...closeBracketsKeymap, ...completionKeymap, ...markdownKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        markdown({ base: markdownLanguage }), syntaxHighlighting(look), pageLinks, notes, EditorView.lineWrapping,
        placeholder('Write here. Type [ to link to another page, and paste or drop images.'),
        EditorView.contentAttributes.of({ 'aria-label': 'Page text', spellcheck: 'true' }),
        EditorView.updateListener.of((u) => { if (u.docChanged && !quiet) onEdit(); }),
        EditorView.domEventHandlers({
          paste: (e, v) => images(v, e.clipboardData?.files, v.state.selection.main.head) && (e.preventDefault(), true),
          drop: (e, v) => images(v, e.dataTransfer?.files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.doc.length) && (e.preventDefault(), true),
        }),
      ],
    }),
  });
  return {
    text: () => view.state.doc.toString(),
    set: (doc) => { quiet = true; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } }); quiet = false; },
    addNote: (lens) => {
      if (!isLensId(lens)) return;
      const doc = view.state.doc.toString(), gap = !doc ? '' : doc.endsWith('\n\n') ? '' : doc.endsWith('\n') ? '\n' : '\n\n', add = `${gap}:::${lens}\n\n:::\n`;
      quiet = true; // an empty note is nothing to save yet
      view.dispatch({ changes: { from: doc.length, insert: add }, selection: { anchor: doc.length + gap.length + 4 + lens.length }, scrollIntoView: true });
      quiet = false;
      view.focus();
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
