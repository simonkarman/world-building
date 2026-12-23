import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldView, checkName, lensState, lensesIn, partsOf, serverInstructions, storyIn, imagesIn, joinPage, linksIn, nameKey, renameLinks, spanOf, splitPage, yearProblem, type Page } from '../src/index.ts';

test('links: page links are found, other brackets are not', () => {
  const text = [
    '[Simon Karman] met [Kimora|the drift] and [simon  karman] again.',
    '[a site](https://example.com) ![Map](image:map.png) \\[not a link]',
    '- [ ] todo\n- [x] done\n- [Real Page] in a list',
    '`[code]`\n```\n[fenced]\n```\nAfter [Last One].',
    '| a |\n|---|\n| [In Table\\|text] |',
  ].join('\n\n');
  assert.deepEqual(linksIn({}, text), ['Simon Karman', 'Kimora', 'Real Page', 'Last One', 'In Table']);
  assert.deepEqual(imagesIn(text), ['map.png']);
  assert.deepEqual(linksIn({ ruler: '[Ann]', allies: ['[Bob|her brother]'] }, ''), ['Ann', 'Bob']);
});

test('links: an unclosed code fence hides the rest', () => {
  assert.deepEqual(linksIn({}, '[A]\n```\n[B]\n'), ['A']);
});

test('rename: links change, their own text and code stay', () => {
  const page = '---\nruler: "[Ann]"\nyear: 12\n---\n\n[ann] and [Ann|the queen], `[Ann]`, [Anna].';
  assert.equal(renameLinks(page, 'Ann', 'Queen Ann'), '---\nruler: "[Queen Ann]"\nyear: 12\n---\n\n[Queen Ann] and [Queen Ann|the queen], `[Ann]`, [Anna].');
});

test('front matter: goes both ways', () => {
  const { meta, body } = splitPage('---\nstart: -300\nkind: city\n---\n\n# Hi\n');
  assert.deepEqual(meta, { start: -300, kind: 'city' });
  assert.equal(body, '# Hi\n');
  assert.deepEqual(splitPage(joinPage(meta, body)), { meta, body });
  assert.deepEqual(splitPage('---\n---\nHi'), { meta: {}, body: 'Hi' });
  assert.equal(joinPage({}, 'x'), 'x');
  assert.deepEqual(splitPage('no front matter\n---\n'), { meta: {}, body: 'no front matter\n---\n' });
  assert.throws(() => splitPage('---\na: [1\n---\n'), /not valid YAML/);
});

test('years: one year or a range', () => {
  assert.deepEqual(spanOf({ year: 1204 }), { start: 1204, end: 1204 });
  assert.deepEqual(spanOf({ start: -5 }), { start: -5 });
  assert.deepEqual(spanOf({ start: 0, end: 9 }), { start: 0, end: 9 });
  assert.equal(spanOf({}), undefined);
  assert.match(yearProblem({ year: 'soon' })!, /whole number/);
  assert.match(yearProblem({ year: 1, start: 1 })!, /not both/);
  assert.match(yearProblem({ end: 1 })!, /needs a start/);
  assert.match(yearProblem({ start: 2, end: 1 })!, /before/);
});

test('names: capitals and spaces do not make a new page', () => {
  assert.equal(nameKey(' Simon   KARMAN '), nameKey('simon karman'));
  assert.equal(checkName('  A   b '), 'A b');
  for (const bad of ['', 'a[b', 'a|b', '^1']) assert.throws(() => checkName(bad));
});

test('lenses: notes are taken out of the story, in order and numbered', () => {
  const text = 'One [A].\n\n:::art\nGrey.\n\n- a\n- b\n:::\nTwo.\n\n:::Mechanics\nScry 1.\n:::\n:::art\nMatte.\n:::\n\n:::\n';
  assert.deepEqual(partsOf(text), [
    { text: 'One [A].' }, { lens: 'art', number: 1, text: 'Grey.\n\n- a\n- b' }, { text: 'Two.' },
    { lens: 'mechanics', number: 1, text: 'Scry 1.' }, { lens: 'art', number: 2, text: 'Matte.' }, { text: ':::' },
  ]);
  assert.deepEqual(lensesIn(text), ['art', 'mechanics']);
  assert.equal(storyIn('A\n\n:::art\nB\n:::\n\nC'), 'A\n\nC');
});

test('lenses: code is left alone, and a forgotten ::: ends at the next note', () => {
  assert.deepEqual(partsOf('```\n:::art\nx\n:::\n```'), [{ text: '```\n:::art\nx\n:::\n```' }]);
  assert.deepEqual(partsOf(':::art\n```\n:::\n```\nend\n:::'), [{ lens: 'art', number: 1, text: '```\n:::\n```\nend' }]);
  assert.deepEqual(partsOf(':::art\nA\n:::mechanics\nB'), [{ lens: 'art', number: 1, text: 'A' }, { lens: 'mechanics', number: 1, text: 'B' }]);
  assert.deepEqual(partsOf(':::art\n\n:::\n:::story\nHi'), [{ text: ':::story\nHi' }]);
  assert.deepEqual(partsOf('A\r\n:::art\r\nB\r\n:::\r\n'), [{ text: 'A' }, { lens: 'art', number: 1, text: 'B' }]);
  assert.deepEqual(linksIn({}, ':::art\nLike [Coal].\n:::'), ['Coal']);
});

test('lenses: written, missing or not needed', () => {
  assert.equal(lensState({ meta: { without: ['Art'] }, lenses: [] }, 'art'), 'not needed');
  assert.equal(lensState({ meta: { without: 'art, mechanics' } }, 'mechanics'), 'not needed');
  assert.equal(lensState({ meta: { without: ['art'] }, lenses: ['art'] }, 'art'), 'written');
  assert.equal(lensState({ meta: {} }, 'art'), 'missing');
  const w = { id: 'w', name: 'W', createdAt: '' };
  assert.doesNotMatch(serverInstructions(w, 'viewer'), /Lenses/);
  assert.match(serverInstructions({ ...w, lenses: [{ id: 'art', colour: 'green', note: 'What it looks like.', sidebar: true }] }, 'viewer'), /- art \(Art\): What it looks like\./);
});

const page = (id: string, links: string[] = [], extra: Partial<Page> = {}): Page =>
  ({ id, name: id.toUpperCase(), folderId: null, file: 'f', meta: {}, links, images: [], version: 1, createdAt: '', updatedAt: '', updatedBy: '', ...extra });

test('view: links both ways, the web around a page, and loose ends', () => {
  const v = new WorldView({
    world: { id: 'w', name: 'W', createdAt: '' }, images: [], maps: [], order: {},
    folders: [{ id: 'f1', name: 'Places', parentId: null }, { id: 'f2', name: 'Cities', parentId: 'f1' }],
    pages: [page('a', ['b', 'Nowhere']), page('b', ['c']), page('c', [], { span: { start: 5 } }), page('d', ['a'], { span: { start: 5, end: 5 } }), page('e')],
  });
  assert.deepEqual(v.linkedFrom(v.byName('a')!).map((p) => p.id), ['d']);
  assert.deepEqual(v.around(v.byName('A')!, 1).map((x) => x.page.id), ['a', 'b', 'd']);
  assert.deepEqual(v.around(v.byName('A')!, 2).map((x) => [x.page.id, x.distance]), [['a', 0], ['b', 1], ['d', 1], ['c', 2]]);
  assert.deepEqual(v.looseEnds(), { missingPages: [{ name: 'Nowhere', from: ['A'] }], unlinkedPages: ['E'] });
  assert.equal(v.folderByPath('places / CITIES')?.id, 'f2');
  assert.deepEqual(v.path('f2'), ['Places', 'Cities']);
  assert.deepEqual([...v.under('f1')], ['f1', 'f2']);
  assert.deepEqual(v.inOrder().map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
  const sorted = new WorldView({ ...v.data, order: { top: ['d', 'gone', 'a', 'f1'] } });
  assert.deepEqual(sorted.children(null).map((c) => c.item.id), ['d', 'a', 'f1', 'b', 'c', 'e']);
  assert.deepEqual(v.dated().map((p) => p.id), ['c', 'd']);
});
