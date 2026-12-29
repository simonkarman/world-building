# Components

A section of the world building tool for things that get made from the world: cards, tokens, counters, or parts of another game. It is a table first. Writing the story stays the main purpose of the app.

Decided with Simon on 29 December 2026. Not built yet.

## Why

- The card table lives in one document that can't be filtered and that other AI tools can't reach.
- A row should link to the real story pages.
- Nothing in the code knows about Magic. Each collection defines its own columns.

## Words

- **Collection:** a folder marked as components, such as Cards. It holds rows, not subfolders.
- **Row:** one component. Under the hood it is a page, so it has text, links, lenses, history, undo and backups.
- **Column:** a property that the collection knows about.
- **Idea page:** a normal page inside a collection, for thinking something through before it goes on rows.

## Rows

- A row needs only a number, unique in its collection. The tool gives the next free number when none is given.
- The name is optional and unique within the collection. Without one, the row shows as #158.
- Renaming is normal. Every link to the row is updated.
- Any cell may be empty. An empty cell or a missing name never blocks saving.
- A cell has four states: a value, not filled in yet (a quiet dash), open on purpose, and not needed.

## Columns

- Set on a settings page per collection. The table itself has no button to add one.
- Each column has a label, a kind (text with links, one choice, several choices, number, link to pages, web address), its choices, an order, and whether it is locked.
- A column has a fixed id. Changing its label or place changes no rows.
- A new column starts empty on every row.
- Properties that are not a column never show in the table. The settings page lists them with how many rows use them, and a button to turn one into a column.
- Removing a column keeps its values. They become such a property again.

### Locked columns

- The server refuses every change to a locked column: from the table, the row's page, its front matter, a restored version, and every AI tool. The message names the column.
- Restoring an older version keeps the current values of locked columns.
- A new row may set them once, when it is created.
- Only a person can lock or unlock, on the settings page. There is no AI tool for it.

## Links

- Pages keep their name: `[Brannock]`.
- Components use their collection: `[Cards/Brannock]`, or `[Cards/158]`. The number keeps working after the row gets a name.
- Any page may link to a component.
- A story page shows the components that link to it as a separate group in its links panel. Nothing is stored on the story page.
- Page names can't contain `/` any more.

## Idea pages

- A page in a collection with the property `idea: true`. It opens and reads as a normal page and never shows as a row.
- The collection lists its idea pages in a small menu above the table.
- An AI spreads the content over the rows together with the user, and asks when more than one row fits.

## Screens

### Components

- One link at the bottom of the sidebar, beside Timeline, Graph and Maps. It opens an overview of the collections.
- Collections and rows stay out of the story tree, the graph, the timeline and the loose ends.

### Table

- Grouped by a column of choice. "None" gives one flat table. The grouping is saved for the collection.
- Filters sit in the column headers. While a filter is on, a line above the table says how many rows are shown and clears it.
- Above the table: group by, ideas, distributions, table or gallery, settings. No images in the table.
- On a computer: click a cell to change it. Click the number to open the row in a panel at the side, with a link to its page.
- On a phone: no editing in cells and no panel. Tapping a row opens its page, where everything can be changed. Filters are behind one button.
- Every row has a chat button that is always visible.

### Row page

- A page like any other, with all columns, the text, and the card image large.

### Gallery

- The same rows, filters and grouping as images. A row without an image shows a plain frame with its number, name and main facts.

### Distributions

- A panel at the side. It always counts the rows that the filter shows, and says how many have no value.
- Charts can be added, removed and dragged into order. One chart per column.
- The choice of charts is saved on the collection, so everyone sees the same ones everywhere in it.
- Targets are not part of the first version.

## Chat about a row

- The button opens a small menu: open in Claude, or copy the prompt.
- Each collection has a short instruction, written on its settings page: what these components are and how to work on them. It goes into every prompt, and AI tools get it when they read the collection.
- The prompt holds, in this order:
  1. the collection's instruction;
  2. which row it is;
  3. whether this is a new design or one that exists, with its Kindred Paths ids;
  4. the request to read the row and the pages it links to with the World Building tools before anything else.

## Kindred Paths

- The Kindred Paths collection owns the finished card. This tool owns the intent and never stores the card's JSON.
- A row holds zero or more Kindred Paths card ids. The first is the current version, the rest are alternates.
- The addresses are patterns on the collection, so a change of host is one setting:
  - page: `https://simonkarman.github.io/kindred-paths-collection/card/{id}/`
  - image: `https://simonkarman.github.io/kindred-paths-collection/renders/{id}-{face}.png`
- That site is public and is updated by running its publish workflow by hand.

## AI tools

- Read a collection: instruction, columns with their choices and locks, idea pages.
- Read rows: filter on any column, choose columns, group and count.
- Add or change up to 100 rows in one call, with a result per row.
- The existing page tools work on rows too, and follow the same rules.

## Notes for the build

- `Folder` gets an optional `collection` with the columns, instruction, grouping, charts and address patterns. It is stored with the folder.
- A row is a `Page` with a `number`. Values are front matter under the column id, so links, history and backups work as they do now.
- `WorldView` splits story pages and rows in one place. Everything that walks `data.pages` today has to say which of the two it means.
- Names are claimed per collection in DynamoDB, next to the claims for page names. Numbers are claimed the same way.
- The lock is checked in `savePage`, because every change to a page's text passes there.
- The app reads the whole world every 30 seconds. Measure this with 269 more pages, and only send it when something changed if it gets slow.

## Later

- Showing players a part of the world. The server has to leave hidden pages and rows out, because a viewer now receives the properties of every page.
- Targets in distributions.
- The table view for normal story folders.
