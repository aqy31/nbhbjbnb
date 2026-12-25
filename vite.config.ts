import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const opentypeEsmPath = decodeURIComponent(
  new URL('./node_modules/opentype.js/dist/opentype.mjs', import.meta.url).pathname,
);

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      'opentype.js': opentypeEsmPath,
    },
  },
  build: {
    target: 'esnext',
  },
  optimizeDeps: {
    include: ['opentype.js', 'woff2-encoder'],
  },
});
