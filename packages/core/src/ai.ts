import { lensName } from './lenses.ts';
import type { Lens, Role, World } from './model.ts';

function lenses(list: Lens[]): string {
  if (!list.length) return '';
  return [
    `Lenses: the plain text of a page is its story. Notes about the same subject through another lens stand between a line ":::${list[0].id}" and a line ":::". The lenses of this world:`,
    ...list.map((l) => `- ${l.id} (${lensName(l.id)})${l.note ? `: ${l.note}` : ''}`),
    'get_page gives a page with all its lenses. get_lens gives only one lens, or only the story, of a page and the pages around it. The notes of one lens are read without the story, so together they must make sense on their own and name what they are about.',
    'When a page is not meant to have a lens, its front matter says so: without: [' + list[0].id + ']. A lens that is simply missing still has to be written; find_loose_ends lists those.',
  ].join('\n');
}

/** What every AI client is told when it connects. */
export function serverInstructions(world: World, role: Role): string {
  return [
    `This server holds one fictional world, "${world.name}", as a wiki of Markdown pages in folders.`,
    world.description && `About the world: ${world.description}`,
    'Start with get_overview. Before you write about something, read what is already there with get_linked_pages, so new text fits the world.',
    'Links: write [Page Name] to link to a page, or [Page Name|other words] to show other words. Page names are unique in the whole world, so never add a path. A link to a page that does not exist yet is fine; it marks something to write later.',
    'Years: a page can have "year: 1204" for one moment, or "start: 1200" with an optional "end: 1250" for a period, in its front matter. Years are whole numbers and can be negative. These pages appear on the timeline.',
    'Front matter is free form YAML; add other keys when they help. Quote a value that has a link in it: ruler: "[Page Name]". The page name is the title, so do not repeat it as a heading.',
    'Order: folders and pages come in the order people gave them. It can mean something, such as the order of a story.',
    lenses(world.lenses ?? []),
    'Images: show one with ![caption](image:file-name.png), using a name from list_images.',
    role === 'editor'
      ? 'Your changes are live at once. Prefer edit_page over update_page for small changes. Ask the owner before you delete anything or rewrite text they wrote.'
      : 'You can only read this world.',
    world.instructions && `Instructions from the owner of this world:\n${world.instructions}`,
  ].filter(Boolean).join('\n\n');
}
