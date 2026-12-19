import sharp from "sharp";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const dir = "docs/rendering-evidence";
const results = {
  method:
    "Absolute mean of RGB differences, 8-bit sRGB samples in fixed rectangular crops of the original PNG files. Values measure similarity to a chosen rendering. They are not perceptual or photographic ground truth.",
  comparisons: {},
};
async function hash(name) {
  return createHash("sha256")
    .update(await fs.readFile(dir + "/" + name + ".png"))
    .digest("hex");
}
results.original = await hash("production-overview");
results.repeated = await hash("baseline-overview");
results.identicalPanorama = results.original === results.repeated;

for (const [region, view, left, top, width, height] of [
  ["assembly", "overview", 160, 240, 1040, 450],
  ["brass", "hammer", 215, 485, 675, 410],
  ["chrome", "hammer", 788, 244, 104, 107],
  ["windings", "magnet", 330, 250, 695, 300],
  ["contact", "contact", 615, 150, 424, 455],
  ["battery", "battery", 370, 252, 490, 445],
  ["table", "overview", 240, 700, 330, 108],
]) {
  async function crop(mode) {
    return sharp(dir + "/" + mode + "-" + view + ".png")
      .removeAlpha()
      .extract({ left, top, width, height })
      .raw()
      .toBuffer();
  }
  function mae(x, y) {
    assert.equal(x.length, y.length);
    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
    return +(sum / x.length).toFixed(3);
  }
  const a = await crop("production");
  const f = await crop("fidelity");
  const b = await crop("B");
  const c = await crop("C-opt");
  const record = (results.comparisons[region] = {
    view,
    left,
    top,
    width,
    height,
    AtoB: mae(a, b),
    FtoB: mae(f, b),
    AtoC: mae(a, c),
    FtoC: mae(f, c),
  });
  if (view === "hammer") {
    record.omitLocal = mae(f, await crop("fidelity-noLocal"));
    record.omitParallax = mae(f, await crop("fidelity-noParallax"));
  }
  if (view === "overview") {
    record.omitGround = mae(f, await crop("fidelity-noGround"));
    record.standardPCF = mae(f, await crop("fidelity-hard"));
  }
}
console.table(results.comparisons);
await fs.writeFile(
  dir + "/fidelity-diff.json",
  JSON.stringify(results, null, 2),
);
