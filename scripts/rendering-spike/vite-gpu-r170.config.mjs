import { defineConfig } from "vite";
import path from "node:path";
const modulePath = path.resolve("node_modules/three/build/three.webgpu.js");
export default defineConfig({
  resolve: {
    alias: [
      { find: /^three$/, replacement: modulePath },
      { find: /^three\/webgpu$/, replacement: modulePath },
      { find: /^three\/tsl$/, replacement: modulePath },
    ],
    dedupe: ["three"],
  },
  optimizeDeps: { entries: ["scripts/rendering-spike/gpu-r170.html"] },
  server: { port: 5177, strictPort: true },
  cacheDir: path.resolve("node_modules/.vite-spike-gpu"),
});
