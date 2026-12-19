import { build } from "vite";
import path from "node:path";
import { gzipSync } from "node:zlib";
import fs from "node:fs/promises";
import glConfig from "./vite.config.mjs";
import gpuConfig from "./vite-gpu.config.mjs";
const results = {};
for (const [name, config, entry] of [
  ["reference", glConfig, "index.html"],
  ["fidelity", glConfig, "index.html"],
  ["webgpu-r187", gpuConfig, "gpu.html"],
  ["path-tracer", glConfig, "path.html"],
]) {
  try {
    const result = await build({
      configFile: false,
      resolve: config.resolve,
      plugins: name === "fidelity" ? glConfig.plugins : [],
      logLevel: "error",
      publicDir: false,
      build: {
        write: false,
        target: "esnext",
        rollupOptions: {
          input: path.resolve("scripts/rendering-spike", entry),
        },
      },
    });
    const chunks = result.output.filter((c) => c.type === "chunk");
    results[name] = {
      chunks: chunks.map((c) => ({
        name: c.fileName,
        bytes: Buffer.byteLength(c.code),
        gzip: gzipSync(c.code).byteLength,
      })),
      jsBytes: chunks.reduce((n, c) => n + Buffer.byteLength(c.code), 0),
      gzipBytes: chunks.reduce((n, c) => n + gzipSync(c.code).byteLength, 0),
    };
  } catch (e) {
    results[name] = { error: String(e) };
    process.exitCode = 1;
  }
}
await fs.writeFile(
  "docs/rendering-evidence/bundle-sizes.json",
  JSON.stringify(results, null, 2),
);
console.log(results);
