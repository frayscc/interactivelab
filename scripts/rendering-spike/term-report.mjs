// Validate each ungraded render, then derive review copies and side-by-side sheets.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";

const dir = "docs/rendering-evidence/term/";
const load = async (name) =>
  JSON.parse(await fs.readFile(dir + name + ".json", "utf8"));
const rig = JSON.parse(
  await fs.readFile("scripts/rendering-spike/term.json", "utf8"),
);
const views = [
  "hero",
  "overview",
  "brass",
  "hammer",
  "magnet",
  "lever",
  "contact",
  "battery",
];
const study = ["A", "B", "C", "D"];
const backends = ["D", "gpu", "gtao", "cycles"];
const labels = {
  A: "A    /    Reference",
  B: "B    /    Machining",
  C: "C    /    Light use",
  D: "D    /    Studio",
  gpu: "WebGPU",
  gtao: "WebGPU   +   GTAO",
  cycles: "Cycles",
  gl: "WebGL 2",
};
const materials = (await load("assets")).variants;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const png = (name) => fs.readFile(dir + name + ".png");
async function encode(name, meta) {
  const bytes = await png(name);
  const img = sharp(bytes);
  const { width, height } = await img.metadata();
  assert.equal(width, meta.width);
  assert.equal(height, meta.height);
  assert.equal(hash(bytes), meta.pngSHA256);
  assert.equal(meta.assetSHA256, materials.C.sha256);
  assert.equal(meta.matchedMeshes, 45);
  assert.equal(meta.visibleTriangles, 72224);
  assert.deepEqual(
    meta.rig,
    Object.fromEntries(Object.entries(rig).filter(([k]) => k !== "views")),
  );
  await img.webp({ quality: 96, effort: 5 }).toFile(dir + name + ".webp");
}
async function verify(mode, large = false) {
  const name = mode + (large ? "-print" : "");
  const expected = large ? ["hero", "brass"] : views;
  const dim = large ? [2880, 1800] : [1440, 900];
  for (const key of expected) {
    const path = name + "-" + key;
    const { pos, target } = (await load("D")).images[key].camera;
    if (mode === "cycles") {
      const data = await load(path);
      await encode(path, data);
      assert.deepEqual([data.width, data.height], dim);
      assert.deepEqual([data.camera.pos, data.camera.target], [pos, target]);
    } else {
      const data = await load(name);
      assert.deepEqual(data.logs, []);
      assert.equal(
        data.glb,
        materials[mode === "A" || mode === "B" ? mode : "C"].sha256,
      );
      assert.deepEqual(data.dims, dim);
      assert.deepEqual(
        data.images[key].camera,
        (await load("D")).images[key].camera,
      );
      assert.equal(data.images[key].sha256, hash(await png(path)));
      if (mode === "gpu" || mode === "gtao") assert.ok(data.native);
    }
  }
}
async function sheet(file, columns, rows, size, caption) {
  const w = size,
    h = (w * 5) / 8,
    gap = 4,
    banner = 42;
  const parts = [];
  for (const [i, col] of columns.entries()) {
    const label = caption ? caption[i] : labels[col];
    const svg =
      '<svg width="' +
      w +
      '" height="' +
      banner +
      '"><text x="16" y="28" font-family="sans-serif" font-size="18" font-weight="600" fill="#f8faf9">' +
      label +
      "</text></svg>";
    const left = i * (w + gap);
    parts.push({ input: Buffer.from(svg), left, top: 0 });
    for (const [j, row] of rows.entries()) {
      const tile = await sharp(await png(col + "-" + row))
        .resize(w, h)
        .toBuffer();
      parts.push({ input: tile, left, top: banner + j * (h + gap) });
    }
  }
  await sharp({
    create: {
      width: columns.length * (w + gap) - gap,
      height: banner + rows.length * (h + gap) - gap,
      channels: 3,
      background: "#242c2a",
    },
  })
    .composite(parts)
    .jpeg({ quality: 94, chromaSubsampling: "4:4:4" })
    .toFile(dir + file + ".jpg");
}
const regions = {
  overview: [158, 248, 1100, 370],
  brass: [358, 291, 706, 524],
  hammer: [476, 260, 396, 377],
  lever: [355, 293, 575, 350],
  magnet: [364, 192, 677, 540],
  contact: [408, 207, 577, 383],
  battery: [219, 344, 545, 385],
  hero: [271, 348, 930, 269],
};
const metrics = {
  regions,
  units:
    "Mean absolute 8-bit sRGB channel difference, fixed x/y/width/height. No registration or exposure fit.",
  comparisons: {},
};
function diff(a, b) {
  assert.equal(a.length, b.length);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return +(total / a.length).toFixed(4);
}
// Optional cross-check against the lossless historical F capture.
const previous = await fs
  .readFile(dir + "../fidelity-overview.png")
  .catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
if (previous) {
  const channels = (b) => sharp(b).removeAlpha().raw().toBuffer();
  const a = await channels(previous),
    b = await channels(await png("A-overview"));
  assert.equal(a.length, b.length);
  let max = 0,
    sum = 0;
  for (let i = 0; i < a.length; i++) {
    const delta = Math.abs(a[i] - b[i]);
    max = Math.max(max, delta);
    sum += delta;
  }
  metrics.previousF = { sha256: hash(previous), max, mae: sum / a.length };
}
const modes = [...study, "gpu", "gtao", "cycles"];
for (const mode of modes) await verify(mode);
for (const key of views) {
  const [left, top, width, height] = regions[key],
    images = {};
  for (const mode of modes)
    images[mode] = await sharp(await png(mode + "-" + key))
      .extract({ left, top, width, height })
      .removeAlpha()
      .raw()
      .toBuffer();
  const row = (metrics.comparisons[key] = {});
  for (const [a, b] of [
    ["A", "B"],
    ["B", "C"],
    ["A", "C"],
    ["C", "D"],
    ["D", "gpu"],
    ["gpu", "gtao"],
    ["D", "cycles"],
    ["gpu", "cycles"],
    ["gtao", "cycles"],
  ])
    row[a + "-" + b] = diff(images[a], images[b]);
}
await fs.writeFile(
  dir + "difference.json",
  JSON.stringify(metrics, null, 2) + "\n",
);
console.table(metrics.comparisons);
await sheet("material-study", study, ["hero", "brass", "magnet", "lever"], 512);
await sheet("engines", backends, ["hero", "brass", "magnet", "contact"], 512, [
  labels.gl,
  labels.gpu,
  labels.gtao,
  labels.cycles,
]);
await sheet("brass", ["A", "C"], ["brass"], 800);
await sheet("motion", ["D", "gpu"], ["overview", "open"], 640, [
  labels.gl,
  labels.gpu,
]);
await sheet(
  "ui",
  ["ui"],
  ["overview", "open", "schematic", "controls", "reset"],
  640,
  ["D   /   WebGL 2"],
);
const ui = await load("ui-metrics");
assert.deepEqual(ui.logs, []);
assert.equal(ui.idle.isIdle, true);
assert.equal(ui.open.circuitClosed, false);
if (!process.argv.includes("--standard")) {
  for (const mode of backends) await verify(mode, true);
  for (const view of ["desk", "striker", "windings", "stud"]) {
    const path = "lens-" + view;
    await encode(path, await load(path));
  }
}
