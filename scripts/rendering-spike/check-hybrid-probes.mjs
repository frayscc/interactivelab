// Read the exact half-float source with the same loader and UV convention as Three r170.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import * as THREE from "three";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import sharp from "sharp";

const plus = process.env.OPTICS === "1";
const series = plus ? "optics" : "hybrid";
const root =
  process.env.PROBE_ROOT ??
  "assets/experiments/electric-bell/build/rendering-spike/" + series;
const evidence = process.env.PROBE_LOG ?? "docs/rendering-evidence/" + series;
const loader = new EXRLoader().setDataType(THREE.FloatType);
async function load(meta) {
  const bytes = await fs.readFile(path.join(root, meta.file));
  if (meta.sha256)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), meta.sha256);
  return loader.parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}
const axes = await load({ file: "probe-axes.exr" });
let sum = 0,
  max = 0;
for (let y = 0; y < axes.height; y++) {
  for (let x = 0; x < axes.width; x++) {
    const lon = ((x + 0.5) / axes.width - 0.5) * 2 * Math.PI;
    const lat = ((y + 0.5) / axes.height - 0.5) * Math.PI;
    const xyz = [
      Math.cos(lat) * Math.cos(lon),
      Math.sin(lat),
      Math.cos(lat) * Math.sin(lon),
    ];
    // Blender ray = [Three.x, -Three.z, Three.y]. Calibration RGB = 2*(ray+1).
    const expected = [xyz[0], -xyz[2], xyz[1]];
    expected.forEach((v, c) => {
      const err = Math.abs(
        axes.data[4 * (x + y * axes.width) + c] - 2 * (v + 1),
      );
      sum += err;
      max = Math.max(max, err);
    });
  }
}
const check = {
  revision: THREE.REVISION,
  transfer: "2 * (Blender ray direction + 1)",
  width: axes.width,
  height: axes.height,
  meanAbsoluteError: sum / (axes.width * axes.height * 3),
  maxAbsoluteError: max,
};
console.log(check);
assert.ok(max < 0.08 && check.meanAbsoluteError < 0.01);
if (process.argv.includes("--axes")) process.exit(0);

const log = JSON.parse(
  await fs.readFile(path.join(evidence, "probes.json"), "utf8"),
);
const verified = await load(log.calibration);
assert.equal(verified.width, axes.width);
assert.equal(log.cameraVisibleLights.length, 0);
assert.equal(log.motionExclusion.length, 11);
assert.equal(log.captures.length, plus ? 14 : 7);
if (plus) {
  const prior = JSON.parse(
    await fs.readFile(path.join(evidence, "../hybrid/probes.json"), "utf8"),
  );
  for (const key of [
    "assetSHA256",
    "hdrSHA256",
    "paperSHA256",
    "motionExclusion",
    "rig",
  ])
    assert.deepEqual(log[key], prior[key]);
  const ids = [...prior.probes, ...log.probes].map((p) => p.id);
  assert.equal(new Set(ids).size, 19);
  assert.equal(new Set(log.probes.map((p) => p.id)).size, 14);
  for (const p of log.captures) {
    const entry = log.probes.find((e) => e.id === p.id);
    assert.ok(entry);
    for (const [key, val] of Object.entries(entry))
      assert.deepEqual(p[key], val);
    for (const name of [...log.motionExclusion, ...p.receivers])
      assert.ok(p.exclude.includes(name));
  }
}
assert.deepEqual(
  JSON.parse(await fs.readFile(path.join(root, "probes.json"), "utf8")),
  { width: log.width, height: log.height, probes: log.probes },
);

// The upper 3/8 of the dome panorama is unobstructed. Compare the real D rig
// pixels in linear RGB, before PMREM. RGBE rows start at the top, EXR rows
// at the bottom. A second exposure or a flipped panorama must fail this test.
async function compareSky(img) {
  const bytes = await fs.readFile(log.rig.hdr.slice(1));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), log.hdrSHA256);
  const hdr = new RGBELoader()
    .setDataType(THREE.FloatType)
    .parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
  let src = 0,
    dst = 0,
    error = 0;
  for (let y = 0; y < (img.height * 3) / 8; y++) {
    const hdrY = Math.floor(((y + 0.5) * hdr.height) / img.height);
    for (let x = 0; x < img.width; x++) {
      const hdrX = Math.floor(((x + 0.5) * hdr.width) / img.width);
      for (let c = 0; c < 3; c++) {
        const a = hdr.data[4 * (hdrY * hdr.width + hdrX) + c];
        const b = img.data[4 * ((img.height - 1 - y) * img.width + x) + c];
        src += a;
        dst += b;
        error += Math.abs(Math.log1p(a * log.rig.env) - Math.log1p(b));
      }
    }
  }
  check.sky = {
    id: "dome",
    elevationMinDeg: 22.5,
    expected: log.rig.env,
    measured: dst / src,
    meanLog1pError: error / (((img.width * img.height * 3) / 8) * 3),
  };
  console.log(check.sky);
  if (img.width >= hdr.width) {
    assert.ok(Math.abs(check.sky.measured - log.rig.env) < 0.025);
    assert.ok(check.sky.meanLog1pError < 0.03);
  }
}
const tiles = [];
const width = 428,
  height = width / 2,
  title = 28,
  gutter = 4;
for (const [i, probe] of log.captures.entries()) {
  const img = await load(probe);
  assert.equal(img.width, log.width);
  assert.equal(img.height, log.height);
  if (probe.id === "dome") await compareSky(img);
  for (const name of [
    ...probe.receivers,
    ...log.model.hiddenMeshes,
    ...log.motionExclusion,
  ])
    assert.ok(!probe.includedMeshes.includes(name), name);
  const rgb = Buffer.alloc(img.width * img.height * 3);
  let peak = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      for (let c = 0; c < 3; c++) {
        const channel =
          img.data[4 * ((img.height - 1 - y) * img.width + x) + c];
        assert.ok(Number.isFinite(channel));
        peak = Math.max(peak, channel);
        const linear = Math.max(channel, 0);
        // Display only. The renderer receives the source EXR without tone mapping.
        rgb[(y * img.width + x) * 3 + c] = Math.round(
          255 * Math.pow(linear / (1 + linear), 1 / 2.2),
        );
      }
  assert.equal(peak, probe.peak);
  if (plus) continue; // optics-probes.py already generated its own 14-image sheet.
  const input = await sharp(rgb, {
    raw: { width: img.width, height: img.height, channels: 3 },
  })
    .resize(width, height)
    .png()
    .toBuffer();
  const left = (i % 2) * (width + gutter),
    top = Math.floor(i / 2) * (height + title);
  tiles.push({ input, left, top: top + title });
  const svg =
    '<svg width="' +
    width +
    '" height="' +
    title +
    '"><text x="9" y="20" font-family="sans-serif" font-size="14" fill="white">' +
    probe.id +
    "  /  " +
    probe.includedMeshes.length +
    " static meshes + table</text></svg>";
  tiles.push({ input: Buffer.from(svg), left, top });
}
if (!plus) {
  const notes =
    '<svg width="' +
    width +
    '" height="' +
    height +
    '"><g font-family="sans-serif" fill="white" font-size="15"><text x="25" y="65">Cycles  /  ' +
    log.width +
    " × " +
    log.height +
    "  /  " +
    log.samples +
    ' spp max</text><text x="25" y="100">7 static probes  ·  11 moving meshes excluded</text><text x="25" y="135">EXR half-float, scene-linear</text><text x="25" y="170">Preview only  /  Reinhard + gamma 2.2</text></g></svg>';
  tiles.push({
    input: Buffer.from(notes),
    left: width + gutter,
    top: 3 * (height + title) + title,
  });
  await sharp({
    create: {
      width: width * 2 + gutter,
      height: 4 * (height + title),
      channels: 3,
      background: "#1c2422",
    },
  })
    .composite(tiles)
    .jpeg({ quality: 94 })
    .toFile(path.join(evidence, "probes.jpg"));
}
await fs.writeFile(
  path.join(evidence, "probe-check.json"),
  JSON.stringify(
    { ...check, verified: log.captures.map((p) => p.id) },
    null,
    2,
  ) + "\n",
);
