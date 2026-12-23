import { Access } from '../access.ts';
import { WorldService } from '../service.ts';
import type { Files } from '../store/files.ts';
import type { Store } from '../store/store.ts';

/** A small made-up world to try things with on a local run. */
const PAGES: [name: string, folder: string, content: string][] = [
  ['The Quiet Age', 'Eras', '---\nstart: -400\nend: 212\n---\n\nThe centuries before the [Lantern Flood], when the [Saltmarch] was still dry land and [Verrin Hold] was a shepherds\' camp.\n'],
  ['The Lantern Age', 'Eras', '---\nstart: 212\nend: 655\n---\n\nIt began with the [Lantern Flood]. Every town on the [Saltmarch] learned to live on the water, and the [Lampwrights] grew powerful.\n'],
  ['The Age of Embers', 'Eras', '---\nstart: 655\n---\n\nThe present age. The lamps are going out, and nobody agrees on why.\n'],
  ['Lantern Flood', 'Events', '---\nyear: 212\nwithout: [mechanics]\n---\n\nIn one night the sea came in and stayed. The people of [Verrin Hold] hung lanterns on the roofs so that boats could find the living.\n\n> Count the lights. That is how many we are.\n>\n> *[Osha Verrin|Osha], on the first night*\n'],
  ['Siege of Verrin Hold', 'Events', '---\nstart: 598\nend: 601\n---\n\nThree winters. The [Reed Court] closed every channel to [Verrin Hold], until [Tamsin Oake] walked across the ice.\n'],
  ['Night of the Dark Lamps', 'Events', '---\nyear: 655\n---\n\nAll the lamps in [Verrin Hold] went out at once. [Tamsin Oake] was [The Last Lamp|the last to see one burn].\n'],
  ['Verrin Hold', 'Places/Towns', '---\nstart: 140\nkind: town\nruled by: "[Lampwrights]"\npeople: 9000\n---\n\nThe largest town on the [Saltmarch], built on the roofs of the town below it.\n\n:::art\nTarred wood and salt-white stone. Every window has a lamp in it.\n:::\n\n## Districts\n\n| District | Known for |\n|---|---|\n| The Ridge | The oldest roofs, and the oldest families |\n| Low Lights | Boats, eels, and people who ask no questions |\n| The Works | The [Lampwrights] and their furnaces |\n\n## Customs\n\n- Every house keeps one lamp burning for a stranger.\n- Nobody whistles after dark.\n- Children learn to swim before they learn to walk.\n\n:::mechanics\nWhen a lamp goes out, its keeper draws a card.\n\nOnly once each turn.\n:::\n\n:::art\nThe [Lampwrights] wear leather aprons, black from soot.\n:::\n'],
  ['Hollow Reed', 'Places/Towns', '---\nstart: 230\nkind: town\nruled by: "[Reed Court]"\n---\n\nA floating town that moves with the seasons. Home of the [Reed Court].\n\n:::flavour\nNobody here remembers dry land.\n:::\n'],
  ['Saltmarch', 'Places', 'A drowned plain, a week across by boat. [Verrin Hold] and [Hollow Reed] are its only real towns.\n'],
  ['Osha Verrin', 'People', '---\nstart: 180\nend: 251\n---\n\nShepherd, then the first keeper of [Verrin Hold]. She lit the first lantern of the [Lantern Flood].\n'],
  ['Tamsin Oake', 'People', '---\nstart: 571\nend: 660\n---\n\nA lamp thief who ended the [Siege of Verrin Hold], and was made a member of the [Lampwrights] as punishment.\n\n1. Stole her first lamp at nine.\n2. Crossed the ice at twenty-nine.\n3. Never spoke about the [Night of the Dark Lamps].\n'],
  ['Lampwrights', 'Factions', '---\nstart: 219\nseat: "[Verrin Hold]"\n---\n\nThe guild that makes and tends the lamps. Rivals of the [Reed Court] since before anyone can remember.\n'],
  ['Reed Court', 'Factions', '---\nstart: 260\nend: 640\nseat: "[Hollow Reed]"\n---\n\nEleven families who claimed every channel in the [Saltmarch].\n'],
];
const ICONS: Record<string, string> = { Eras: '⏳', Events: '⚡', Places: '🗺️', People: '👤', Factions: '⚔️' };

export async function seed(store: Store, files: Files) {
  const access = new Access(store);
  const w = await access.createWorld({ name: 'The Saltmarch', icon: '🏮', description: 'A drowned plain where every town lives by lamplight, and the lamps are going out.', lenses: [
    { id: 'mechanics', colour: 'blue', note: 'Exact rules text. Copy it, never reword it.', sidebar: true }, { id: 'art', colour: 'green', note: 'What it looks like. Input for an art prompt.', sidebar: true },
  ] });
  const s = new WorldService(store, files, w.id, 'admin@example.com', 'editor');
  for (const [name, folder, content] of PAGES) await s.createPage({ name, content, folderId: await s.ensureFolder(folder) });
  for (const f of (await s.view()).foldersIn(null)) await s.updateFolder(f.id, { icon: ICONS[f.name] });
  const empty = await access.createWorld({ name: 'Unwritten World' });
  await access.setRoles('editor@example.com', { [w.id]: 'editor', [empty.id]: 'viewer' });
  await access.setRoles('viewer@example.com', { [w.id]: 'viewer' });
}
