import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(process.cwd(), 'web'),
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4173' },
  },
  build: {
    outDir: path.resolve(process.cwd(), 'web', 'dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
