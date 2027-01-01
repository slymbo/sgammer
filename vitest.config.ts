import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The Prisma client is constructed at import time but never connects in unit tests.
    env: { DATABASE_URL: process.env.DATABASE_URL ?? 'postgresql://unit:test@127.0.0.1:1/unit' },
    testTimeout: 60_000,
  },
});
