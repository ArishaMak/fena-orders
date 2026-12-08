import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}', 'apps/*/src/**/*.test.{ts,tsx}', 'packages/*/src/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000, // first run downloads a MongoDB binary for mongodb-memory-server
    // Integration tests each start their own in-memory replica set; keep them isolated.
    fileParallelism: false,
  },
});
