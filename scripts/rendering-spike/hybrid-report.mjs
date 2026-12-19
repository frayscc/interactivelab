// Raw, matched-camera pixels only. No registration, retouching or per-view exposure fit.
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import sharp from "sharp";
const plus = process.env.OPTICS === "1";
const out = "docs/rendering-evidence/" + (plus ? "optics" : "hybrid") + "/";
const original = plus ? "../hybrid/" : "";
const read = (name) => fs.readFile(out + name);
const load = async (name) => JSON.parse(await read(name + ".json"));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const { regions, units } = await load("../term/difference");
const rig = JSON.parse(
  await fs.readFile("scripts/rendering-spike/term.json", "utf8"),
);
delete rig.views;
const asset = (await load("../term/assets")).variants.C.sha256;
const modes = plus ? ["D", "Dplus"] : ["A", "B", "C", "D"],
  all = [...modes, "E"];
const shots = (id, view) =>
  (view === "reverse"
    ? id
    : id === "E" && !["open", "strike"].includes(view)
      ? "../term/cycles"
      : id === "Dplus"
        ? id
        : original + id) +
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
        digest(await read(original + "pose-" + view + ".json")),
        ref.poseSha256,
      );
      assert.ok(ref.dynamicMatrixError < 1e-6);
      if (!plus)
        await sw
          .clone()
          .webp({ quality: 96, effort: 5 })
          .toFile(out + name + ".webp");
    }
  } else {
    const log = await load(
      view === "reverse"
        ? id + "-reverse"
        : (id === "Dplus" ? id : original + id) + (scale === 2 ? "-print" : ""),
    );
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
async function score(list, key, view, crop, label = view) {
  const rect =
    crop ??
    regions[
      view
        .replace("print-", "")
        .replace("open", "lever")
        .replace("strike", "hammer")
    ];
  const e = await pixels("E", view, rect);
  const rec = (checks[key][label] = {});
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
  await score(plus ? modes : ["D"], "print", view);
for (const m of modes)
  checks.mean[m] = round(mean(Object.values(checks.static).map((v) => v[m])));
if (plus) {
  const previous = await load("../hybrid/difference");
  for (const group of ["static", "actions", "print"])
    for (const [view, measurement] of Object.entries(checks[group])) {
      assert.equal(measurement.D, previous[group][view].D);
      checks.oldBaselineMatches.push(view);
    }
  // Chosen on inspection. Do not include these in the eight-view score.
  checks.holdout = {};
  checks.holdoutRegion = [0, 0, 1440, 900];
  await score(modes, "holdout", "reverse", checks.holdoutRegion);
  await sharp(await read("E-reverse.png"))
    .webp({ quality: 96, effort: 5 })
    .toFile(out + "E-reverse.webp");
  checks.diagnosticRegions = {
    brassLobe: ["brass", [460, 373, 277, 215]],
    nut: ["brass", [618, 282, 204, 168]],
    ballRest: ["hammer", [760, 236, 157, 146]],
    nutRest: ["hammer", [454, 400, 208, 192]],
    ballStrike: ["strike", [750, 288, 170, 155]],
    nutStrike: ["strike", [454, 400, 208, 192]],
    winding: ["magnet", [340, 225, 730, 325]],
    frontFlanges: ["magnet", [353, 518, 687, 144]],
    heroWinding: ["hero", [518, 281, 280, 188]],
  };
  checks.diagnostic = {};
  for (const [label, [view, crop]] of Object.entries(checks.diagnosticRegions))
    await score(modes, "diagnostic", view, crop, label);
  checks.changePercent = round(100 * (checks.mean.Dplus / checks.mean.D - 1));
} else checks.changePercent = round(100 * (checks.mean.D / checks.mean.A - 1));
console.log(checks);
await fs.writeFile(
  out + "difference.json",
  JSON.stringify(checks, null, 2) + "\n",
);
const names = {
  A: "A   上轮 WebGL 2",
  B: "B   静态间接光",
  C: "C   加入局部反射",
  D: plus ? "D    优化前" : "D   实时混合渲染",
  Dplus: "D+    优化后",
  E: plus ? "Cycles    离线参照" : "E   离线 Cycles",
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
if (plus) {
  await sheet("reverse", all, [["reverse", 0, 0, 1440, 900]], 720);
  await sheet(
    "compare",
    all,
    [
      ["print-hero", 200, 300, 2480, 1240],
      ["print-brass", 350, 235, 2200, 1300],
      ["strike", 255, 108, 850, 535],
      ["magnet", 176, 100, 1088, 630],
    ],
    640,
  );
  await sheet(
    "details",
    all,
    [
      ["print-brass", 838, 505, 908, 670],
      ["hammer", 402, 183, 610, 408],
      ["strike", 402, 183, 610, 408],
      ["magnet", 330, 252, 765, 402],
    ],
    610,
  );
} else {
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
}
for (const view of ["overview", "open", "controls", "schematic", "reset"]) {
  const name = "ui-" + view;
  await sharp(await read(name + ".png"))
    .webp({ quality: 94, effort: 5 })
    .toFile(out + name + ".webp");
}
const ui = await load("ui-metrics");
assert.deepEqual(ui.logs, []);
assert.ok(!ui.open.switchClosed && ui.schematicMorph > 0.99 && ui.idle.isIdle);
