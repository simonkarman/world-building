import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { Forbidden, NotFound, UserError, VersionConflict, type Person, type Pin, type Role } from '@world-building/core';
import { Access, checkEmail } from '../access.ts';
import { Backups } from '../backup/backups.ts';
import { ADMINS, CognitoPeople, type People } from '../people.ts';
import { WorldService } from '../service.ts';
import { DynamoStore } from '../store/dynamo.ts';
import { S3Files, type Files } from '../store/files.ts';
import type { Store } from '../store/store.ts';

/**
 * The web app's API. API Gateway has already checked the person's Cognito id token before this runs.
 * Everyone can use the worlds they were added to; the routes marked * are for admins.
 *
 *   GET    /api/me                                      who you are and your worlds
 *   POST * /api/worlds                                  { name, icon?, description?, instructions?, lenses? }
 *   PUT  * /api/worlds/{w}                              the same fields
 *   GET    /api/worlds/{w}                              everything except the text of its pages
 *   POST   /api/worlds/{w}/pages                        { name, folderId?, content? }
 *   GET    /api/worlds/{w}/pages/{p}                    { page, content }
 *   PUT    /api/worlds/{w}/pages/{p}                    { content, expectedVersion }
 *   PATCH  /api/worlds/{w}/pages/{p}                    { name } or { folderId }
 *   DELETE /api/worlds/{w}/pages/{p}
 *   GET    /api/worlds/{w}/pages/{p}/versions
 *   GET    /api/worlds/{w}/pages/{p}/versions/{v}       { content }
 *   POST   /api/worlds/{w}/pages/{p}/versions/{v}/restore
 *   POST   /api/worlds/{w}/folders                      { name, parentId?, icon? }
 *   PATCH  /api/worlds/{w}/folders/{f}                  { name?, parentId?, icon? }
 *   DELETE /api/worlds/{w}/folders/{f}                  with everything in it
 *   PUT    /api/worlds/{w}/order                        { folderId, ids } the order in a folder; no ids: by name
 *   GET    /api/worlds/{w}/deleted                      deletions from the last 48 hours
 *   POST   /api/worlds/{w}/deleted/{d}/restore
 *   GET    /api/worlds/{w}/images                       a link to each image, for an hour
 *   POST   /api/worlds/{w}/images                       { type, size } -> { id, uploadUrl }
 *   PUT    /api/worlds/{w}/images/{i}                   { name, type } once it is uploaded
 *   POST   /api/worlds/{w}/maps                         { name, imageId }
 *   PATCH  /api/worlds/{w}/maps/{m}                     { name?, pins?, expectedVersion? }
 *   DELETE /api/worlds/{w}/maps/{m}
 *   GET  * /api/worlds/{w}/keys                         MCP keys
 *   POST * /api/worlds/{w}/keys                         { name, role } -> the key, shown once
 *   DELETE * /api/worlds/{w}/keys/{k}
 *   POST * /api/worlds/{w}/restore                      { backup }
 *   GET  * /api/people
 *   POST * /api/people                                  { email } -> sends an invite
 *   PUT  * /api/people/{email}                          { admin?, worlds?: { [world]: role } }
 *   POST * /api/people/{email}/resend
 *   DELETE * /api/people/{email}
 *   GET  * /api/backups      POST * /api/backups        DELETE * /api/backups/{name}
 */
type Res = APIGatewayProxyStructuredResultV2;
const json = (statusCode: number, body: unknown): Res => ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export interface Deps { store: Store; files: Files; people: People; backups: Backups }

const IDS = new Set(['worlds', 'pages', 'versions', 'folders', 'deleted', 'images', 'maps', 'keys', 'people', 'backups']);

/** API Gateway passes a list claim as text: "[admins other]". */
const groupsOf = (claim: unknown) => (Array.isArray(claim) ? claim.map(String) : String(claim ?? '').replace(/^\[|\]$/g, '').split(/[\s,]+/)).filter(Boolean);

export function createHandler(getDeps: () => Deps) {
  return async (event: APIGatewayProxyEventV2): Promise<Res> => {
    const { store, files, people, backups } = getDeps();
    const method = event.requestContext.http.method;
    try {
      let parts: string[], body: Record<string, unknown> = {};
      try { parts = event.rawPath.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new UserError('Bad address.'); }
      if (event.body) {
        try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body); } catch { throw new UserError('Body is not valid JSON.'); }
        if (!body || typeof body !== 'object') throw new UserError('Body must be a JSON object.');
      }
      const claims = (event.requestContext as { authorizer?: { jwt?: { claims?: Record<string, unknown> } } }).authorizer?.jwt?.claims;
      if (typeof claims?.email !== 'string') throw new Forbidden('Your sign-in has no email address.');
      const email = claims.email.toLowerCase(), admin = groupsOf(claims['cognito:groups']).includes(ADMINS);
      const access = new Access(store);
      const mustAdmin = () => { if (!admin) throw new Forbidden('Only an admin can do this.'); };
      const route = `${method} /${parts.map((p, i) => (i % 2 === 1 && IDS.has(parts[i - 1]) ? ':id' : p)).join('/')}`;

      if (route.includes('/people') || route.includes('/backups')) mustAdmin();
      switch (route) {
        case 'GET /me': return json(200, { email, admin, worlds: await access.worldsOf(email, admin) });
        case 'POST /worlds': mustAdmin(); return json(201, await access.createWorld(body));
        case 'PUT /worlds/:id': mustAdmin(); return json(200, await access.updateWorld(parts[1], body));

        case 'GET /people': {
          const [logins, roles] = await Promise.all([people.list(), access.roles()]);
          return json(200, logins.map((p): Person => ({ ...p, worlds: roles.get(p.email) ?? {} })));
        }
        case 'POST /people': await people.invite(checkEmail(body.email)); return json(201, {});
        case 'POST /people/:id/resend': await people.resend(checkEmail(parts[1])); return json(200, {});
        case 'PUT /people/:id': {
          const who = checkEmail(parts[1]);
          if (!(await people.list()).some((p) => p.email === who)) throw new NotFound(`${who} is not invited.`);
          if (typeof body.admin === 'boolean') {
            if (who === email && !body.admin) throw new UserError('You can\'t stop being an admin yourself. Ask another admin.');
            await people.setAdmin(who, body.admin);
          }
          if (body.worlds && typeof body.worlds === 'object') await access.setRoles(who, body.worlds as Record<string, unknown>);
          return json(200, {});
        }
        case 'DELETE /people/:id': {
          const who = checkEmail(parts[1]);
          if (who === email) throw new UserError('You can\'t remove yourself.');
          await access.setRoles(who, {});
          await people.remove(who);
          return json(200, {});
        }

        case 'GET /backups': return json(200, await backups.list());
        case 'POST /backups': return json(201, await backups.create('manual'));
        case 'DELETE /backups/:id': await backups.remove(parts[1]); return json(200, {});
      }

      if (parts[0] !== 'worlds' || !parts[1]) throw new NotFound(`No route ${method} ${event.rawPath}`);
      const [, w, , id, , sub] = parts;
      const role: Role = await access.roleIn(w, email, admin);
      const svc = new WorldService(store, files, w, email, role);
      const inWorld = route.replace('/worlds/:id', '');
      if (inWorld.includes('/keys') || inWorld === 'POST /restore') { mustAdmin(); await svc.world(); }
      switch (inWorld) {
        case 'GET ': return json(200, await svc.load());
        case 'POST /pages': return json(201, await svc.createPage({ name: body.name as string, folderId: body.folderId as string | null, content: text(body.content ?? '') }));
        case 'GET /pages/:id': { const page = await svc.page(id); return json(200, { page, content: await svc.content(page) }); }
        case 'PUT /pages/:id': return json(200, await svc.savePage(id, text(body.content), Number(body.expectedVersion)));
        case 'PATCH /pages/:id': return json(200, body.name !== undefined ? await svc.renamePage(id, body.name as string) : { page: await svc.movePage(id, (body.folderId as string | null) ?? null), updated: [] });
        case 'DELETE /pages/:id': return json(200, await svc.deletePage(id));
        case 'GET /pages/:id/versions': return json(200, await svc.history(id));
        case 'GET /pages/:id/versions/:id': return json(200, { content: await svc.versionContent(id, sub) });
        case 'POST /pages/:id/versions/:id/restore': return json(200, await svc.restoreVersion(id, sub));
        case 'POST /folders': return json(201, await svc.createFolder(body.name as string, (body.parentId as string | null) ?? null, body.icon as string | undefined));
        case 'PATCH /folders/:id': return json(200, await svc.updateFolder(id, body));
        case 'DELETE /folders/:id': return json(200, await svc.deleteFolder(id));
        case 'PUT /order': return json(200, await svc.setOrder((body.folderId as string | null) ?? null, body.ids));
        case 'GET /deleted': return json(200, await svc.listDeleted());
        case 'POST /deleted/:id/restore': return json(200, await svc.restoreDeleted(id));
        case 'GET /images': return json(200, await svc.imageUrls());
        case 'POST /images': return json(201, await svc.startImage(String(body.type), Number(body.size)));
        case 'PUT /images/:id': return json(200, await svc.finishImage(id, String(body.name ?? ''), String(body.type)));
        case 'POST /maps': return json(201, await svc.createMap(body.name as string, String(body.imageId)));
        case 'PATCH /maps/:id': return json(200, await svc.updateMap(id, { name: body.name as string | undefined, pins: body.pins as Pin[] | undefined }, body.expectedVersion as number | undefined));
        case 'DELETE /maps/:id': await svc.deleteMap(id); return json(200, {});
        case 'GET /keys': return json(200, await access.keys(w));
        case 'POST /keys': return json(201, await access.createKey(w, body.name, body.role, email));
        case 'DELETE /keys/:id': await access.revokeKey(w, id); return json(200, {});
        case 'POST /restore': return json(200, await backups.restore(String(body.backup), w));
        default: throw new NotFound(`No route ${method} ${event.rawPath}`);
      }
    } catch (e) {
      if (e instanceof VersionConflict) return json(409, { error: e.message });
      if (e instanceof NotFound) return json(404, { error: e.message });
      if (e instanceof Forbidden) return json(403, { error: e.message });
      if (e instanceof UserError) return json(400, { error: e.message });
      console.error(e);
      return json(500, { error: 'Something went wrong. Try again.' });
    }
  };
}
const text = (v: unknown) => { if (typeof v !== 'string') throw new UserError('content must be text.'); return v; };

let deps: Deps | undefined;
export const handler = createHandler(() => {
  if (deps) return deps;
  const store = DynamoStore.fromEnv();
  return (deps = { store, files: S3Files.fromEnv('CONTENT_BUCKET'), people: CognitoPeople.fromEnv(), backups: new Backups(store, S3Files.fromEnv('BACKUP_BUCKET')) });
});
