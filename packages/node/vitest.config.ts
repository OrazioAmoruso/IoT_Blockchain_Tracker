import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'verifiche/**/*.test.ts'],
    environment: 'node',
  },
});
