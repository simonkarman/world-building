import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { UserError, serverInstructions } from '@world-building/core';
import { Access } from '../access.ts';
import { bearer } from '../keys.ts';
import { WorldService } from '../service.ts';
import { DynamoStore } from '../store/dynamo.ts';
import { S3Files, type Files } from '../store/files.ts';
import type { Store } from '../store/store.ts';
import { TOOLS } from './tools.ts';

/**
 * MCP over Streamable HTTP, stateless: every POST carries one JSON-RPC message and gets a JSON
 * answer. No SSE stream and no session state, so it runs fine in Lambda behind API Gateway.
 *
 * The key decides everything: which world this is, and whether it can be changed. No tool takes or
 * lists a world, so a client can't learn that there are others.
 */
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST = '2025-06-18';

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Res = APIGatewayProxyStructuredResultV2;

const reply = (status: number, body?: unknown, headers: Record<string, string> = {}): Res => ({
  statusCode: status, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? '' : JSON.stringify(body),
});
const ok = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const err = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export function createHandler(getDeps: () => { store: Store; files: Files }) {
  return async (event: APIGatewayProxyEventV2): Promise<Res> => {
    if (event.requestContext.http.method !== 'POST') return reply(405, err(null, -32000, 'Use POST. This server does not offer an SSE stream.'), { allow: 'POST' });
    const { store, files } = getDeps();
    const key = bearer(event.headers);
    const found = key ? await new Access(store).findKey(key) : undefined;
    if (!found) return reply(401, err(null, -32001, 'Missing or invalid key. Send "Authorization: Bearer <MCP key>".'), { 'www-authenticate': 'Bearer' });

    let body: unknown;
    try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body ?? ''); }
    catch { return reply(400, err(null, -32700, 'Parse error')); }

    const svc = new WorldService(store, files, found.worldId, `${found.name} (MCP)`, found.role);
    const tools = TOOLS.filter((t) => t.needs === 'viewer' || found.role === 'editor');
    const handleOne = async (msg: Rpc): Promise<unknown | undefined> => {
      if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return msg?.id === undefined ? undefined : err(msg.id, -32600, 'Invalid request');
      if (msg.id === undefined) return undefined; // notification, e.g. notifications/initialized
      switch (msg.method) {
        case 'initialize': {
          const asked = msg.params?.protocolVersion as string | undefined, world = await svc.world();
          return ok(msg.id, {
            protocolVersion: asked && SUPPORTED_VERSIONS.includes(asked) ? asked : LATEST,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'world-building', title: world.name, version: '1.0.0' },
            instructions: serverInstructions(world, found.role),
          });
        }
        case 'ping': return ok(msg.id, {});
        case 'tools/list': return ok(msg.id, {
          tools: tools.map((t) => ({
            name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
            annotations: { readOnlyHint: t.needs === 'viewer', destructiveHint: !!t.destructive, openWorldHint: false },
          })),
        });
        case 'tools/call': {
          const tool = tools.find((t) => t.name === msg.params?.name);
          if (!tool) return err(msg.id, -32602, `Unknown tool ${String(msg.params?.name)}`);
          try {
            const out = await tool.run(svc, (msg.params?.arguments as Record<string, unknown>) ?? {});
            return ok(msg.id, { content: typeof out === 'string' ? [{ type: 'text', text: out }] : out });
          } catch (e) {
            const known = e instanceof UserError;
            if (!known) console.error(e);
            return ok(msg.id, { content: [{ type: 'text', text: known ? e.message : 'Something went wrong. Try again, or tell the owner.' }], isError: true });
          }
        }
        default: return err(msg.id, -32601, `Method not found: ${msg.method}`);
      }
    };
    if (Array.isArray(body)) {
      const out: unknown[] = [];
      for (const m of body) { const r = await handleOne(m as Rpc); if (r !== undefined) out.push(r); } // in order: later calls can build on earlier ones
      return out.length ? reply(200, out) : reply(202);
    }
    const out = await handleOne(body as Rpc);
    return out === undefined ? reply(202) : reply(200, out);
  };
}

let deps: { store: Store; files: Files } | undefined;
export const handler = createHandler(() => (deps ??= { store: DynamoStore.fromEnv(), files: S3Files.fromEnv('CONTENT_BUCKET') }));
