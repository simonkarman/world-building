/**
 * Runs everything on this computer: no AWS, no sign-in.
 *
 *   npm run local                 http://localhost:5173, data in .local/
 *   rm -rf .local                 start again with the sample world
 *
 * Add ?as=viewer@example.com to the address to be someone else (editor@, viewer@ or nobody@; admin@ to go back).
 */
import path from 'node:path';
import { createServer } from 'vite';
import { startLocal } from '../packages/backend/src/local/server.ts';

const root = path.resolve(import.meta.dirname, '..');
await startLocal(path.join(root, '.local'), 8787);
const vite = await createServer({ configFile: path.join(root, 'packages/web/vite.config.ts'), root: path.join(root, 'packages/web') });
await vite.listen();
console.log('\nworld-building runs at http://localhost:5173  (MCP: http://localhost:5173/mcp, make a key in Settings)\n');
