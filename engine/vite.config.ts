import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base keeps the build portable: it works at a domain root or in a subfolder.
  base: './',
  resolve: {
    alias: {
      '@gameplay': path.resolve(__dirname, '../gameplay/src'),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5173,
    host: true,
    fs: {
      allow: ['..'],
    },
  },
  preview: {
    port: 4173,
  },
});
