import type { Role, World } from './model.ts';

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
    'Images: show one with ![caption](image:file-name.png), using a name from list_images.',
    role === 'editor'
      ? 'Your changes are live at once. Prefer edit_page over update_page for small changes. Ask the owner before you delete anything or rewrite text they wrote.'
      : 'You can only read this world.',
    world.instructions && `Instructions from the owner of this world:\n${world.instructions}`,
  ].filter(Boolean).join('\n\n');
}
