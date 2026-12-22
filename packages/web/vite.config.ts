import { defineConfig } from 'vite';

const local = { target: 'http://127.0.0.1:8787' };
export default defineConfig({
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  server: { port: 5173, strictPort: true, proxy: { '/api': local, '/mcp': local, '/files': local } },
});
