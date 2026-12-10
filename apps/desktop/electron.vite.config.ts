import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// Workspace packages are served/bundled from TypeScript source so the Vite
// dev server never sees raw CJS dist files (linked packages bypass
// prebundling and would break named imports in the browser).
const packagesDir = resolve(__dirname, '..', '..', 'packages');

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'core-host': resolve(__dirname, 'src/core-host/index.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias: { '@cas/protocol': resolve(packagesDir, 'protocol/src/index.ts') } },
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
        },
      },
    },
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: {
        '@cas/protocol': resolve(packagesDir, 'protocol/src/index.ts'),
        '@cas/persistence': resolve(packagesDir, 'persistence/src/index.ts'),
        '@cas/ui': resolve(packagesDir, 'ui/src/index.ts'),
      },
    },
  },
});
