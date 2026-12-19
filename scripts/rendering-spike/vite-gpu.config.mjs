import { defineConfig } from "vite";
import path from "node:path";
const modern = path.resolve("scripts/rendering-spike/node_modules/three-next");
const modulePath = path.join(modern, "build/three.webgpu.js");
export default defineConfig({
  resolve: {
    alias: [
      { find: /^three$/, replacement: modulePath },
      { find: /^three\/webgpu$/, replacement: modulePath },
      {
        find: /^three\/tsl$/,
        replacement: path.join(modern, "build/three.tsl.js"),
      },
      {
        find: /^three\/addons\//,
        replacement: path.join(modern, "examples/jsm") + "/",
      },
    ],
  },
  optimizeDeps: { entries: ["scripts/rendering-spike/gpu.html"] },
  server: { port: 5177, strictPort: true },
  cacheDir: path.resolve("node_modules/.vite-spike-gpu-next"),
});
