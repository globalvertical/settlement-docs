import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the same build works at a GitHub Pages project sub-path
// (e.g. /settlement-docs/batch/) and on a local preview server.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    chunkSizeWarningLimit: 2500,
  },
  server: {
    port: 5180,
    host: '127.0.0.1',
  },
});
