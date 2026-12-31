import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    css: false,
    // Heavy map/prediction integration tests run near 5s under parallel
    // worker load; they pass standalone. Give them headroom instead of
    // treating CPU contention as a product regression.
    testTimeout: 15000,
  },
});
