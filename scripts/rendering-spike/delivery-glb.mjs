// Run from the project root after term-assets.mjs:
// node scripts/rendering-spike/delivery-glb.mjs
// Repack only the trailing image views of the C fixture. No glTF exporter,
// mesh pass or deduplication may change accessor order or material bindings.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { gzipSync } from "node:zlib";
import validator from "gltf-validator";
import sharp from "sharp";

const base = "assets/experiments/electric-bell/build/rendering-spike";
const root = base + "/delivery",
  output = "docs/rendering-evidence/delivery";
const ext = "EXT_texture_webp";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const jsonHash = (o) => hash(JSON.stringify(o));
const gzipBytes = (b) => gzipSync(b, { level: 9 }).length;
const align = (n) => (n + 3) & ~3;
const source = await fs.readFile(base + "/wear-C.glb");
const parse = (bytes) => {
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const jsonEnd = 20 + bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a);
  assert.equal(bytes.readUInt32LE(jsonEnd + 4), 0x004e4942);
  const json = JSON.parse(bytes.toString("utf8", 20, jsonEnd));
  const bin = bytes.subarray(jsonEnd + 8);
  assert.equal(bytes.readUInt32LE(jsonEnd), bin.length);
  assert.equal(json.buffers.length, 1);
  assert.equal(json.buffers[0].byteLength, bin.length);
  return { json, bin };
};
const { json, bin } = parse(source);
const textureToImage = json.textures.map((t) => t.source);
const imageViews = new Set(json.images.map((i) => i.bufferView));
const geometryBytes = Math.min(
  ...json.images.map((i) => json.bufferViews[i.bufferView].byteOffset),
);
const geometry = bin.subarray(0, geometryBytes);
assert.equal(json.images.length, 88);
assert.equal(imageViews.size, json.images.length);
assert.deepEqual(
  [...textureToImage].sort((a, b) => a - b),
  json.images.map((_, i) => i),
);
for (const [i, b] of json.bufferViews.entries()) {
  assert.equal(b.buffer, 0);
  if (!imageViews.has(i))
    assert.ok((b.byteOffset ?? 0) + b.byteLength <= geometry.length);
}
for (const a of json.accessors) assert.ok(!imageViews.has(a.bufferView));
const bindings = json.materials.map((m) => ({
  material: m.name,
  baseColor: m.pbrMetallicRoughness?.baseColorTexture?.index,
  normal: m.normalTexture?.index,
  metallicRoughness: m.pbrMetallicRoughness?.metallicRoughnessTexture?.index,
  occlusion: m.occlusionTexture?.index,
}));
const roles = json.images.map((image, i) => {
  const texture = textureToImage.indexOf(i);
  const role = ["baseColor", "normal", "metallicRoughness"].filter((r) =>
    bindings.some((b) => b[r] === texture),
  );
  assert.equal(role.length, 1, image.name);
  return role[0];
});
function view(file, i) {
  const b = file.json.bufferViews[file.json.images[i].bufferView];
  return file.bin.subarray(b.byteOffset, b.byteOffset + b.byteLength);
}
function pack(images) {
  const doc = structuredClone(json);
  doc.extensionsUsed.push(ext);
  doc.extensionsRequired.push(ext);
  doc.textures.forEach((t, i) => {
    t.name = "delivery-" + i;
    t.extensions = { [ext]: { source: t.source } };
    delete t.source;
  });
  let size = geometry.length;
  doc.images.forEach((im, i) => {
    im.mimeType = "image/webp";
    const b = doc.bufferViews[im.bufferView];
    b.byteOffset = size;
    b.byteLength = images[i].length;
    size += align(b.byteLength);
  });
  doc.buffers[0].byteLength = size;
  const text = Buffer.from(JSON.stringify(doc));
  const end = 20 + align(text.length);
  const bytes = Buffer.alloc(end + 8 + size);
  bytes.write("glTF");
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(end - 20, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  text.copy(bytes, 20);
  bytes.fill(32, 20 + text.length, end);
  bytes.writeUInt32LE(size, end);
  bytes.writeUInt32LE(0x004e4942, end + 4);
  geometry.copy(bytes, end + 8);
  images.forEach((data, i) =>
    data.copy(
      bytes,
      end + 8 + doc.bufferViews[doc.images[i].bufferView].byteOffset,
    ),
  );
  return bytes;
}
// Undo only the changes intrinsic to image packaging, then compare every
// property, including all texture transforms, material extensions and samplers.
function verify(file, images) {
  assert.ok(file.bin.subarray(0, geometry.length).equals(geometry));
  const doc = structuredClone(file.json);
  assert.equal(doc.extensionsUsed.pop(), ext);
  assert.equal(doc.extensionsRequired.pop(), ext);
  doc.buffers[0].byteLength = bin.length;
  doc.textures.forEach((t, i) => {
    assert.equal(t.name, "delivery-" + i);
    assert.deepEqual(t.extensions, { [ext]: { source: textureToImage[i] } });
    t.source = t.extensions[ext].source;
    delete t.extensions;
    delete t.name;
  });
  doc.images.forEach((im, i) => {
    assert.equal(im.mimeType, "image/webp");
    assert.equal(im.bufferView, json.images[i].bufferView);
    assert.ok(view(file, i).equals(images[i]));
    im.mimeType = "image/png";
    const b = doc.bufferViews[im.bufferView],
      orig = json.bufferViews[im.bufferView];
    assert.equal(b.byteOffset % 4, 0);
    b.byteOffset = orig.byteOffset;
    b.byteLength = orig.byteLength;
  });
  assert.deepEqual(doc, json);
}

function settings(profile, name, role) {
  const color = role === "baseColor";
  const brass = name.startsWith("polished_brass-");
  const coil = name.startsWith("enameled_copper-");
  const core = name.startsWith("cast_iron_core-");
  const wood = name.startsWith("walnut_wood-");
  const label = /^(engraved_brass|battery_.*_mat)-/.test(name);
  const rgb = (quality) => ({ quality, smartSubsample: true, effort: 5 });
  const near = (quality) => ({ quality, nearLossless: true, effort: 4 });
  if (profile === "preview") {
    return {
      cap: brass || coil || wood ? 768 : label ? 512 : core ? 256 : 128,
      webp: rgb(brass ? 90 : color ? 78 : 86),
    };
  }
  // VP8L avoids mixing normal XY and independent data channels through 4:2:0.
  // For the quality profile the brass, winding and core data maps stay exact.
  if (profile === "quality") {
    return {
      cap: null,
      webp: color
        ? rgb(brass || coil || wood || label ? 94 : 90)
        : brass || coil || core
          ? { lossless: true, effort: 4 }
          : near(82),
    };
  }
  return {
    cap:
      brass || coil
        ? 1024
        : core
          ? 512
          : wood
            ? color
              ? 1536
              : 1024
            : label
              ? color
                ? 1024
                : 512
              : 256,
    webp: color
      ? rgb(brass || coil || wood || label ? 89 : 84)
      : near(brass || coil ? 82 : core ? 65 : 48),
  };
}

const round = (v) => Number(v.toFixed(5));
async function encode(profile, i) {
  const im = json.images[i],
    role = roles[i];
  const { cap, webp } = settings(profile, im.name, role);
  const png = view({ json, bin }, i);
  const input = sharp(png);
  const { width, height, channels } = await input.metadata();
  assert.equal(channels, 3);
  if (cap)
    input.resize({
      width: cap,
      height: cap,
      fit: "inside",
      withoutEnlargement: true,
      kernel: "lanczos3",
    });
  const { data, info } = await input
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bytes = await sharp(data, { raw: info }).webp(webp).toBuffer();
  const decoded = await sharp(bytes).raw().toBuffer();
  assert.equal(decoded.length, data.length);
  // Measure the codec alone at the output resolution. For a second independent
  // measurement compare decoded texels with the native C fixture at full size.
  let max = 0,
    square = 0;
  for (let j = 0; j < data.length; j++) {
    const d = Math.abs(data[j] - decoded[j]);
    max = Math.max(max, d);
    square += d * d;
  }
  if (webp.lossless) assert.equal(max, 0);
  if (webp.nearLossless)
    assert.ok(
      max <= (webp.quality >= 80 ? 1 : webp.quality >= 60 ? 2 : 4),
      im.name + " max " + max,
    );
  const resized = info.width !== width || info.height !== height;
  const original = resized ? await sharp(png).raw().toBuffer() : data;
  const restored = resized
    ? await sharp(bytes)
        .resize(width, height, { fit: "fill", kernel: "linear" })
        .raw()
        .toBuffer()
    : decoded;
  assert.equal(original.length, restored.length);
  let err = 0,
    rough = 0,
    angle = 0;
  for (let j = 0; j < original.length; j += 3) {
    const dx = original[j] - restored[j],
      dy = original[j + 1] - restored[j + 1],
      dz = original[j + 2] - restored[j + 2];
    err += dx * dx + dy * dy + dz * dz;
    rough += dy * dy;
    if (role === "normal") {
      const a = original[j] - 127.5,
        b = original[j + 1] - 127.5,
        c = original[j + 2] - 127.5;
      const u = a - dx,
        v = b - dy,
        w = c - dz;
      const cosine =
        (a * u + b * v + c * w) /
        Math.sqrt((a * a + b * b + c * c) * (u * u + v * v + w * w));
      angle += Math.acos(Math.min(1, Math.max(-1, cosine)));
    }
  }
  const count = width * height;
  return {
    bytes,
    stats: {
      image: i,
      texture: textureToImage.indexOf(i),
      name: im.name,
      role,
      original: [width, height],
      size: [info.width, info.height],
      originalBytes: png.length,
      bytes: bytes.length,
      webp,
      codecMax: max,
      codecRMSE: round(Math.sqrt(square / data.length)),
      nativeRMSE: round(Math.sqrt(err / original.length)),
      roughnessRMSE:
        role === "metallicRoughness"
          ? round(Math.sqrt(rough / count))
          : undefined,
      meanNormalAngleDeg:
        role === "normal" ? round((angle * 180) / Math.PI / count) : undefined,
    },
  };
}
const report = {
  source: "wear-C.glb",
  sourceSha256: hash(source),
  sourceBytes: source.length,
  geometryBytes: geometry.length,
  geometrySha256: hash(geometry),
  geometryGzipBytes: gzipBytes(geometry),
  nodeCount: json.nodes.length,
  meshCount: json.meshes.length,
  accessorCount: json.accessors.length,
  textureToImage,
  bindings,
  toolchain: {
    node: process.version,
    sharp: sharp.versions.sharp,
    webp: sharp.versions.webp,
    validator: validator.version(),
  },
  metrics:
    "8-bit RGB. codec compares decoded WebP to resized input. native compares linear-resampled WebP to the source PNG grid. Normal angles use normalized tangent-space texels before material scale. gzip level 9.",
  variants: {},
};
await fs.mkdir(root, { recursive: true });
await fs.mkdir(output, { recursive: true });
for (const profile of ["preview", "compact", "quality"]) {
  const all = [];
  for (let i = 0; i < json.images.length; i += 3) {
    all.push(
      ...(await Promise.all(
        json.images.slice(i, i + 3).map((_, j) => encode(profile, i + j)),
      )),
    );
  }
  const images = all.map((e) => e.bytes);
  const bytes = pack(images),
    file = parse(bytes);
  verify(file, images);
  const { issues } = await validator.validateBytes(new Uint8Array(bytes));
  if (issues.numErrors + issues.numWarnings)
    console.error(issues.messages.filter((m) => m.severity < 2).slice(0, 5));
  assert.equal(issues.numErrors + issues.numWarnings, 0);
  const stats = {
    bytes: bytes.length,
    gzipBytes: gzipBytes(bytes),
    imageBytes: images.reduce((s, b) => s + b.length, 0),
    sha256: hash(bytes),
    geometrySha256: hash(file.bin.subarray(0, geometry.length)),
    texturesSha256: jsonHash(file.json.textures),
    materialsSha256: jsonHash(file.json.materials),
    verifiedTextureCount: file.json.textures.length,
    verifiedAllNonImageBytes: true,
    verifiedRestoredJson: true,
    errors: issues.numErrors,
    warnings: issues.numWarnings,
    images: all.map((e) => e.stats),
  };
  if (profile !== "preview")
    assert.equal(stats.texturesSha256, report.variants.preview.texturesSha256);
  console.log(
    profile,
    stats.bytes,
    stats.gzipBytes,
    stats.imageBytes,
    stats.errors,
    stats.warnings,
  );
  await fs.writeFile(root + "/" + profile + ".glb", bytes);
  report.variants[profile] = stats;
}
await fs.writeFile(
  output + "/glb.json",
  JSON.stringify(report, null, 2) + "\n",
);
