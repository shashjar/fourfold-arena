import { defineConfig } from 'vite';

// FA_STATIC=1 serves the sources without watching them: for automated browser tests that must not be
// reloaded when a file changes underneath them.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const frozen = env.FA_STATIC === '1';

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5173, strictPort: false, ...(frozen ? { hmr: false, watch: null } : {}) },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 2500 },
});
