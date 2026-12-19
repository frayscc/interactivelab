// Raw, matched-camera pixels only. No registration, retouching or per-view exposure fit.
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import sharp from "sharp";
const out = "docs/rendering-evidence/hybrid/";
const read = (name) => fs.readFile(out + name);
const load = async (name) => JSON.parse(await read(name + ".json"));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const { regions, units } = await load("../term/difference");
const rig = JSON.parse(
  await fs.readFile("scripts/rendering-spike/term.json", "utf8"),
);
delete rig.views;
const asset = (await load("../term/assets")).variants.C.sha256;
const modes = ["A", "B", "C", "D"],
  all = [...modes, "E"];
const shots = (id, view) =>
  (id === "E" && !["open", "strike"].includes(view) ? "../term/cycles" : id) +
  "-" +
  view;
const reference = await load("../term/D");
const checks = {
  regions,
  units,
  glb: asset,
  oldBaselineMatches: [],
  static: {},
  actions: {},
  print: {},
  mean: {},
};
const mean = (a) => a.reduce((n, x) => n + x, 0) / a.length;
const round = (n) => Number(n.toFixed(4));
async function pixels(id, view, rect) {
  const scale = view.startsWith("print-") ? 2 : 1;
  const name = shots(id, view);
  const bytes = await read(name + ".png");
  const sw = sharp(bytes),
    { width, height } = await sw.metadata();
  assert.deepEqual([width, height], [1440 * scale, 900 * scale]);
  const ref = await load(shots("E", view));
  if (id === "E") {
    assert.equal(digest(bytes), ref.pngSHA256);
    assert.equal(ref.assetSHA256, asset);
    assert.deepEqual(ref.rig, rig);
    assert.equal(ref.matchedMeshes, 45);
    assert.equal(ref.visibleTriangles, 72224);
    assert.equal(ref.fov, 34);
    if (ref.poseSha256) {
      assert.equal(
        digest(await read("pose-" + view + ".json")),
        ref.poseSha256,
      );
      assert.ok(ref.dynamicMatrixError < 1e-6);
      await sw
        .clone()
        .webp({ quality: 96, effort: 5 })
        .toFile(out + name + ".webp");
    }
  } else {
    const log = await load(id + (scale === 2 ? "-print" : ""));
    assert.deepEqual(log.logs, []);
    assert.equal(log.glb, asset);
    assert.equal(log.registration.visible, 45);
    assert.equal(log.registration.triangles, 72224);
    assert.ok(log.registration.maxTransformDelta < 1e-6);
    assert.equal(log.exposure, rig.exposure);
    assert.equal(log.environmentIntensity, rig.env);
    const shot = log.images[view.replace("print-", "")];
    assert.equal(shot.sha256, digest(bytes));
    assert.deepEqual(shot.camera.pos, ref.camera.pos);
    assert.deepEqual(shot.camera.target, ref.camera.target);
    if (id === "A" && shot.sha256 === reference.images[view]?.sha256)
      checks.oldBaselineMatches.push(view);
  }
  const [left, top, w, h] = rect.map((x) => x * scale);
  return sw
    .extract({ left, top, width: w, height: h })
    .removeAlpha()
    .raw()
    .toBuffer();
}
async function score(list, key, view) {
  const rect =
    regions[
      view
        .replace("print-", "")
        .replace("open", "lever")
        .replace("strike", "hammer")
    ];
  const e = await pixels("E", view, rect);
  const rec = (checks[key][view] = {});
  for (const mode of list) {
    const raw = await pixels(mode, view, rect);
    assert.equal(raw.length, e.length);
    let sum = 0;
    for (let i = 0; i < raw.length; i++) sum += Math.abs(raw[i] - e[i]);
    rec[mode] = round(sum / raw.length);
  }
}
for (const view of Object.keys(regions)) await score(modes, "static", view);
for (const view of ["open", "strike"]) await score(modes, "actions", view);
for (const view of ["print-hero", "print-brass"])
  await score(["D"], "print", view);
for (const m of modes)
  checks.mean[m] = round(mean(Object.values(checks.static).map((v) => v[m])));
checks.changePercent = round(100 * (checks.mean.D / checks.mean.A - 1));
console.log(checks);
await fs.writeFile(
  out + "difference.json",
  JSON.stringify(checks, null, 2) + "\n",
);
const names = {
  A: "A   上轮 WebGL 2",
  B: "B   静态间接光",
  C: "C   加入局部反射",
  D: "D   实时混合渲染",
  E: "E   离线 Cycles",
};
async function sheet(file, columns, rows, w) {
  const gap = 4,
    bar = w > 600 ? 56 : 46,
    parts = [];
  let top = bar;
  for (const [i, m] of columns.entries()) {
    const svg =
      '<svg width="' +
      w +
      '" height="' +
      bar +
      '"><text x="18" y="' +
      Math.floor(bar * 0.68) +
      '" fill="#f8fafc" font-family="Hiragino Sans GB,sans-serif" font-size="' +
      (w > 600 ? 24 : 20) +
      '" font-weight="600">' +
      names[m] +
      "</text></svg>";
    parts.push({ left: i * (w + gap), top: 0, input: Buffer.from(svg) });
  }
  for (const [view, x, y, width, height] of rows) {
    const h = Math.round((height * w) / width);
    for (const [i, m] of columns.entries()) {
      const input = await sharp(await read(shots(m, view) + ".png"))
        .extract({ left: x, top: y, width, height })
        .resize(w, h)
        .png()
        .toBuffer();
      parts.push({ input, left: i * (w + gap), top });
    }
    top += h + gap;
  }
  await sharp({
    create: {
      width: (w + gap) * columns.length - gap,
      height: top - gap,
      channels: 3,
      background: "#202a33",
    },
  })
    .composite(parts)
    .webp({ quality: 96, effort: 5 })
    .toFile(out + file + ".webp");
}
await sheet(
  "five",
  all,
  [
    ["hero", 90, 155, 1260, 605],
    ["brass", 190, 114, 1060, 720],
    ["magnet", 218, 135, 1000, 640],
    ["lever", 227, 131, 980, 608],
    ["battery", 128, 205, 978, 630],
  ],
  392,
);
await sheet(
  "realtime-cycles",
  ["D", "E"],
  [
    ["print-hero", 200, 300, 2480, 1240],
    ["print-brass", 350, 235, 2200, 1300],
    ["magnet", 176, 100, 1088, 600],
  ],
  800,
);
await sheet(
  "motion-cycles",
  ["D", "E"],
  [
    ["open", 178, 0, 1110, 711],
    ["strike", 199, 100, 1060, 680],
  ],
  695,
);
for (const view of ["overview", "open", "controls", "schematic", "reset"]) {
  const name = "ui-" + view;
  await sharp(await read(name + ".png"))
    .webp({ quality: 94, effort: 5 })
    .toFile(out + name + ".webp");
}
const ui = await load("ui-metrics");
assert.deepEqual(ui.logs, []);
assert.ok(!ui.open.switchClosed && ui.schematicMorph > 0.99 && ui.idle.isIdle);
