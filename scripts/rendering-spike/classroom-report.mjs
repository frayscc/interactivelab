// Run after classroom-capture.mjs. Score full-resolution Chrome PNGs only.
// Review images may share a file iff every source RGB byte matches.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import sharp from "sharp";

const dir = "docs/rendering-evidence/classroom/";
const read = (name) => fs.readFile(dir + name);
const json = async (name) => JSON.parse(await read(name + ".json"));
const save = (name, data) => fs.writeFile(dir + name, data);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const rounded = (n) => Number(n.toFixed(7));
const [W, H] = [1920, 1080],
  dims = [W, H],
  ids = [..."ABCDE"];
const phases = ["motion", "rest"];
const original = await json("../delivery/difference");
// Camera pose and vertical FOV are unchanged. Scale about the frame centre
// for the 900 -> 1080 height change, leaving the extra horizontal margins.
function box([x, y, w, h]) {
  const left = Math.round(96 + x * 1.2),
    top = Math.round(y * 1.2);
  return [
    left,
    top,
    Math.round(96 + (x + w) * 1.2) - left,
    Math.round((y + h) * 1.2) - top,
  ];
}
const map = (obj, fn) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v, k)]));
const regions = map(original.regions, (r) => box(r));
const diagnostics = map(original.diagnosticRegions, ([v, r]) => [v, box(r)]);
const groups = {
  static: regions,
  actions: {
    open: regions.lever,
    strike: regions.hammer,
    rebound: regions.hammer,
  },
  holdout: { reverse: [0, 0, W, H] },
};
const cases = { ...groups.static, ...groups.actions, ...groups.holdout };
const records = {};
for (const id of ids) {
  const log = (records[id] = await json(id));
  assert.equal(log.id, id);
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.dims, dims);
  assert.equal(log.triangles, 72224);
  assert.equal(log.fov, 34);
  const params = new URL(log.url).searchParams;
  assert.equal(params.get("classroom"), id);
  assert.equal(params.get("delivery"), "compact");
  assert.equal(log.delivery.swaps, 1);
  for (const key of [
    "browser",
    "gpu",
    "restMatrices",
    "exposure",
    "environmentIntensity",
    "lights",
  ])
    assert.deepEqual(log[key], records.A[key], id + " " + key);
  for (const phase of phases) {
    const frames = log[phase];
    assert.equal(Object.keys(frames).length, 12);
    for (const view of Object.keys(cases)) {
      const shot = frames[view],
        ref = records.A.motion[view];
      assert.deepEqual(shot.buffer, dims);
      for (const key of [
        "pose",
        "camera",
        "physics",
        "cameraMatrix",
        "projection",
      ])
        assert.deepEqual(shot[key], ref[key], [id, phase, view, key].join(" "));
    }
  }
}
const report = {
  regions,
  diagnostics,
  groups,
  dimensions: dims,
  reference: "A for the same locked shading configuration and solver pose.",
  units: {
    roi: "Top-left PNG pixels. The eight original D+ regions are projected about image centre with 1080/900 vertical ratio. Actions use the same lever and hammer crops. Reverse scores the whole frame.",
    mae: original.units.mae,
    psnr: original.units.psnr,
    ssim: original.units.ssim,
    p95: original.units.p95,
    over: original.units.over,
    mean: "Eight static ROIs, equal weight. mean12 includes three actions and full reverse. PSNR null if any compared ROI is exact. Diagnostics excluded from means.",
    phase:
      "motion and rest lock the runtime shading paths independently of the solver, not video frames. Rebound sampled while playing at half travel after the first real strike.",
  },
  inputs: {},
  review: {},
  motion: {},
  rest: {},
  phaseDelta: {},
  sheets: {},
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
const exact = {
  mae: 0,
  psnr: null,
  ssim: 1,
  p95: 0,
  over2Pct: 0,
  over5Pct: 0,
  over10Pct: 0,
};
const mean = (values) =>
  values.includes(null)
    ? null
    : rounded(values.reduce((a, b) => a + b, 0) / values.length);
const summarize = (rows) =>
  map(rows[0], (_, id) =>
    map(exact, (_, metric) => mean(rows.map((row) => row[id][metric]))),
  );
const digestToFile = new Map(),
  lookup = {};
async function load(id, phase, view) {
  const shot = records[id][phase][view],
    name = [id, phase, view].join("-");
  const rgb = await pixels(name, shot.sha256);
  assert.equal(sha(rgb), shot.rgb, name);
  let file = digestToFile.get(shot.rgb);
  if (!file) {
    file = name + ".webp";
    digestToFile.set(shot.rgb, file);
    const bytes = await sharp(rgb, {
      raw: { width: W, height: H, channels: 3 },
    })
      .webp({ quality: 95, smartSubsample: true, effort: 4 })
      .toBuffer();
    await save(file, bytes);
    report.review[file] = { sha256: sha(bytes), bytes: bytes.length };
  }
  report.inputs[name] = { file, png: shot.sha256, rgb: shot.rgb };
  lookup[name] = file;
  return rgb;
}
for (const phase of [...phases, "phaseDelta"]) {
  report[phase] = { static: {}, actions: {}, holdout: {}, diagnostic: {} };
}
function score(label, group, view, roi, pairs) {
  validateRect(roi);
  report[label][group][view] = map(pairs, ([a, b]) =>
    a.equals(b) ? exact : compare(a, b, roi),
  );
}
for (const [group, entries] of Object.entries(groups))
  for (const [view, roi] of Object.entries(entries)) {
    const frame = {};
    for (const phase of phases) {
      const samples = (frame[phase] = {});
      for (const id of ids) samples[id] = await load(id, phase, view);
      const pairs = map(samples, (x) => [samples.A, x]);
      score(phase, group, view, roi, pairs);
      for (const [region, [source, crop]] of Object.entries(diagnostics))
        if (view === source) score(phase, "diagnostic", region, crop, pairs);
    }
    score(
      "phaseDelta",
      group,
      view,
      roi,
      map(frame.motion, (x, id) => [x, frame.rest[id]]),
    );
    console.log(view, digestToFile.size, "unique review copies");
  }
for (const phase of [...phases, "phaseDelta"]) {
  const r = report[phase];
  r.mean = summarize(Object.values(r.static));
  r.mean12 = summarize(
    Object.values({ ...r.static, ...r.actions, ...r.holdout }),
  );
  if (phase !== "phaseDelta") {
    assert.equal(
      Object.keys(r.diagnostic).length,
      Object.keys(diagnostics).length,
    );
    console.log(phase);
    console.table(r.mean);
  }
}
const titles = {
  A: "A · D+ 紧凑",
  B: "B · 轻量交互",
  C: "C · 静态烘焙增强",
  D: "D · 动态自适应",
  E: "E · 课堂节能",
};
async function sheet(name, phase, columns, crops, width, native = false) {
  const titleHeight = 54,
    gap = 4;
  const parts = [];
  let top = titleHeight;
  for (const [index, id] of columns.entries()) {
    const title =
      titles[id] + "  /  " + (phase === "motion" ? "运动档" : "静止档");
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      titleHeight +
      '"><text x="18" y="35" font-family="Hiragino Sans GB,PingFang SC,sans-serif" font-size="22" font-weight="600" fill="#f4f7fc">' +
      title +
      "</text></svg>";
    parts.push({
      input: Buffer.from(svg),
      left: index * (width + gap),
      top: 0,
    });
  }
  const regions = [];
  for (const [view, ...r] of crops) {
    const rect = box(r);
    validateRect(rect);
    regions.push({ view, crop: rect });
    const [x, y, w, h] = rect,
      height = Math.round((h * width) / w);
    if (native) assert.equal(width, w);
    for (const [index, id] of columns.entries()) {
      const shot = await read(id + "-" + phase + "-" + view + ".png");
      assert.equal(sha(shot), records[id][phase][view].sha256);
      const img = sharp(shot).extract({ left: x, top: y, width: w, height: h });
      if (!native)
        img.resize(width, height, {
          fit: "fill",
          kernel: sharp.kernel.lanczos3,
        });
      parts.push({
        top,
        left: index * (width + gap),
        input: await img.png().toBuffer(),
      });
    }
    top += height + gap;
  }
  const image = {
    width: (width + gap) * columns.length - gap,
    height: top - gap,
  };
  const data = await sharp({
    create: { ...image, channels: 3, background: "#182940" },
  })
    .composite(parts)
    .webp(
      native
        ? { lossless: true, effort: 4 }
        : { quality: 95, smartSubsample: true, effort: 4 },
    )
    .toBuffer();
  await save(name + ".webp", data);
  report.sheets[name] = {
    ...image,
    columns,
    phase,
    regions,
    lossless: native,
    sha256: sha(data),
  };
}
for (const phase of phases)
  await sheet(
    "compare-" + phase,
    phase,
    ids,
    [
      ["hero", 100, 150, 1240, 620],
      ["brass", 370, 240, 720, 448],
      ["magnet", 300, 191, 840, 501],
      ["strike", 372, 168, 720, 460],
      ["lever", 320, 236, 750, 416],
    ],
    504,
  );
await sheet(
  "detail",
  "motion",
  ["A", "E"],
  [
    ["brass", 425, 254, 600, 348],
    ["strike", 400, 222, 600, 325],
    ["magnet", 390, 232, 600, 333],
    ["contact", 398, 248, 600, 332],
  ],
  720,
  true,
);
const write = JSON.stringify(report, null, 2) + "\n";
await save("difference.json", write);
// Inline the review filenames for file:// support. Each alias represents a
// second independently captured frame with exactly the same uncompressed RGB.
const raw = (await read("index.html")).toString("utf8");
const tag = /<script id="frames" type="application\/json">[\s\S]*?<\/script>/;
assert.ok(tag.test(raw));
await save(
  "index.html",
  raw.replace(
    tag,
    '<script id="frames" type="application/json">' +
      JSON.stringify(lookup) +
      "</script>",
  ),
);
console.log(
  "Review copies",
  digestToFile.size,
  "bytes",
  Object.values(report.review).reduce((n, x) => n + x.bytes, 0),
);
