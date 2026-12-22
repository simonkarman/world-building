import { createHandler as apiHandler } from '../src/api/handler.ts';
import { Backups } from '../src/backup/backups.ts';
import { createHandler as mcpHandler } from '../src/mcp/handler.ts';
import { MemoryPeople } from '../src/people.ts';
import { MemoryFiles } from '../src/store/files.ts';
import { MemoryStore } from '../src/store/memory.ts';

/** The whole backend in memory, with calls as one person or one key. */
export function backend() {
  const store = new MemoryStore(), files = new MemoryFiles(), people = new MemoryPeople(), backups = new Backups(store, new MemoryFiles());
  const api = apiHandler(() => ({ store, files, people, backups })), mcp = mcpHandler(() => ({ store, files }));
  const as = (email: string, groups?: string) => async (method: string, path: string, body?: unknown) => {
    const r = await api({ rawPath: `/api${path}`, headers: {}, isBase64Encoded: false, body: body === undefined ? undefined : JSON.stringify(body),
      requestContext: { http: { method }, authorizer: { jwt: { claims: { email, 'cognito:groups': groups } } } } } as never);
    return { status: r.statusCode!, body: JSON.parse(r.body as string) };
  };
  const rpc = async (key: string, method: string, params?: unknown) => {
    const r = await mcp({ headers: { authorization: `Bearer ${key}` }, isBase64Encoded: false, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), requestContext: { http: { method: 'POST' } } } as never);
    return { status: r.statusCode!, body: JSON.parse(r.body as string) };
  };
  const tool = async (key: string, name: string, args: unknown = {}) => {
    const { body } = await rpc(key, 'tools/call', { name, arguments: args });
    if (body.error) throw new Error(body.error.message);
    const text = body.result.content[0].text as string;
    return { error: !!body.result.isError, text, get json() { return JSON.parse(text); }, content: body.result.content };
  };
  return { store, files, people, backups, admin: as('Admin@Example.com', '[admins]'), as, rpc, tool };
}
