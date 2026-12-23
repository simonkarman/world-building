import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backend } from './helpers.ts';

async function setup() {
  const b = backend();
  const w = (await b.admin('POST', '/worlds', { name: 'Kimora', instructions: 'Keep it hopeful.' })).body;
  await b.admin('POST', '/worlds', { name: 'Secret other world' });
  const key = async (role: string) => (await b.admin('POST', `/worlds/${w.id}/keys`, { name: `Claude ${role}`, role })).body as { key: string; record: { id: string } };
  return { ...b, w, editor: await key('editor'), viewer: await key('viewer') };
}

test('a key opens one world, with its role', async () => {
  const { rpc, tool, editor, viewer, admin, w } = await setup();
  const init = (await rpc(editor.key, 'initialize', { protocolVersion: '2025-06-18' })).body.result;
  assert.equal(init.serverInfo.title, 'Kimora');
  assert.match(init.instructions, /Keep it hopeful/);
  const names = async (k: string) => (await rpc(k, 'tools/list')).body.result.tools.map((t: { name: string }) => t.name) as string[];
  const can = await names(editor.key), reads = await names(viewer.key);
  assert.ok(can.includes('create_pages') && can.includes('get_page'));
  assert.ok(reads.includes('get_page') && !reads.some((n) => /^(create|edit|update|set|rename|move|delete|restore|add)_/.test(n)));
  assert.ok(!can.some((n) => n.includes('world')));
  assert.doesNotMatch((await tool(editor.key, 'get_overview')).text, /Secret/);
  assert.equal((await rpc(viewer.key, 'tools/call', { name: 'create_pages', arguments: { pages: [{ name: 'X', content: '' }] } })).body.error.code, -32602);
  assert.equal((await rpc('wb_wrong', 'ping')).status, 401);
  assert.ok((await admin('GET', `/worlds/${w.id}/keys`)).body[0].lastSeen);
  await admin('DELETE', `/worlds/${w.id}/keys/${viewer.record.id}`);
  assert.equal((await rpc(viewer.key, 'ping')).status, 401);
});

test('writing and reading a small world', async () => {
  const { tool, editor: { key } } = await setup();
  const made = (await tool(key, 'create_pages', { pages: [
    { name: 'Ann', folder: 'People', content: '---\nstart: 1180\nend: 1240\n---\n\nQueen of [Kimora].' },
    { name: 'Kimora', folder: 'Places/Cities', content: '---\nstart: 900\n---\n\nA harbour. See [The Fall].' },
    { name: 'The Fall', folder: 'Events', content: '---\nyear: 1240\n---\n\nWhen [Kimora] burned, says [Old Tom].' },
    { name: 'ann', content: 'again' },
  ] })).json;
  assert.equal(made.filter((x: { created?: string }) => x.created).length, 3);
  assert.match(made[3].why, /already a page/);

  assert.deepEqual((await tool(key, 'get_linked_pages', { page: 'ann' })).json.pages.map((p: { name: string }) => p.name), ['Ann', 'Kimora']);
  const web = (await tool(key, 'get_linked_pages', { page: 'Ann', depth: 2, max_chars: 100 })).json;
  assert.equal(web.pages.length + web.notIncluded.length, 3);
  assert.equal((await tool(key, 'get_timeline', { from: 1235 })).text, '900 –: Kimora (Places/Cities)\n1180 – 1240: Ann (People)\n1240: The Fall (Events)');
  assert.equal((await tool(key, 'get_timeline', { from: 1241 })).text, '900 –: Kimora (Places/Cities)');
  assert.deepEqual((await tool(key, 'find_loose_ends')).json.missingPages, [{ name: 'Old Tom', from: ['The Fall'] }]);

  await tool(key, 'edit_page', { page: 'Kimora', edits: [{ old_text: 'A harbour.', new_text: 'A great harbour.' }] });
  await tool(key, 'set_metadata', { page: 'Kimora', values: { kind: 'city' } });
  assert.equal((await tool(key, 'list_pages', { key: 'kind', value: 'City' })).json.length, 1);
  assert.match((await tool(key, 'get_page', { page: 'Kimora' })).json.content, /kind: city\n---\n\nA great harbour/);
  assert.deepEqual((await tool(key, 'rename_page', { page: 'Kimora', name: 'Kimora City' })).json.linksUpdatedOn.sort(), ['Ann', 'The Fall']);
  assert.match((await tool(key, 'get_page', { page: 'Kimora Cit' })).text, /Did you mean: Kimora City/);
  assert.equal((await tool(key, 'update_page', { page: 'Ann', content: 'x' })).error, true);
  await tool(key, 'set_folder', { folder: 'Places', icon: '🗺️' });
  assert.match((await tool(key, 'get_overview')).text, /- 🗺️ Places\/\n {2}- Cities\/\n {4}- Kimora City \(900 –\)/);
  assert.deepEqual((await tool(key, 'set_order', { names: ['Places', 'events/'] })).json, ['Places/', 'Events/', 'People/']);
  assert.match((await tool(key, 'get_overview')).text, /Places[^]*Events[^]*People/);
  assert.deepEqual((await tool(key, 'list_pages')).json.map((p: { name: string }) => p.name), ['Kimora City', 'The Fall', 'Ann']);
  assert.equal((await tool(key, 'set_order', { names: ['Ann'] })).error, true);
  const d = (await tool(key, 'delete_page', { page: 'Ann' })).json;
  assert.deepEqual((await tool(key, 'restore_deleted', { deletionId: d.id })).json.restored, ['Ann']);
});

test('lenses: one lens of a page and the pages around it', async () => {
  const { tool, rpc, admin, w, editor: { key } } = await setup();
  const lenses = [{ id: 'Mechanics', colour: 'blue', note: 'Exact words.' }, { id: 'art', colour: 'green', sidebar: false }];
  assert.deepEqual((await admin('PUT', `/worlds/${w.id}`, { lenses })).body.lenses, [{ id: 'mechanics', colour: 'blue', note: 'Exact words.', sidebar: true }, { id: 'art', colour: 'green', sidebar: false }]);
  for (const bad of [[{ id: 'story', colour: 'blue' }], [{ id: 'a b!', colour: 'blue' }], [{ id: 'a', colour: 'red' }], [lenses[1], lenses[1]]]) assert.equal((await admin('PUT', `/worlds/${w.id}`, { lenses: bad })).status, 400);
  assert.match((await rpc(key, 'initialize', {})).body.result.instructions, /- mechanics \(Mechanics\): Exact words\./);
  await tool(key, 'create_pages', { pages: [
    { name: 'Meteorites', content: 'They fall.\n\n:::art\nMatte.\n:::\n\nThey hum near [Golems].\n\n:::art\nNo glow.\n\nNever.\n:::' },
    { name: 'Golems', content: '---\nwithout: [art]\n---\n\nThey rise.\n\n:::mechanics\nTransform it.\n:::' },
    { name: 'Hunters', content: 'They look for [Meteorites].' },
  ] });
  assert.equal((await tool(key, 'get_lens', { page: 'meteorites', lens: 'Art' })).text,
    '<art page="Meteorites" number="1">\nMatte.\n</art>\n\n<art page="Meteorites" number="2">\nNo glow.\n\nNever.\n</art>\n\nGolems: has no art, on purpose\nHunters: no art written yet');
  assert.equal((await tool(key, 'get_lens', { page: 'Meteorites', lens: 'story', depth: 0 })).text, '<story page="Meteorites">\nThey fall.\n\nThey hum near [Golems].\n</story>');
  assert.match((await tool(key, 'get_lens', { page: 'Meteorites', lens: 'atr' })).text, /no lens called atr.*story, mechanics, art/);
  const page = (await tool(key, 'get_page', { page: 'Golems' })).json;
  assert.deepEqual(page.lenses, { mechanics: 'written', art: 'not needed' });
  assert.match(page.content, /:::mechanics\nTransform it/);
  assert.deepEqual((await tool(key, 'find_loose_ends')).json.missingLenses, { mechanics: ['Hunters', 'Meteorites'], art: ['Hunters'] });
  assert.match((await tool(key, 'edit_page', { page: 'Hunters', edits: [{ old_text: 'They', new_text: ':::atr\nx\n:::\n\nThey' }] })).json.warning, /no lens called atr/);
  assert.equal((await tool(key, 'set_metadata', { page: 'Golems', values: { without: null } })).json.warning, undefined);
  await admin('PUT', `/worlds/${w.id}`, { name: 'Kimora' });
  assert.equal((await admin('GET', `/worlds/${w.id}`)).body.world.lenses.length, 2);
});

test('images and map pins', async () => {
  const { tool, editor: { key } } = await setup();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4)]).toString('base64');
  assert.match((await tool(key, 'add_image', { name: 'Harbour map', mimeType: 'image/png', data: png })).text, /image:harbour-map\.png/);
  assert.deepEqual((await tool(key, 'get_image', { name: 'harbour-map.png' })).content, [{ type: 'image', data: png, mimeType: 'image/png' }]);
  await tool(key, 'create_pages', { pages: [{ name: 'Docks', content: '![Map](image:harbour-map.png)' }] });
  await tool(key, 'create_map', { name: 'Harbour', image: 'harbour-map.png' });
  const [pin] = (await tool(key, 'set_pins', { map: 'harbour', pins: [{ x: 10, y: 20, page: 'docks' }, { x: 1, y: 1, label: 'Wreck' }] })).json;
  const moved = (await tool(key, 'set_pins', { map: 'harbour', pins: [{ id: pin.id, x: 50, y: 20 }] })).json;
  assert.equal(moved.length, 2);
  assert.deepEqual((await tool(key, 'get_maps')).json[0].pins[0], { id: pin.id, x: 50, y: 20, page: 'Docks' });
  assert.equal((await tool(key, 'set_pins', { map: 'harbour', pins: [{ x: 101, y: 0, label: 'x' }] })).error, true);
});
