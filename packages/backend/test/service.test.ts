import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserError, VersionConflict } from '@world-building/core';
import { Access } from '../src/access.ts';
import { Backups } from '../src/backup/backups.ts';
import { WorldService } from '../src/service.ts';
import { MemoryFiles } from '../src/store/files.ts';
import { MemoryStore } from '../src/store/memory.ts';

async function world() {
  const store = new MemoryStore(), files = new MemoryFiles();
  const w = await new Access(store).createWorld({ name: 'Kimora' });
  const clock = { t: Date.now() };
  const svc = (author = 'simon@example.com') => new WorldService(store, files, w.id, author, 'editor', () => new Date(clock.t));
  return { store, files, w, clock, svc, s: svc() };
}
const minutes = (n: number) => n * 60_000;

test('names are unique, also when two people create at the same time', async () => {
  const { s, files } = await world();
  const r = await Promise.allSettled([s.createPage({ name: 'Ann' }), s.createPage({ name: 'ANN' })]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(files.files.size, 1);
  await s.createPage({ name: 'Bob' });
  await assert.rejects(s.renamePage((await s.view()).byName('Bob')!.id, 'ann'), /already a page called ann/);
});

test('history: quick edits become one version and one file', async () => {
  const { s, svc, clock, files } = await world();
  const p = await s.createPage({ name: 'Ann', content: 'one' });
  clock.t += minutes(1);
  const p2 = await s.savePage(p.id, 'two', 1);
  assert.equal((await s.history(p.id)).length, 1);
  assert.equal(files.files.size, 1);
  clock.t += minutes(1.5); // over two minutes since the first edit
  await s.savePage(p.id, 'three', p2.version);
  assert.equal((await s.history(p.id)).length, 2);
  clock.t += 1000;
  await svc('Claude (MCP)').savePage(p.id, 'four', undefined); // someone else, right after
  const h = await s.history(p.id);
  assert.deepEqual(await Promise.all(h.map((v) => s.versionContent(p.id, v.id))), ['four', 'three', 'two']);
  await s.savePage(p.id, 'four', undefined); // no change
  assert.equal((await s.history(p.id)).length, 3);
  clock.t += 1000;
  await s.restoreVersion(p.id, h[2].id);
  assert.equal(await s.content(await s.page(p.id)), 'two');
  assert.match((await s.history(p.id))[0].note!, /^Restored from/);
});

test('history: a file that a backup points to is kept when quick edits are merged', async () => {
  const { s, store, w, clock } = await world();
  const backups = new Backups(store, new MemoryFiles());
  const p = await s.createPage({ name: 'Ann', content: 'before' });
  const b = await backups.create('manual');
  clock.t += 5000;
  await s.savePage(p.id, 'after', 1);
  await backups.restore(b.name, w.id);
  assert.equal(await s.content(await s.page(p.id)), 'before');
});

test('saving: an old version is refused', async () => {
  const { s } = await world();
  const p = await s.createPage({ name: 'Ann', content: 'x' });
  await s.savePage(p.id, 'y', 1);
  await assert.rejects(s.savePage(p.id, 'z', 1), VersionConflict);
  await assert.rejects(s.savePage(p.id, '---\nyear: soon\n---\n', 2), /whole number/);
});

test('years come and go with the front matter', async () => {
  const { s } = await world();
  const p = await s.createPage({ name: 'War', content: '---\nstart: 10\nend: 20\n---\n\nText' });
  assert.deepEqual(p.span, { start: 10, end: 20 });
  const q = await s.setMeta(p.id, { start: null, end: null }, undefined);
  assert.equal(q.span, undefined);
  assert.equal((await s.page(p.id)).span, undefined);
  assert.equal(await s.content(q), 'Text');
});

test('rename: links on other pages and on the page itself follow', async () => {
  const { s } = await world();
  const ann = await s.createPage({ name: 'Ann', content: 'I am [Ann].' });
  const bob = await s.createPage({ name: 'Bob', content: '---\nsister: "[Ann]"\n---\n\nKnows [ann|her].' });
  const r = await s.renamePage(ann.id, 'Queen Ann');
  assert.deepEqual(r.updated, ['Bob']);
  assert.equal(await s.content(await s.page(bob.id)), '---\nsister: "[Queen Ann]"\n---\n\nKnows [Queen Ann|her].');
  assert.equal(await s.content(await s.page(ann.id)), 'I am [Queen Ann].');
  assert.equal(r.page.version, (await s.page(ann.id)).version);
  await s.createPage({ name: 'Ann' }); // the old name is free again
  const v = await s.view();
  assert.deepEqual(v.linkedFrom(v.byName('Queen Ann')!).map((p) => p.name), ['Bob']);
});

test('folders: emoji, no loops, deleted and restored as a whole', async () => {
  const { s } = await world();
  const cities = (await s.ensureFolder('Places/Cities'))!, places = (await s.view()).folderByPath('Places')!;
  await s.updateFolder(places.id, { icon: '🗺️' });
  await assert.rejects(s.updateFolder(places.id, { icon: 'ab' }), /one emoji/);
  await assert.rejects(s.updateFolder(places.id, { parentId: cities }), /inside itself/);
  await assert.rejects(s.createFolder('places', null), /already a folder/);
  await s.createPage({ name: 'Kimora City', folderId: cities, content: 'Hi' });
  const d = await s.deleteFolder(places.id);
  assert.equal(d.pages, 1);
  assert.equal((await s.view()).data.pages.length, 0);
  await s.createPage({ name: 'kimora city' });
  await assert.rejects(s.restoreDeleted(d.id), /in use again/);
  await s.deletePage((await s.view()).byName('Kimora City')!.id);
  await s.restoreDeleted(d.id);
  const v = await s.view();
  assert.deepEqual(v.path(v.byName('Kimora City')!.folderId), ['Places', 'Cities']);
  assert.equal(v.folderByPath('Places')!.icon, '🗺️');
  assert.equal(await s.content(v.byName('Kimora City')!), 'Hi');
  assert.equal((await s.listDeleted()).length, 1);
});

test('edit: a passage must be there exactly once', async () => {
  const { s } = await world();
  const p = await s.createPage({ name: 'Ann', content: 'a b b $1' });
  await assert.rejects(s.editPage(p.id, [{ old_text: 'b', new_text: 'c' }], undefined), /2 times/);
  await assert.rejects(s.editPage(p.id, [{ old_text: 'a', new_text: 'c' }, { old_text: 'zz', new_text: '' }], undefined), /not on the page/);
  assert.equal(await s.content(await s.editPage(p.id, [{ old_text: 'a b', new_text: '$& $1' }], undefined)), '$& $1 b $1');
});

test('images: names are tidy and unique, and the data must match its type', async () => {
  const { s, files } = await world();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);
  assert.equal((await s.addImage('Kimora Map.PNG', 'image/png', png)).name, 'kimora-map.png');
  assert.equal((await s.addImage('kimora map', 'image/png', png)).name, 'kimora-map-2.png');
  await assert.rejects(s.addImage('x', 'image/png', Buffer.from('<svg/>')), /not a image\/png/);
  await assert.rejects(s.startImage('image/svg+xml', 10), UserError);
  const up = await s.startImage('image/png', png.length);
  await assert.rejects(s.finishImage(up.id, 'later', 'image/png'), /did not finish/);
  await files.put(up.uploadUrl.replace('/files/', ''), png, 'image/png');
  assert.equal((await s.finishImage(up.id, 'later', 'image/png')).size, png.length);
});

test('history: typing something and taking it out again leaves nothing behind', async () => {
  const { s, clock, files } = await world();
  const p = await s.createPage({ name: 'Ann', content: 'year one' });
  clock.t += minutes(10);
  const a = await s.savePage(p.id, 'year one, x', p.version);
  clock.t += 2000;
  const b = await s.savePage(p.id, 'year one', a.version);
  assert.equal(b.version, a.version + 1);
  assert.equal(b.updatedAt, p.updatedAt);
  assert.deepEqual((await s.history(p.id)).map((v) => v.id), [p.file]);
  assert.equal(files.files.size, 1);
  assert.equal(await s.content(b), 'year one');
});
