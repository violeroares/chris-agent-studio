import { defineConfig } from 'vitest/config';

const alias = {
  '@cas/protocol': '/packages/protocol/src/index.ts',
  '@cas/core': '/packages/core/src/index.ts',
  '@cas/pi-engine': '/packages/pi-engine/src/index.ts',
  '@cas/persistence': '/packages/persistence/src/index.ts',
  '@cas/providers': '/packages/providers/src/index.ts',
  '@cas/tools': '/packages/tools/src/index.ts',
  '@cas/testing': '/packages/testing/src/index.ts',
  '@cas/ui': '/packages/ui/src/index.ts',
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'packages/protocol/src/**/*.test.ts',
            'packages/core/src/**/*.test.ts',
            'packages/pi-engine/src/**/*.test.ts',
            'packages/providers/src/**/*.test.ts',
            'packages/tools/src/**/*.test.ts',
            'packages/testing/src/**/*.test.ts',
            'packages/ui/src/**/*.test.ts',
            'tools/scripts/**/*.test.mjs',
          ],
        },
      },
      {
        extends: true,
        resolve: { alias },
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['packages/ui/src/**/*.test.tsx', 'apps/desktop/src/renderer/**/*.test.tsx'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['packages/persistence/src/**/*.test.ts', 'apps/desktop/src/**/*.test.ts'],
          testTimeout: 30000,
        },
      },
    ],
  },
});
