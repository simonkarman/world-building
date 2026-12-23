# world-building

A wiki for made-up worlds: Markdown pages that link to each other, with a timeline, a graph and maps.
People write in the web app; AI (Claude, Claude Code, Codex) reads and writes through MCP.

Live at https://world-building.aws.karman.dev. Built like [tracker](https://github.com/simonkarman/tracker).

## Writing

- `[Page Name]` links to a page, anywhere in the world. `[Page Name|other words]` shows other words.
  Capitals don't matter, and two pages can't have the same name. Renaming a page updates the links to it.
- A link to a page that doesn't exist yet is dashed. Click it to write that page.
- `![caption](image:name.png)` shows an image. Paste or drop one in the editor to add it.
- Lenses look at the same subject in another way, such as mechanics or art. Their notes stand in the text,
  each on lines of its own from `:::art` to `:::`. Everything else is the story. An admin sets up the lenses
  of a world in Settings > Lenses: colour, how an AI should treat it, and whether the sidebar shows which
  pages have it. A lens that is not set up works too, in grey. `without: [art]` in the front matter says that
  a page is not meant to have one.
- Properties are front matter: free form, with three names that mean something. `year` is one moment;
  `start` with an optional `end` is a period. They are whole numbers and can be negative. Pages with
  years are on the timeline. A value can hold a link too: `ruler: "[Page Name]"`.

- With no tab open, the app shows the first page of the world.
- Drag pages and folders in the sidebar into any order. Everyone sees that order, and so does AI.
- A click opens a page in the tab you are in; while you are writing it opens a new one. `Ctrl/Cmd` click
  or the middle button always opens a new tab.

Keys: `Ctrl/Cmd K` go to a page, `E` edit, `Ctrl/Cmd Enter` done.

## Run it on your computer

```sh
npm ci
npm run local    # http://localhost:5173, with a sample world
```

No AWS and no sign-in; everything is kept in `.local/`. MCP works too, at `http://localhost:5173/mcp`.
Add `?as=editor@example.com`, `viewer@`, `nobody@` or `admin@` to the address to be someone else.

```sh
npm test          # core and backend tests (no AWS needed)
npm run typecheck
npm run synth     # cdk synth
```

## Layout

| Path | What |
|---|---|
| `packages/core` | Data model, links and front matter, and what can be worked out from them (backlinks, timeline, loose ends). Used by the Lambdas and the web app. |
| `packages/backend` | The world service (`src/service.ts`), access (`src/access.ts`), web API (`src/api`), MCP server (`src/mcp`), backups, and the local server. |
| `packages/web` | The web app (Vite, no framework). |
| `infra` | CDK app with three stacks: `world-building-certificate` (us-east-1), `world-building` (eu-west-1) and `world-building-github` (the deploy role). |
| `scripts` | `local.ts`, `deploy.sh`, and `first-setup.sh`. |

## Architecture

```
world-building.aws.karman.dev -> CloudFront
  /         -> S3 world-building-web-<account> (web app)
  /api/*    -> HTTP API -> Lambda world-building-api   (Cognito JWT, user pool world-building-users)
  /mcp      -> HTTP API -> Lambda world-building-mcp   (MCP key: Authorization: Bearer wb_…)
both Lambdas -> DynamoDB world-building-data            (names, folders, links, years, history, roles)
             -> S3 world-building-content-<account>     (texts and images)
every night 02:00 UTC: Lambda world-building-backup
  -> s3://world-building-backups-<account>/world-building-data/<yyyy-mm-dd>.json.gz (kept 365 days)
```

### Files and versions

```
worlds/<world id>/pages/<page id>/<time>-<random>.md
worlds/<world id>/images/<image id>.<ext>
```

A file is written once and never changed. Every save makes a new file, and the page's record in DynamoDB
moves to it. Keys hold ids and not names, so renaming or moving a page touches no file of its own.

The history of a page is a list of these files. Edits by the same person within two minutes of the first
become one entry: the newest file stays and the one before it is removed, unless a backup may point to it.

### Backups

A backup is the whole table as one gzipped file. It holds references to texts and images, not the files
themselves. That works because files never change and stay after an edit or a delete. S3 versioning on the
content bucket keeps a file for a year if something removes it by mistake.

Settings > Backups restores one world: its pages, folders, history, images and maps. People, MCP keys and
other worlds stay as they are. A restore first makes a `-before-restore` backup, so it can be undone.
For a copy that stands on its own, use Settings > Export (zip or PDF).

Deleted pages and folders can also be put back for 48 hours, from Settings > Deleted.

## Who can do what

| | Viewer | Editor | Admin |
|---|---|---|---|
| Read, export | their worlds | their worlds | every world |
| Write pages, folders, maps | | their worlds | every world |
| Worlds, people, MCP keys, backups | | | yes |

Roles are per world and in DynamoDB, so a change works at once. Admins are the Cognito group `admins`;
taking that away works when their sign-in refreshes, within an hour.

## MCP

An admin makes keys in Settings > MCP. A key belongs to one world and is a viewer or an editor there. The
server never mentions worlds: a client only knows the one its key opens. Keys are stored as a SHA-256 hash.

| Role | Tools |
|---|---|
| Viewer | `get_overview`, `list_pages`, `get_page`, `get_linked_pages`, `get_lens`, `get_timeline`, `find_loose_ends`, `get_page_history`, `list_images`, `get_image`, `get_maps` |
| Editor | also `create_pages`, `edit_page`, `update_page`, `set_metadata`, `rename_page`, `move_page`, `restore_version`, `set_folder`, `set_order`, `delete_page`, `delete_folder`, `list_deleted`, `restore_deleted`, `add_image`, `create_map`, `set_pins` |

`get_linked_pages` is the spider web: a page with everything up to three links away, nearest first.

`get_lens` gives only one lens, or only the story, of a page and the pages around it.

```sh
claude mcp add --transport http my-world https://world-building.aws.karman.dev/mcp --header "Authorization: Bearer $KEY"
```

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`: first the tests, then the deploy.

Once, before the first deploy (needs the AWS CLI, the GitHub CLI and a bootstrapped CDK in both regions):

```sh
AWS_PROFILE=simonkarman ./scripts/first-setup.sh you@example.com
```

It makes the deploy role, runs the workflow, and creates your admin login. Invite others from Settings > People.
