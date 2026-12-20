import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // Historical rendering spikes have their own Three.js versions and HTML entries.
  optimizeDeps: { entries: ['index.html'] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 4096,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
