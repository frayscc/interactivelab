// Run after delivery-server.mjs --classroom has built the experimental site.
// Package its real interactive entry, with the classroom measurement page as
// the parent. The source, HTTP server and experiment modules stay untouched.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { createHash } from "node:crypto";

const folder =
  "assets/experiments/electric-bell/build/rendering-spike/classroom";
const site = folder + "/site";
const output = folder + "/bench-1080p.html";
const text = (file) => readFile(file, "utf8");
const page = await text("docs/rendering-evidence/classroom/test.html");
const shell = await text(site + "/index.html");
const query =
  "?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=E&timings";
assert.ok(
  page.includes(query),
  "Offline and HTTP profile parameters must match",
);
const entry = shell.match(
  /<script type="module"[^>]*src="(\/assets\/lab-[\w-]+\.js)"[^>]*><\/script>/,
);
const style = shell.match(
  /<link rel="stylesheet"[^>]*href="(\/assets\/lab-[\w-]+\.css)"[^>]*>/,
);
assert.ok(entry && style, "Expected the built Vite lab entry and stylesheet");
const css = await text(site + style[1]);
assert.doesNotMatch(css, /@import|url\(|<\/style/i);

// The recorded compact run lists exactly the 31 data files needed, including
// the preview GLB, the texture patch, both light maps and all 19 probes.
const record = JSON.parse(
  await text("docs/rendering-evidence/delivery/load-compact-20mbps.json"),
);
const files = {};
const mime = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".glb": "model/gltf-binary",
  ".json": "application/json",
};
for (const { kind, path } of record.samples[0].network.resources) {
  if (kind === "app") continue;
  assert.match(
    path,
    /^\/(?:assets\/(?:experiments\/electric-bell\/build\/rendering-spike\/delivery|shared\/pbr)|scripts\/rendering-spike)\/(?:compact\/)?[\w.-]+$/,
  );
  const raw = await readFile(path.slice(1));
  files[path] = [
    mime[extname(path)] ?? "application/octet-stream",
    raw.toString("base64"),
  ];
}
assert.equal(Object.keys(files).length, 31);
assert.equal(Object.keys(files).filter((x) => x.endsWith(".glb")).length, 1);

// Runs inside the srcdoc frame. Restrict all reads to the packaged data, the
// GLB's own image blobs or the decoder's small data-URI capability tests.
function offlineLoader() {
  const assets = parent.offlineData.files;
  const urls = new Map();
  function local(path) {
    if (typeof path !== "string") throw Error("Invalid local resource");
    if (/^(blob:|data:)/.test(path)) return path;
    if (urls.has(path)) return urls.get(path);
    const file = assets[path];
    if (!file) throw Error("Missing embedded resource " + path);
    const [type, encoded] = file;
    const data = atob(encoded);
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    urls.set(path, url);
    return url;
  }
  addEventListener("pagehide", () => {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  });
  return {
    local,
    // Three.FileLoader constructs a Request before calling fetch. Resolve
    // its URL before file: would interpret the leading slash as a drive root.
    Request: class extends Request {
      constructor(path, options) {
        super(local(path), options);
      }
    },
    fetch(resource, options) {
      if (resource instanceof Request) {
        local(resource.url);
        return fetch(resource, options);
      }
      return fetch(local(resource), options);
    },
    // A srcdoc document has no route to update in the parent's URL bar.
    keepLocation() {},
  };
}
const bundle = await build({
  entryPoints: [site + entry[1]],
  bundle: true,
  write: false,
  metafile: true,
  platform: "browser",
  format: "esm",
  target: "esnext",
  charset: "utf8",
  minifyWhitespace: true,
  legalComments: "inline",
  define: {
    "location.search": JSON.stringify(query),
    "window.location.search": JSON.stringify(query),
    "window.history.replaceState": "__bellOffline.keepLocation",
    Request: "__bellOffline.Request",
    fetch: "__bellOffline.fetch",
  },
  banner: { js: "const __bellOffline=(" + offlineLoader.toString() + ")();" },
});
assert.equal(bundle.outputFiles.length, 1);
assert.deepEqual(Object.values(bundle.metafile.outputs)[0].imports, []);
// ImageLoader uses <img src> directly for the ground AO and backdrop. Route
// its one assignment to the same resolver, without changing browser prototypes.
let hooks = 0;
const js = bundle.outputFiles[0].text.replace(
  /(\.manager\.itemStart\(([\w$]+)\),[\w$]+\.src=)\2(?=[,;}])/g,
  (_, assign, url) => {
    hooks++;
    return assign + "__bellOffline.local(" + url + ")";
  },
);
assert.equal(hooks, 1, "Three.ImageLoader URL assignment changed");
assert.doesNotMatch(js, /<\/script|\blocation\.search|history\.replaceState/i);
for (const token of [
  "__bellOffline.Request",
  "__bellOffline.fetch",
  "__bellOffline.keepLocation",
  "classroomAudit",
  "getDisjoint",
  query,
])
  assert.ok(js.includes(token), token);
const policy =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:; connect-src blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'";
const html = shell
  .replace(
    "<head>",
    () =>
      '<head><meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '">',
  )
  .replace(/<link rel="modulepreload"[^>]*>/g, "")
  .replace(entry[0], () => '<script type="module">' + js + "</script>")
  .replace(style[0], () => "<style>" + css + "</style>")
  .replace('id="btn-exp-switcher"', 'id="btn-exp-switcher" disabled');
assert.doesNotMatch(html, /<(?:link|script)\s[^>]*(?:href|src)="(?!data:)/i);
const licenses = {
  three: await text("node_modules/three/LICENSE"),
  meshoptimizer: await text("node_modules/meshoptimizer/LICENSE.md"),
  assets: await text("docs/asset-licenses.md"),
};
const pack = JSON.stringify({ html, files, licenses }).replaceAll(
  "<",
  "\\u003c",
);
const marker = "<!-- EMBED -->";
assert.equal(page.split(marker).length, 2);
const portable = page.replace(
  marker,
  () => '<script id="pack" type="application/json">' + pack + "</script>",
);
assert.equal(JSON.parse(pack).html, html);
await writeFile(output, portable);
console.log(
  output,
  Buffer.byteLength(portable),
  "bytes",
  Object.keys(files).length,
  "assets",
  createHash("sha256").update(portable).digest("hex"),
);
