// Local production build for a fair transport comparison. No CDN or service worker.
import { build } from "vite";
import config from "./vite.config.mjs";
import { createServer } from "node:http";
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { extname, resolve, relative } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { createHash } from "node:crypto";
const assets = "assets/experiments/electric-bell/build/rendering-spike/";
const classroom = process.argv.includes("--classroom");
const port = classroom ? 5180 : 5178;
const site = assets + (classroom ? "classroom/site" : "delivery/site");
const present =
  "docs/rendering-evidence/" + (classroom ? "classroom" : "delivery") + "/";
const compressed = assets + "delivery/http";
if (!process.argv.includes("--serve")) {
  await build({
    ...config,
    configFile: false,
    publicDir: false,
    build: {
      outDir: site,
      emptyOutDir: true,
      target: "esnext",
      rollupOptions: {
        input: {
          lab: resolve("index.html"),
          capture: resolve("scripts/rendering-spike/index.html"),
        },
      },
    },
  });
}
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".glb": "model/gltf-binary",
};
const inMemory = new Map();
const files = new Map();
const add = (file, url = file) => files.set("/" + url, file);
async function scan(dir, base) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = dir + "/" + entry.name;
    if (entry.isDirectory()) await scan(file, base);
    else add(file, relative(base, file));
  }
}
await scan(site, site);
await scan("public", "public");
for (const f of [
  "scripts/rendering-spike/term.json",
  "scripts/rendering-spike/ground-ao.png",
  "assets/shared/pbr/studio_small_09_1k.hdr",
  assets + "wear-C.glb",
  assets + "term-paper.png",
])
  add(f);
for (const d of [
  "hybrid",
  "optics",
  "delivery",
  "delivery/quality",
  "delivery/compact",
]) {
  for (const entry of await readdir(assets + d, { withFileTypes: true })) {
    if (
      entry.isFile() &&
      /\.(json|exr|bin|webp|glb|patch|f32)$/.test(entry.name)
    )
      add(assets + d + "/" + entry.name);
  }
}
await mkdir(compressed, { recursive: true });
const sha = (b) => createHash("sha256").update(b).digest("hex");
async function prepare(file) {
  const b = await readFile(file);
  const key = sha(b);
  let br;
  if (!/\.(png|webp|patch|jpg|ico)$/.test(file) && b.length > 300) {
    const cache = compressed + "/" + key + ".br";
    try {
      br = await readFile(cache);
    } catch {
      br = brotliCompressSync(b, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
      });
      await writeFile(cache, br);
    }
    if (br.length >= b.length) br = undefined;
  }
  inMemory.set(file, { b, br, key });
}
for (const file of files.values()) await prepare(file);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let path = url.pathname;
    if (path.endsWith("/")) path += "index.html";
    const review =
      path.startsWith("/" + present) &&
      /^[-.\w]+\.(webp|html|json)$/.test(path.slice(present.length + 1));
    const file = review ? path.slice(1) : files.get(path);
    if (!file || !["GET", "HEAD"].includes(req.method)) throw Error();
    if (review) await prepare(file);
    const { b, br, key } = inMemory.get(file);
    const compressed = br && /\bbr\b/.test(req.headers["accept-encoding"]);
    const body = compressed ? br : b;
    const tag = '"' + key + (compressed ? "-br" : "") + '"';
    const ext = extname(file);
    res.setHeader("Content-Type", mime[ext] || "application/octet-stream");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("ETag", tag);
    res.setHeader(
      "Cache-Control",
      ext === ".html" || review ? "no-cache" : "private, max-age=3600",
    );
    if (req.headers["if-none-match"] === tag) {
      res.writeHead(304);
      res.end();
      return;
    }
    if (compressed) res.setHeader("Content-Encoding", "br");
    res.writeHead(200, { "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log("Ready http://localhost:" + port + "/"),
);
