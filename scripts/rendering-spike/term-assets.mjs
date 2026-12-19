// Build lossless test fixtures. Keep every primitive, tangent, UV and transform from prepare.mjs.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import sharp from "sharp";
import validator from "gltf-validator";
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const build = "assets/experiments/electric-bell/build/rendering-spike";
const output = "docs/rendering-evidence/term";
const dir = build + "/finish";
const input = build + "/decoded.glb";
const hero = new Set([
  "polished_brass",
  "walnut_wood",
  "enameled_copper",
  "cast_iron_core",
]);
const hardware = new Set(
  "machined_brass knurled_brass soft_iron nickel_steel black_oxide_steel bakelite_black crimson_bakelite wire_insulation_red wire_insulation_black battery_left_mat battery_right_mat engraved_brass milled_brass stamped_nickel".split(
    " ",
  ),
);
const custom = new Set(
  "switch_blade binding_posts_brass switch_handle bell_cap_nut battery_holder base_corner_screws binding_posts_caps_black binding_posts_caps_red switch_contacts".split(
    " ",
  ),
);
const channels = ["BaseColor", "MetallicRoughness", "Normal"];
const hash = (b) => createHash("sha256").update(b).digest("hex");
const signature = (doc) => {
  const h = createHash("sha256");
  for (const n of doc.getRoot().listNodes()) {
    h.update(JSON.stringify([n.getName(), n.getWorldMatrix()]));
    for (const p of n.getMesh()?.listPrimitives() ?? []) {
      for (const key of p.listSemantics().sort())
        h.update(key).update(p.getAttribute(key).getArray());
      h.update(p.getIndices().getArray());
    }
  }
  return h.digest("hex");
};
await fs.mkdir(dir, { recursive: true });
await fs.mkdir(output, { recursive: true });
// A fine, cool grey graduated paper for rig D. The roll has a fixed UV space
// in metres, independent of camera projection. No shadows are printed on it.
const paperSize = 2048;
const paper = Buffer.alloc(paperSize * paperSize);
let seed = 4133;
const rand = () =>
  (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
for (let y = 0; y < paperSize; y++) {
  for (let x = 0; x < paperSize; x++) {
    const s = (x + 0.5) / paperSize - 0.5,
      t = (y + 0.5) / paperSize - 0.5;
    const wash = Math.exp(
      -(((s + 0.19) / 0.42) ** 2 + ((t + 0.11) / 0.45) ** 2),
    );
    paper[y * paperSize + x] = Math.round(
      162 +
        86 * wash +
        7 *
          Math.min(1, 24 * (0.5 - Math.max(Math.abs(s), Math.abs(t)))) *
          (rand() + rand() - 1),
    );
  }
}
await sharp(paper, {
  raw: { width: paperSize, height: paperSize, channels: 1 },
})
  .toColourspace("b-w")
  .png()
  .toFile(build + "/term-paper.png");
const source = await io.read(input);
// Four zero-length tangent vectors are exposed by dequantizing the production
// Meshopt file. Supply a deterministic basis in ALL fixtures, including the
// clean control. The source GLB and historical decoded.glb stay untouched.
const repairs = [];
for (const mesh of source.getRoot().listMeshes())
  for (const p of mesh.listPrimitives()) {
    const t = p.getAttribute("TANGENT"),
      normal = p.getAttribute("NORMAL");
    if (!t) continue;
    for (let i = 0; i < t.getCount(); i++) {
      const [x, y, z, w] = t.getElement(i, []);
      if (Math.hypot(x, y, z) > 0) continue;
      const n = normal.getElement(i, []);
      const axis = Math.abs(n[0]) < 0.9 ? 0 : 1;
      const dir = n.map((v, k) => Number(axis === k) - v * n[axis]);
      t.setElement(i, [...dir.map((v) => v / Math.hypot(...dir)), w]);
      repairs.push({ mesh: mesh.getName(), index: i });
    }
  }
const baseline = signature(source);
const table = {};
for (const node of source.getRoot().listNodes()) {
  if (!node.getMesh()) continue;
  const m = node.getMesh().listPrimitives()[0].getMaterial();
  const name = m.getName().split(".")[0];
  if (!hero.has(name) && !hardware.has(name)) continue;
  const part = custom.has(node.getName()) ? node.getName() : "";
  const id = part || name;
  if (Object.hasOwn(table, id)) continue;
  const maps = {};
  for (const ch of channels) {
    const tex = m["get" + ch + "Texture"]();
    if (!tex) continue;
    const file = name + "-" + ch + ".png";
    await fs.writeFile(dir + "/" + file, tex.getImage());
    maps[ch] = file;
  }
  table[id] = {
    name,
    part,
    maps,
    factor: m.getBaseColorFactor().slice(0, 3),
    hero: hero.has(name),
  };
}
await fs.writeFile(dir + "/jobs.json", JSON.stringify(table, null, 2));
const report = {
  sourceSha256: hash(await fs.readFile("public/models/electric-bell.glb")),
  geometry: baseline,
  repairs,
  variants: {},
};
if (process.argv.includes("--extract")) process.exit();
for (const mode of ["A", "B", "C"]) {
  if (mode !== "A")
    execFileSync(
      process.env.TERM_PYTHON || build + "/venv/bin/python",
      ["scripts/rendering-spike/term-finish.py", mode],
      { stdio: "inherit" },
    );
  const doc = await io.readBinary(await io.writeBinary(source));
  const root = doc.getRoot();
  const materials = new Map();
  if (mode !== "A") {
    // Clone per-use materials before modifying shared slots. Preserve the semantic prefix
    // used by upgradeBellMaterials and by Blender, including when a part is singled out.
    for (const n of root.listNodes()) {
      if (!custom.has(n.getName())) continue;
      const p = n.getMesh().listPrimitives()[0],
        orig = p.getMaterial();
      const copy = orig
        .clone()
        .setName(orig.getName().split(".")[0] + "." + n.getName());
      p.setMaterial(copy);
      materials.set(n.getName(), copy);
    }
    for (const m of root.listMaterials()) {
      if (!m.listParents().some((p) => p.propertyType === "Primitive")) {
        m.dispose();
        continue;
      }
      if (![...materials.values()].includes(m))
        materials.set(m.getName().split(".")[0], m);
    }
    for (const [id, job] of Object.entries(table)) {
      const m = materials.get(id);
      assert.ok(m, id);
      for (const ch of channels) {
        if (ch === "Normal" && !job.maps.Normal) continue;
        const bytes = await fs.readFile(
          dir + "/" + mode + "-" + id + "-" + ch + ".png",
        );
        const t = doc
          .createTexture(id + "-" + ch)
          .setImage(bytes)
          .setMimeType("image/png");
        m["set" + ch + "Texture"](t);
        if (ch === "BaseColor") {
          m.setBaseColorFactor([1, 1, 1, 1]);
          if (!job.maps.BaseColor) {
            const info = m.getMetallicRoughnessTextureInfo();
            m.getBaseColorTextureInfo().copy(info, (obj) => obj.clone());
          }
        }
        if (ch === "MetallicRoughness" && m.getOcclusionTexture())
          m.setOcclusionTexture(t);
      }
    }
    for (const t of root.listTextures())
      if (t.listParents().length === 1) t.dispose();
  }
  const bytes = await io.writeBinary(doc);
  const readback = await io.readBinary(bytes);
  assert.equal(signature(readback), baseline);
  const issues = (await validator.validateBytes(bytes)).issues;
  const stats = (report.variants[mode] = {
    bytes: bytes.length,
    sha256: hash(bytes),
    geometry: signature(readback),
    errors: issues.numErrors,
    warnings: issues.numWarnings,
    materials: root.listMaterials().length,
    processed: mode === "A" ? [] : Object.keys(table),
    textures: root.listTextures().length,
  });
  console.log(
    mode,
    bytes.length,
    issues.numErrors,
    issues.numWarnings,
    issues.messages.filter((m) => m.severity < 2).slice(0, 3),
  );
  assert.equal(issues.numErrors + issues.numWarnings, 0);
  await fs.writeFile(build + "/wear-" + mode + ".glb", bytes);
}
await fs.writeFile(output + "/assets.json", JSON.stringify(report, null, 2));
