// Run from repo root after both bakes and both probe captures.
// node scripts/rendering-spike/delivery-fields.mjs
// --encode-only runs without Chrome. --verify-only checks the existing files.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";
import sharp from "sharp";
import * as T from "three";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";

const root = "assets/experiments/electric-bell/build/rendering-spike/";
const output = root + "delivery/";
const docs = "docs/rendering-evidence/delivery/";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const json = async (name) => JSON.parse(await readFile(name, "utf8"));
const sources = new Map();
for (const group of ["hybrid", "optics"]) {
  const { probes } = await json(root + group + "/probes.json");
  for (const p of probes) {
    assert.equal(p.file, "probe-" + p.id + ".exr");
    sources.set("probe-" + p.id, group + "/" + p.file);
  }
}
assert.equal(sources.size, 19);
for (const light of ["indirect", "sky"])
  sources.set(light, "hybrid/" + light + ".exr");
const tiers = ["quality", "compact"];
await mkdir(docs, { recursive: true });
for (const tier of tiers) await mkdir(output + tier, { recursive: true });

const high = { lossless: true, effort: 4 };
const compact = { quality: 92, smartSubsample: true, effort: 5 };
const report = {
  three: T.REVISION,
  sharp: sharp.versions.sharp,
  webp: sharp.versions.webp,
  codec: {
    source: "Three r170 EXRLoader, scene linear, bottom row first",
    output:
      "RGBA half float, linear sRGB, flipY=false, linear filter, no mipmaps before PMREM",
    probe: "log2(1 + 64 * radiance) / 14",
    lightmap: "sqrt(radiance)",
    quality: {
      ...high,
      codes:
        "round([128+(R-Y)/1.5, Y, 128+(B-Y)/1.5]), Y=(R+2G+B)/4, channels companded to 0..255",
    },
    compact: { ...compact, codes: "round(companded RGB * 255)" },
  },
  fields: [],
};
const toByte = (x) => Math.max(0, Math.min(255, Math.round(x)));
const exr = new EXRLoader().setDataType(T.FloatType);
for (const [name, source] of sources) {
  const buf = await readFile(root + source);
  const { width, height, data, format, colorSpace } = exr.parse(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
  const probe = name.startsWith("probe-");
  assert.deepEqual(
    [width, height, format, colorSpace],
    [
      probe ? 1024 : 2048,
      probe ? 512 : 2048,
      T.RGBAFormat,
      T.LinearSRGBColorSpace,
    ],
  );
  const curve = probe
    ? (x) => (255 / 14) * Math.log2(1 + 64 * x)
    : (x) => 255 * Math.sqrt(x);
  const rgb = Buffer.alloc(width * height * 3);
  const ycc = Buffer.alloc(rgb.length);
  let peak = 0,
    minimum = Infinity;
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    const a = data[i],
      b = data[i + 1],
      c = data[i + 2];
    peak = Math.max(peak, a, b, c);
    minimum = Math.min(minimum, a, b, c);
    const r = curve(a),
      g = curve(b),
      blue = curve(c);
    const y = 0.25 * (r + 2 * g + blue);
    rgb[j] = toByte(r);
    rgb[j + 1] = toByte(g);
    rgb[j + 2] = toByte(blue);
    ycc[j] = toByte(128 + (r - y) / 1.5);
    ycc[j + 1] = toByte(y);
    ycc[j + 2] = toByte(128 + (blue - y) / 1.5);
  }
  assert.ok(
    minimum >= 0 && curve(peak) <= 255,
    name + " exceeds companding range",
  );
  const entry = {
    name,
    source,
    width,
    height,
    bytes: buf.length,
    sha256: hash(buf),
    peak,
  };
  const raw = { width, height, channels: 3 };
  for (const tier of tiers) {
    const path = tier + "/" + name + ".webp";
    const encoded = process.argv.includes("--verify-only")
      ? await readFile(output + path)
      : await sharp(tier === "quality" ? ycc : rgb, { raw })
          .webp(tier === "quality" ? high : compact)
          .toBuffer();
    if (!process.argv.includes("--verify-only"))
      await writeFile(output + path, encoded);
    entry[tier] = { file: path, bytes: encoded.length, sha256: hash(encoded) };
  }
  report.fields.push(entry);
  console.log(name, entry.bytes, entry.quality.bytes, entry.compact.bytes);
}

if (process.argv.includes("--encode-only")) process.exit(0);

// Run the exact TypeScript loader in an isolated tab. Serve only these test
// inputs from memory, without starting or changing the local Vite server.
const bundle = await build({
  stdin: {
    resolveDir: import.meta.dirname,
    contents: `export {loadField} from "./delivery-field-loader.ts";
      export {EXRLoader} from "three/addons/loaders/EXRLoader.js";
      export {DataUtils,EquirectangularReflectionMapping} from "three";`,
  },
  globalName: "lighting",
  format: "iife",
  write: false,
  bundle: true,
});

async function measure({ tier, name, source }) {
  const { loadField, EXRLoader, DataUtils, EquirectangularReflectionMapping } =
    window.lighting;
  const reference = await new EXRLoader().loadAsync("/" + source);
  const probe = name.startsWith("probe-");
  if (probe) reference.mapping = EquirectangularReflectionMapping;
  const [actual, twice] = await Promise.all([
    loadField(tier, name),
    loadField(tier, name),
  ]);
  if (actual !== twice) throw Error("Duplicate texture " + name);
  for (const k of [
    "mapping",
    "format",
    "type",
    "colorSpace",
    "minFilter",
    "magFilter",
    "flipY",
    "generateMipmaps",
    "wrapS",
    "wrapT",
  ]) {
    if (reference[k] !== actual[k]) throw Error(name + " differs in " + k);
  }
  const { width, height, data } = actual.image;
  const ref = reference.image.data;
  if (
    !(data instanceof Uint16Array) ||
    width !== reference.image.width ||
    height !== reference.image.height ||
    data.length !== ref.length
  )
    throw Error(name + " shape");
  const half = DataUtils.fromHalfFloat;
  let total = 0,
    energy = 0,
    totalWeight = 0,
    max = 0,
    mae = 0,
    squared = 0,
    flipped = 0,
    display = 0;
  const transfer = (x) => Math.sqrt(x / (1 + x));
  for (let y = 0; y < height; y++) {
    // Equirectangular pixel areas shrink toward the poles.
    const w = probe ? Math.sin(((y + 0.5) * Math.PI) / height) : 1;
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (data[i + 3] !== ref[i + 3]) throw Error("Unexpected alpha " + name);
      for (let k = 0; k < 3; k++) {
        const r = half(ref[i + k]),
          a = half(data[i + k]),
          delta = a - r;
        max = Math.max(max, a);
        total += w * r;
        energy += w * a;
        totalWeight += w;
        mae += w * Math.abs(delta);
        squared += w * delta * delta;
        display += w * Math.abs(transfer(a) - transfer(r));
        flipped +=
          w * Math.abs(r - half(data[4 * ((height - 1 - y) * width + x) + k]));
      }
    }
  }
  if (!(mae < flipped && Number.isFinite(squared)))
    throw Error("Check row order " + name);
  // Dispose after PMREM, then ask for the same source again as a later mount
  // would. Decode a fresh texture from cached bytes with no second fetch.
  actual.dispose();
  reference.dispose();
  const reloaded = await loadField(tier, name);
  const next = reloaded.image.data;
  if (reloaded === actual || next.length !== data.length)
    throw Error("Disposed texture reused " + name);
  for (let i = 0; i < next.length; i++)
    if (data[i] !== next[i]) throw Error("Changed on reload " + name);
  reloaded.dispose();
  return {
    linearMAE: mae / totalWeight,
    linearRMSE: Math.sqrt(squared / totalWeight),
    flippedLinearMAE: flipped / totalWeight,
    displayProxyMAE255: (255 * display) / totalWeight,
    energyDeltaPercent: 100 * (energy / total - 1),
    peak: max,
  };
}

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-gpu"],
});
const files = new Map();
for (const p of report.fields) {
  files.set("/" + root + p.source, p.sha256);
  for (const tier of tiers)
    files.set("/" + output + p[tier].file, p[tier].sha256);
}
const hits = new Map();
const host = "http://127.0.0.1";
try {
  const page = await browser.newPage();
  await page.route("**/*", async (route) => {
    const { pathname, origin } = new URL(route.request().url());
    if (origin !== host) return route.abort();
    if (pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Light field verification</title>",
      });
    if (!files.has(pathname)) return route.abort();
    const body = await readFile(pathname.slice(1));
    assert.equal(hash(body), files.get(pathname));
    hits.set(pathname, (hits.get(pathname) || 0) + 1);
    await route.fulfill({
      body,
      contentType: pathname.endsWith(".webp")
        ? "image/webp"
        : "application/octet-stream",
    });
  });
  await page.goto(host);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  report.browser = {
    name: "Chrome",
    version: browser.version(),
    scope: "Decode only. No renderer or application involved.",
  };
  report.method =
    "Compare actual RGBA16F texture data to EXRLoader after decode. Probe pixel weight sin(pi*(row+0.5)/height), uniform lightmap pixel weights. Energy uses summed linear RGB. Display proxy is 255*sqrt(x/(1+x)), not an image render.";
  for (const p of report.fields) {
    for (const tier of tiers) {
      const m = await page.evaluate(measure, {
        tier,
        name: p.name,
        source: root + p.source,
      });
      assert.equal(hits.get("/" + output + p[tier].file), 1);
      Object.assign(p[tier], m);
      console.log(p.name, tier, m.displayProxyMAE255, m.energyDeltaPercent);
    }
  }
} finally {
  await browser.close();
}
report.summary = {};
for (const category of ["all", "probes", "lightmaps"]) {
  const select = report.fields.filter(
    (p) =>
      category === "all" ||
      p.name.startsWith("probe-") === (category === "probes"),
  );
  const sum = (f) => select.reduce((n, p) => n + f(p), 0);
  const bytes = sum((p) => p.bytes);
  const result = { count: select.length, bytes };
  for (const tier of tiers) {
    const size = sum((p) => p[tier].bytes);
    result[tier] = {
      bytes: size,
      savedPercent: 100 * (1 - size / bytes),
      meanFieldDisplayProxyMAE255:
        sum((p) => p[tier].displayProxyMAE255) / select.length,
      worstAbsoluteEnergyDeltaPercent: Math.max(
        ...select.map((p) => Math.abs(p[tier].energyDeltaPercent)),
      ),
    };
  }
  report.summary[category] = result;
}
console.log(report.summary);
await writeFile(docs + "fields.json", JSON.stringify(report, null, 2) + "\n");
