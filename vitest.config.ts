import { defineConfig } from 'vitest/config';

const opentypeEsmPath = decodeURIComponent(
  new URL('./node_modules/opentype.js/dist/opentype.mjs', import.meta.url).pathname,
);

export default defineConfig({
  resolve: {
    alias: {
      'opentype.js': opentypeEsmPath,
    },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
});
