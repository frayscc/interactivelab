// Run after §13. Only write into the disposable build tree.
import fs from "node:fs/promises";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import sharp from "sharp";
import { FloatType } from "three";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const root = "assets/experiments/electric-bell/build/rendering-spike/";
const dir = root + "delivery/";
await fs.mkdir(dir, { recursive: true });
const read = (path) => fs.readFile(root + path);
const json = async (file) => JSON.parse(await read(file));
const out = (name, data) => fs.writeFile(dir + name, data);
const digest = (b) => createHash("sha256").update(b).digest("hex");
const info = {};
const prior = await json("hybrid/probes.json"),
  extra = await json("optics/probes.json");
const fields = [
  ...extra.probes,
  ...prior.probes.filter((p) => !extra.probes.some((f) => f.id === p.id)),
];
assert.equal(fields.length, 19);
// UV2 stays bit-identical to the previous THREE.Float32BufferAttribute construction.
const source = await json("hybrid/uv.json");
const uv = Buffer.concat(
  Object.values(source).map((arr) =>
    Buffer.from(Float32Array.from(arr).buffer),
  ),
);
await out("uv.f32", uv);
// Reversible delta planes for the half-float AgX LUT.
const lut = await read("hybrid/agx.bin");
const delta = Buffer.alloc(lut.length);
for (let i = 0; i < lut.length / 2; i++) {
  const x =
    lut.readUInt16LE(2 * i) - (i >= 4 ? lut.readUInt16LE(2 * i - 8) : 0);
  delta[i] = x;
  delta[i + lut.length / 2] = x >> 8;
}
await out("color.bin", delta);
const w = 1024,
  h = 1152;
const atlas = Buffer.alloc(w * h * 3);
const tiles = {};
// Small log-encoded copies of the same 19 *static* fields and two light maps.
// Preserve EXRLoader row order. Preview never contains a moving component.
for (const [i, p] of [
  ...fields,
  { file: "indirect.exr" },
  { file: "sky.exr" },
].entries()) {
  const bytes = await read(
    (extra.probes.includes(p) ? "optics/" : "hybrid/") + p.file,
  );
  const im = new EXRLoader()
    .setDataType(FloatType)
    .parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    );
  const name = p.file.slice(0, -4);
  const isProbe = i < fields.length;
  const sw = isProbe ? 256 : 512,
    sh = isProbe ? 128 : 512;
  const x0 = isProbe ? (i % 4) * 256 : (i - 19) * 512,
    y0 = isProbe ? Math.floor(i / 4) * 128 : 640;
  const scale = im.width / sw;
  assert.equal(scale, im.height / sh);
  tiles[name] = [x0, y0, sw, sh];
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const dst = 3 * ((y0 + y) * w + x0 + x);
      const start = (y * im.width + x) * scale * 4;
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++)
            v += im.data[start + (dy * im.width + dx) * 4 + c];
        atlas[dst + c] = Math.min(
          255,
          Math.round(
            15 * Math.log2(1 + (Math.max(0, v) / (scale * scale)) * 128),
          ),
        );
      }
    }
}
await sharp(atlas, { raw: { width: w, height: h, channels: 3 } })
  .webp({ quality: 91, effort: 5, smartSubsample: true })
  .toFile(dir + "first.webp");
await sharp(await read("term-paper.png"))
  .webp({ quality: 91, effort: 5 })
  .toFile(dir + "paper.webp");
await out(
  "layout.json",
  JSON.stringify({
    prior,
    extra,
    tiles,
    lengths: Object.entries(source).map(([k, v]) => [k, v.length]),
  }),
);
info.lut = digest(lut);
info.uv = digest(uv);
if (!process.argv.includes("--common")) {
  function glb(b) {
    const len = b.readUInt32LE(12);
    const js = JSON.parse(b.subarray(20, 20 + len));
    const images = js.textures.map((t, i) => {
      assert.equal(t.name, "delivery-" + i);
      const im = js.images[t.extensions?.EXT_texture_webp?.source ?? t.source];
      const view = js.bufferViews[im.bufferView];
      const start = 28 + len + (view.byteOffset ?? 0);
      return {
        type: im.mimeType,
        data: b.subarray(start, start + view.byteLength),
      };
    });
    return images;
  }
  const first = glb(await read("delivery/preview.glb"));
  for (const tier of ["quality", "compact"]) {
    const full = glb(await read("delivery/" + tier + ".glb"));
    const changed = full.flatMap(({ type, data }, i) =>
      first[i].data.equals(data) ? [] : [{ i, type, data }],
    );
    const list = Buffer.from(
      JSON.stringify(
        changed.map(({ i, type, data }) => [i, type, data.length]),
      ),
    );
    const length = Buffer.alloc(4);
    length.writeUInt32LE(list.length);
    const patch = Buffer.concat([length, list, ...changed.map((v) => v.data)]);
    await out(tier + ".patch", patch);
    info[tier] = {
      imageCount: full.length,
      changed: changed.length,
      bytes: patch.length,
      sha256: digest(patch),
    };
  }
  await fs.writeFile(
    "docs/rendering-evidence/delivery/pack.json",
    JSON.stringify(info, null, 2) + "\n",
  );
}
console.log(info);
