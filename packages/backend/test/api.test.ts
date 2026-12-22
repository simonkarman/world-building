import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backend } from './helpers.ts';

test('roles are per world; without a world there is nothing to see', async () => {
  const { admin, as } = backend();
  const a = (await admin('POST', '/worlds', { name: 'A' })).body, b = (await admin('POST', '/worlds', { name: 'B' })).body;
  await admin('POST', '/people', { email: 'Ann@Example.com' });
  const ann = as('ann@example.com');
  assert.deepEqual((await ann('GET', '/me')).body, { email: 'ann@example.com', admin: false, worlds: [] });
  assert.equal((await ann('GET', `/worlds/${a.id}`)).status, 403);

  await admin('PUT', '/people/ann%40example.com', { worlds: { [a.id]: 'viewer' } });
  assert.deepEqual((await ann('GET', '/me')).body.worlds.map((w: { name: string; role: string }) => [w.name, w.role]), [['A', 'viewer']]);
  assert.equal((await ann('GET', `/worlds/${a.id}`)).status, 200);
  assert.equal((await ann('POST', `/worlds/${a.id}/pages`, { name: 'X' })).status, 403);
  assert.equal((await ann('GET', `/worlds/${b.id}`)).status, 403);

  await admin('PUT', '/people/ann%40example.com', { worlds: { [a.id]: 'editor' } });
  assert.equal((await ann('POST', `/worlds/${a.id}/pages`, { name: 'X' })).status, 201);
  for (const [m, p] of [['GET', '/people'], ['GET', '/backups'], ['POST', '/worlds'], ['GET', `/worlds/${a.id}/keys`], ['POST', `/worlds/${a.id}/restore`], ['PUT', `/worlds/${a.id}`]]) {
    assert.equal((await ann(m, p, m === 'GET' ? undefined : {})).status, 403, `${m} ${p}`);
  }
  await admin('DELETE', '/people/ann%40example.com');
  assert.equal((await ann('GET', `/worlds/${a.id}`)).status, 403);
  assert.equal((await admin('PUT', '/people/admin%40example.com', { admin: false })).status, 400);
});

test('a page through the web api', async () => {
  const { admin } = backend();
  const w = `/worlds/${(await admin('POST', '/worlds', { name: 'A', icon: '🌍' })).body.id}`;
  const p = (await admin('POST', `${w}/pages`, { name: 'Ann', content: 'Hi [Bob]' })).body;
  assert.equal((await admin('PUT', `${w}/pages/${p.id}`, { content: 'Bye', expectedVersion: 1 })).body.version, 2);
  assert.equal((await admin('PUT', `${w}/pages/${p.id}`, { content: 'No', expectedVersion: 1 })).status, 409);
  assert.equal((await admin('GET', `${w}/pages/${p.id}`)).body.content, 'Bye');
  assert.equal((await admin('PATCH', `${w}/pages/${p.id}`, { name: 'Anna' })).body.page.name, 'Anna');
  assert.equal((await admin('GET', `${w}/pages/nope`)).status, 404);
  assert.equal((await admin('GET', '/nope')).status, 404);
});

test('the order in a folder is the same for everyone, and a restore brings it back', async () => {
  const { admin, as } = backend();
  const id = (await admin('POST', '/worlds', { name: 'A' })).body.id, w = `/worlds/${id}`;
  const [a, b] = [(await admin('POST', `${w}/pages`, { name: 'A' })).body.id, (await admin('POST', `${w}/pages`, { name: 'B' })).body.id];
  assert.deepEqual((await admin('PUT', `${w}/order`, { folderId: null, ids: [b, a, 'nope', b] })).body, [b, a]);
  await admin('POST', '/people', { email: 'ann@example.com' });
  await admin('PUT', '/people/ann%40example.com', { worlds: { [id]: 'viewer' } });
  assert.deepEqual((await as('ann@example.com')('GET', w)).body.order, { top: [b, a] });
  assert.equal((await as('ann@example.com')('PUT', `${w}/order`, { folderId: null, ids: [] })).status, 403);
  const { name } = (await admin('POST', '/backups')).body;
  await admin('PUT', `${w}/order`, { folderId: null, ids: [] });
  assert.deepEqual((await admin('GET', w)).body.order, {});
  await admin('POST', `${w}/restore`, { backup: name });
  assert.deepEqual((await admin('GET', w)).body.order, { top: [b, a] });
});

test('restore: one world goes back, with its files; people, keys and other worlds stay', async () => {
  const { admin, backups } = backend();
  const a = (await admin('POST', '/worlds', { name: 'A' })).body, b = (await admin('POST', '/worlds', { name: 'B' })).body;
  const ann = (await admin('POST', `/worlds/${a.id}/pages`, { name: 'Ann', content: 'old' })).body;
  await backups.create('nightly');
  const [{ name }] = (await admin('GET', '/backups')).body;
  await admin('PUT', `/worlds/${a.id}/pages/${ann.id}`, { content: 'new', expectedVersion: 1 });
  await admin('POST', `/worlds/${a.id}/pages`, { name: 'Later' });
  await admin('POST', `/worlds/${b.id}/pages`, { name: 'Other' });
  await admin('POST', `/worlds/${a.id}/keys`, { name: 'Claude', role: 'viewer' });
  const r = (await admin('POST', `/worlds/${a.id}/restore`, { backup: name })).body;
  assert.equal(r.pages, 1);
  assert.equal(r.removed, 1);
  const back = (await admin('GET', `/worlds/${a.id}/pages/${ann.id}`)).body;
  assert.equal(back.content, 'old');
  assert.equal(back.page.version, 3); // above the version an open editor may still have
  assert.equal((await admin('GET', `/worlds/${a.id}/keys`)).body.length, 1);
  assert.equal((await admin('GET', `/worlds/${b.id}`)).body.pages.length, 1);
  assert.equal((await admin('POST', `/worlds/${a.id}/pages`, { name: 'Later' })).status, 201); // its name is free
  await admin('POST', `/worlds/${a.id}/restore`, { backup: r.safety }); // and undo
  assert.equal((await admin('GET', `/worlds/${a.id}/pages/${ann.id}`)).body.content, 'new');
  assert.equal((await admin('POST', `/worlds/${a.id}/restore`, { backup: '../x' })).status, 400);
});
