import { createServer, type IncomingMessage } from 'node:http';
import path from 'node:path';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@world-building/core';
import { Access } from '../access.ts';
import { createHandler as apiHandler } from '../api/handler.ts';
import { Backups } from '../backup/backups.ts';
import { createHandler as mcpHandler } from '../mcp/handler.ts';
import { ADMINS, MemoryPeople } from '../people.ts';
import { DiskFiles } from '../store/files.ts';
import { MemoryStore } from '../store/memory.ts';
import { seed } from './seed.ts';

/**
 * The whole backend on this computer, without AWS: the same API and MCP handlers, with everything
 * kept in one folder. Nobody signs in; the web app says who you are with the x-local-user header.
 */
export async function startLocal(dir: string, port: number) {
  const store = new MemoryStore(path.join(dir, 'data.json')), files = new DiskFiles(path.join(dir, 'files'));
  const people = new MemoryPeople([
    { email: 'admin@example.com', status: 'active', admin: true },
    ...['editor', 'viewer', 'nobody'].map((n) => ({ email: `${n}@example.com`, status: 'active' as const, admin: false })),
  ]);
  const backups = new Backups(store, new DiskFiles(path.join(dir, 'backups')));
  if (!(await new Access(store).worlds()).length) await seed(store, files);
  const api = apiHandler(() => ({ store, files, people, backups })), mcp = mcpHandler(() => ({ store, files }));
  const types = Object.fromEntries(Object.entries(IMAGE_TYPES).map(([type, ext]) => [ext, type]));

  const server = createServer(async (req, res) => {
    try {
      // Only this computer's own pages, not a website that happens to be open in the browser.
      const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
      if (!local.test(req.headers.host ?? '') || (req.headers.origin && !local.test(new URL(req.headers.origin).host))) { res.writeHead(403).end(); return; }
      const url = new URL(req.url!, 'http://localhost'), method = req.method!, body = await read(req);
      if (url.pathname.startsWith('/files/')) {
        const key = decodeURIComponent(url.pathname.slice('/files/'.length));
        if (method === 'PUT') { await files.put(key, body, ''); res.writeHead(200).end(); return; }
        if (!(await files.head(key))) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': types[path.extname(key).slice(1)] ?? 'text/plain; charset=utf-8' }).end(await files.get(key));
        return;
      }
      const email = String(req.headers['x-local-user'] ?? 'admin@example.com');
      const admin = (await people.list()).some((p) => p.email === email && p.admin);
      const event = {
        rawPath: url.pathname, headers: req.headers, isBase64Encoded: false, body: body.length ? body.toString('utf8') : undefined,
        requestContext: { http: { method }, authorizer: { jwt: { claims: { email, 'cognito:groups': admin ? `[${ADMINS}]` : '' } } } },
      } as never;
      const r = url.pathname === '/mcp' ? await mcp(event) : await api(event);
      res.writeHead(r.statusCode ?? 200, r.headers as Record<string, string>).end(r.body);
    } catch (e) { console.error(e); res.writeHead(500).end(); }
  });
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  return server;
}

async function read(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > MAX_IMAGE_BYTES + 1e6) throw new Error('Too large'); chunks.push(c as Buffer); }
  return Buffer.concat(chunks);
}
