import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Tests resolve workspace packages from source, so `npm test` needs no build step.
export default defineConfig({
  resolve: {
    alias: {
      '@regtrail/contracts': r('./contracts/index.ts'),
      '@regtrail/rules': r('./packages/rules/src/index.ts'),
      '@regtrail/runner/demo': r('./packages/runner/demo/index.ts'),
      '@regtrail/runner': r('./packages/runner/src/index.ts'),
    },
  },
  test: {
    include: ['**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'spike-kit/**'],
    testTimeout: 20000,
  },
});
