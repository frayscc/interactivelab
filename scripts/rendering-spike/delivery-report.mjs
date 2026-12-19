// Run after delivery-capture.mjs. Measure the original PNGs before making
// either sheet. No image registration, denoising, or exposure adjustment.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";

const dir = "docs/rendering-evidence/delivery/";
const read = (name) => fs.readFile(dir + name);
const json = async (name) => JSON.parse(await read(name + ".json"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const rounded = (n) => Number(n.toFixed(7));
const dims = [1440, 900];
const [W, H] = dims;
const prior = await json("../optics/difference");
const { regions, diagnosticRegions, holdoutRegion } = prior;
const baseViews = Object.keys(regions);
assert.equal(baseViews.length, 8);
assert.deepEqual(holdoutRegion, [0, 0, W, H]);
const cases = {
  static: regions,
  actions: { open: regions.lever, strike: regions.hammer },
  holdout: { reverse: holdoutRegion },
};
const versions = ["old", "quality", "compact", "preview"];
const pairs = {
  quality: ["old", "quality"],
  compact: ["old", "compact"],
  preview: ["old", "preview"],
  progress: ["preview", "compact"],
};
const logs = {};
for (const version of versions) {
  const log = (logs[version] = await json(version));
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.dims, dims);
  assert.equal(log.triangles, 72224);
  assert.equal(log.fov, 34);
  for (const k of [
    "restMatrices",
    "lights",
    "exposure",
    "environmentIntensity",
  ])
    assert.deepEqual(log[k], logs.old[k], version + " " + k);
}
const result = {
  regions,
  diagnosticRegions,
  holdoutRegion,
  pairs,
  units: {
    roi: "[left,top,width,height] in 1440x900 PNG pixels, origin top left. Open uses lever, strike uses hammer.",
    mae: "Mean absolute RGB channel difference in 8-bit sRGB code values.",
    psnr: "RGB PSNR in dB. Reference peak 255. null means exact equality.",
    ssim: "Y'=0.299R+0.587G+0.114B. Gaussian 11x11 sigma 1.5. Unit stride. Valid windows only. Population moments. K1=0.01, K2=0.03, L=255.",
    p95: "Nearest-rank 95th percentile of max absolute channel difference per pixel.",
    over: "Percentage of pixels whose maximum absolute channel difference strictly exceeds 2, 5 or 10 codes.",
    mean: "Eight static ROIs, equal weight per view for all measures including the mean of per-view percentiles. mean11 adds open, strike, reverse. Diagnostics excluded.",
    cycles:
      "Separate MAE against the original matched Cycles PNGs, same ROIs and equal static view weights.",
  },
  static: {},
  actions: {},
  holdout: {},
  diagnostic: {},
  cycles: { static: {}, actions: {}, holdout: {}, diagnostic: {} },
  inputs: {},
};

function validateRect([x, y, w, h]) {
  assert.ok([x, y, w, h].every(Number.isInteger));
  assert.ok(x >= 0 && y >= 0 && w >= 11 && h >= 11 && x + w <= W && y + h <= H);
}
async function pixels(file, digest) {
  const bytes = await read(file + ".png");
  assert.equal(sha(bytes), digest, file);
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [W, H, 3], file);
  return data;
}
async function frames(view, group) {
  const refName =
    group === "static"
      ? "../term/cycles-" + view
      : (group === "actions" ? "../hybrid/E-" : "../optics/E-") + view;
  const e = await json(refName);
  assert.equal(e.assetSHA256, prior.glb);
  assert.deepEqual([e.view, e.fov, e.width, e.height], [view, 34, W, H]);
  assert.equal(e.rig.env, logs.old.environmentIntensity);
  assert.equal(e.rig.exposure, logs.old.exposure);
  if (group === "actions") {
    assert.equal(
      e.poseSha256,
      sha(await read("../hybrid/pose-" + view + ".json")),
    );
    assert.ok(e.dynamicMatrixError < 1e-6);
  }
  const images = { cycles: await pixels(refName, e.pngSHA256) };
  const inputs = (result.inputs[view] = {
    reference: refName + ".png",
    cycles: e.pngSHA256,
    pose: logs.old.images[view].pose,
  });
  for (const id of versions) {
    const entry = logs[id].images[view];
    for (const k of ["pos", "target"])
      assert.deepEqual(entry.camera[k], e.camera[k], id + " " + view + " " + k);
    assert.equal(entry.pose, inputs.pose, id + " " + view + " pose");
    images[id] = await pixels(id + "-" + view, entry.sha256);
    assert.equal(sha(images[id]), entry.rgb, id + " " + view);
    inputs[id] = entry.sha256;
  }
  return images;
}

// Separable Gaussian, keeping just the last eleven rows of E[x], E[y],
// E[x²], E[y²] and E[xy]. All offsets refer to RGB, never RGBA.
const weights = Array.from({ length: 11 }, (_, i) =>
  Math.exp(-0.5 * ((i - 5) / 1.5) ** 2),
);
const total = weights.reduce((s, n) => s + n, 0);
const kernel = weights.map((n) => n / total);
const c1 = (0.01 * 255) ** 2,
  c2 = (0.03 * 255) ** 2;
function compare(a, b, [left, top, width, height]) {
  const n = width * height,
    span = width - 10;
  const rows = new Float64Array(11 * span * 5);
  const la = new Float64Array(width),
    lb = new Float64Array(width);
  const hist = new Uint32Array(256);
  let sum = 0,
    sq = 0,
    score = 0;
  for (let y = 0; y < height; y++) {
    let i = 3 * ((top + y) * W + left);
    for (let x = 0; x < width; x++, i += 3) {
      const r = Math.abs(a[i] - b[i]),
        g = Math.abs(a[i + 1] - b[i + 1]),
        blue = Math.abs(a[i + 2] - b[i + 2]);
      sum += r + g + blue;
      sq += r * r + g * g + blue * blue;
      hist[Math.max(r, g, blue)]++;
      la[x] = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
      lb[x] = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
    }
    for (let x = 0; x < span; x++) {
      let ax = 0,
        bx = 0,
        aa = 0,
        bb = 0,
        ab = 0;
      for (let t = 0; t < 11; t++) {
        const k = kernel[t],
          u = la[x + t],
          v = lb[x + t];
        ax += k * u;
        bx += k * v;
        aa += k * u * u;
        bb += k * v * v;
        ab += k * u * v;
      }
      const at = ((y % 11) * span + x) * 5;
      rows[at] = ax;
      rows[at + 1] = bx;
      rows[at + 2] = aa;
      rows[at + 3] = bb;
      rows[at + 4] = ab;
      if (y < 10) continue;
      let ma = 0,
        mb = 0,
        sa = 0,
        sb = 0,
        cross = 0;
      for (let t = 0; t < 11; t++) {
        const k = kernel[t],
          j = (((y - 10 + t) % 11) * span + x) * 5;
        ma += k * rows[j];
        mb += k * rows[j + 1];
        sa += k * rows[j + 2];
        sb += k * rows[j + 3];
        cross += k * rows[j + 4];
      }
      const product = ma * mb,
        power = ma * ma + mb * mb;
      score +=
        ((2 * product + c1) * (2 * (cross - product) + c2)) /
        ((power + c1) * (sa + sb - power + c2));
    }
  }
  let rank = Math.ceil(0.95 * n),
    p95 = 0;
  while (rank > hist[p95]) rank -= hist[p95++];
  const over = (threshold) =>
    rounded(
      (100 * hist.subarray(threshold + 1).reduce((s, n) => s + n, 0)) / n,
    );
  return {
    mae: rounded(sum / (3 * n)),
    psnr: sq === 0 ? null : rounded(10 * Math.log10((255 ** 2 * 3 * n) / sq)),
    ssim: rounded(score / (span * (height - 10))),
    p95,
    over2Pct: over(2),
    over5Pct: over(5),
    over10Pct: over(10),
  };
}
function mae(a, b, [left, top, w, h]) {
  let sum = 0;
  for (let y = top; y < top + h; y++) {
    const start = 3 * (y * W + left);
    for (let i = start; i < start + 3 * w; i++) sum += Math.abs(a[i] - b[i]);
  }
  return rounded(sum / (3 * w * h));
}
function score(images, group, key, rect) {
  validateRect(rect);
  const checks = (result[group][key] = {});
  for (const [id, [a, b]] of Object.entries(pairs))
    checks[id] = compare(images[a], images[b], rect);
  const ref = (result.cycles[group][key] = {});
  for (const id of versions) ref[id] = mae(images.cycles, images[id], rect);
}
for (const [group, items] of Object.entries(cases))
  for (const [view, rect] of Object.entries(items)) {
    const images = await frames(view, group);
    score(images, group, view, rect);
    for (const [key, [src, roi]] of Object.entries(diagnosticRegions)) {
      if (src === view) score(images, "diagnostic", key, roi);
    }
  }
assert.equal(
  Object.keys(result.diagnostic).length,
  Object.keys(diagnosticRegions).length,
);
const mean = (values) =>
  values.includes(null)
    ? null
    : rounded(values.reduce((s, n) => s + n, 0) / values.length);
function average(rows) {
  const summary = {};
  for (const pair of Object.keys(pairs)) {
    const item = (summary[pair] = {});
    for (const key of Object.keys(rows[0][pair]))
      item[key] = mean(rows.map((row) => row[pair][key]));
  }
  return summary;
}
result.mean = average(Object.values(result.static));
result.mean11 = average(
  Object.values({ ...result.static, ...result.actions, ...result.holdout }),
);
result.cycles.mean = Object.fromEntries(
  versions.map((id) => [
    id,
    mean(baseViews.map((view) => result.cycles.static[view][id])),
  ]),
);
console.table(result.mean);
console.table(result.cycles.mean);

// The sheets illustrate the shots only. Keep lossless WebP so tiny differences
// do not acquire independent JPEG/WebP ringing. The 2x detail uses pixel repeat.
const titles = {
  old: "D+ 流畅版 · 压缩前",
  quality: "保真压缩",
  compact: "紧凑压缩",
  preview: "紧凑版 · 首屏",
  upgraded: "紧凑版 · 高清加载完成",
};
async function sheet(name, columns, crops, w, zoom = false) {
  const gap = 5,
    bar = 58,
    parts = [];
  const width = (w + gap) * columns.length - gap;
  for (const [index, id] of columns.entries()) {
    const title = titles[zoom && id === "compact" ? "upgraded" : id];
    const svg = `<svg width="${w}" height="${bar}" xmlns="http://www.w3.org/2000/svg"><text x="20" y="38" font-family="Hiragino Sans GB,PingFang SC,sans-serif" font-size="24" font-weight="600" fill="#f7fafb">${title}</text></svg>`;
    parts.push({ left: index * (w + gap), top: 0, input: Buffer.from(svg) });
  }
  let top = bar;
  for (const [view, ...rect] of crops) {
    validateRect(rect);
    const [x, y, dw, dh] = rect;
    const h = Math.round((w * dh) / dw);
    if (zoom) assert.equal(w, 2 * dw);
    for (const [index, id] of columns.entries()) {
      const bytes = await read(id + "-" + view + ".png");
      assert.equal(sha(bytes), result.inputs[view][id]);
      const input = await sharp(bytes)
        .extract({ left: x, top: y, width: dw, height: dh })
        .resize(w, h, {
          fit: "fill",
          kernel: zoom ? sharp.kernel.nearest : sharp.kernel.lanczos3,
        })
        .png()
        .toBuffer();
      parts.push({ left: index * (w + gap), top, input });
    }
    top += h + gap;
  }
  const image = await sharp({
    create: { width, height: top - gap, channels: 3, background: "#1d2832" },
  })
    .composite(parts)
    .webp({ lossless: true, effort: 4 })
    .toBuffer();
  await fs.writeFile(dir + name + ".webp", image);
  return {
    columns,
    crops,
    width,
    height: top - gap,
    zoom2x: zoom,
    sha256: sha(image),
  };
}
result.compare = await sheet(
  "compare",
  ["old", "quality", "compact"],
  [
    ["hero", 100, 150, 1240, 620],
    ["brass", 370, 240, 720, 448],
    ["strike", 372, 168, 720, 460],
    ["magnet", 300, 191, 840, 501],
  ],
  720,
);
result.progress = await sheet(
  "progress",
  ["preview", "compact"],
  [
    ["hero", 467, 248, 420, 244],
    ["brass", 412, 245, 420, 340],
    ["strike", 456, 272, 420, 318],
    ["magnet", 428, 252, 420, 286],
  ],
  840,
  true,
);
await fs.writeFile(
  dir + "difference.json",
  JSON.stringify(result, null, 2) + "\n",
);
