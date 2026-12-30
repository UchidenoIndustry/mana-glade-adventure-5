import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        lab: resolve(__dirname, 'lab.html'),
        stage: resolve(__dirname, 'stage.html'),
        cutter: resolve(__dirname, 'cutter.html'),
        rdCompare: resolve(__dirname, 'rd-compare.html'),
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5177,
    allowedHosts: true,
    headers: {
      'Cache-Control': 'no-store',
    },
  },
});
