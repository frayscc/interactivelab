import fs from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dequantize } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp from "sharp";
import validator from "gltf-validator";
import { createHash } from "node:crypto";

const out = "assets/experiments/electric-bell/build/rendering-spike";
await fs.mkdir(out, { recursive: true });
const bytes = await fs.readFile("public/models/electric-bell.glb");
const valid = await validator.validateBytes(new Uint8Array(bytes), {
  uri: "electric-bell.glb",
});
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
await MeshoptDecoder.ready;
const doc = await io.read("public/models/electric-bell.glb");
const root = doc.getRoot();
const stats = {
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
  errors: valid.issues.numErrors,
  warnings: valid.issues.numWarnings,
  textures: root.listTextures().length,
  triangles: 0,
};
for (const mesh of root.listMeshes())
  for (const p of mesh.listPrimitives())
    stats.triangles +=
      (p.getIndices() ?? p.getAttribute("POSITION")).getCount() / 3;
for (const tex of root.listTextures())
  if (tex.getMimeType() === "image/webp")
    tex
      .setImage(await sharp(tex.getImage()).png().toBuffer())
      .setMimeType("image/png");
for (const ext of root.listExtensionsUsed())
  if (
    ["EXT_meshopt_compression", "EXT_texture_webp"].includes(ext.extensionName)
  )
    ext.dispose();
await doc.transform(dequantize());
await io.write(`${out}/decoded.glb`, doc);
await fs.writeFile(
  "docs/rendering-evidence/asset.json",
  JSON.stringify(stats, null, 2),
);
console.log(stats);
