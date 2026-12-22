const SV = (p: string) => `<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

export const IC = {
  closeAll: SV('<path d="M2.5 5.5v6.800c0 .7.5 1.2 1.2 1.200h6.8"/><rect x="5" y="2.5" width="8.5" height="8.5" rx="1.3"/><path d="M7.5 5l3.5 3.500M11 5 7.5 8.5"/>'),
  chev: SV('<path d="M6 3.5 10.5 8 6 12.5"/>'),
  plus: SV('<path d="M8 3v10M3 8h10"/>'),
  x: SV('<path d="M4.5 4.500l7 7M11.5 4.500l-7 7"/>'),
  dots: SV('<g fill="currentColor"><circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/></g>'),
  search: SV('<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>'),
  edit: SV('<path d="M10.5 3.200l2.3 2.300L6 12.300l-3 .7.7-3z"/>'),
  check: SV('<path d="M3.5 8.5 6.5 11.5 12.5 4.8"/>'),
  link: SV('<path d="M6.8 9.200a2.5 2.5 0 0 0 3.6 0l2-2a2.5 2.5 0 0 0-3.6-3.600l-.8.8"/><path d="M9.2 6.800a2.5 2.5 0 0 0-3.6 0l-2 2a2.5 2.5 0 0 0 3.6 3.600l.8-.8"/>'),
  props: SV('<path d="M2.5 4.500h6M12 4.500h1.500M2.5 11.500H4M7.5 11.500h6"/><circle cx="10.2" cy="4.5" r="1.7"/><circle cx="5.7" cy="11.5" r="1.7"/>'),
  history: SV('<path d="M3 8a5 5 0 1 0 1.5-3.500L3 6"/><path d="M3 2.800V6h3.200M8 5.500V8l1.8 1.2"/>'),
  timeline: SV('<path d="M2.5 4h6M5.5 8h8M3.5 12h5"/>'),
  graph: SV('<circle cx="4" cy="5" r="1.8"/><circle cx="12" cy="4" r="1.5"/><circle cx="8.5" cy="12" r="1.8"/><path d="M5.8 4.8 10.5 4.200M4.9 6.600l2.7 3.800M11.4 5.4 9.2 10.3"/>'),
  map: SV('<path d="M2.5 4.2 6 2.800l4 1.4 3.5-1.400v9L10 13.200l-4-1.4-3.5 1.400zM6 2.800v9M10 4.200v9"/>'),
  // Gear after Lucide's "settings" (ISC licence), drawn on a 24 grid.
  gear: SV('<g transform="scale(.6667)" stroke-width="2.25"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></g>'),
  sidebar: SV('<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M6.5 3v10"/>'),
  switch: SV('<path d="M5 6.2 8 3.200l3 3M5 9.800l3 3 3-3"/>'),
  folder: SV('<path d="M2.5 12V4.300c0-.4.3-.8.8-.8h3l1.4 1.700h5c.5 0 .8.3.8.800v6c0 .5-.3.8-.8.800H3.300a.8.8 0 0 1-.8-.8z"/>'),
  user: SV('<circle cx="8" cy="5.5" r="2.5"/><path d="M3.2 13c.6-2.5 2.5-3.7 4.8-3.700s4.2 1.2 4.8 3.7"/>'),
  copy: SV('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.500V4A1.5 1.5 0 0 0 9 2.500H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.500h1.5"/>'),
  minus: SV('<path d="M3 8h10"/>'),
  fit: SV('<path d="M2.5 6V3.500c0-.6.4-1 1-1H6M10 2.500h2.500c.6 0 1 .4 1 1V6M13.5 10v2.500c0 .6-.4 1-1 1H10M6 13.500H3.500c-.6 0-1-.4-1-1V10"/>'),
  pin: SV('<path d="M8 14s4.5-4 4.5-7.500a4.5 4.5 0 0 0-9 0C3.5 10 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.5"/>'),
};
