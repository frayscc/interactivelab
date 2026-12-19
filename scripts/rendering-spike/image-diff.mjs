import sharp from "sharp";
import fs from "node:fs/promises";
const dir = "docs/rendering-evidence";
const raw = (name) =>
  sharp(`${dir}/${name}.png`)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
const baseline = await raw("production-hammer");
const { width, height, channels } = baseline.info;
const results = {
  roi: "fixed ellipse (560,690), radius (400,300), cap excluded [430..680,390..620], screenshot 1440x900",
  metrics: {},
};
for (const name of [
  "no-probe-hammer",
  "no-anisotropy-hammer",
  "no-normal-hammer",
  "flat-roughness-hammer",
  "studio-hdri-hammer",
  "neutral-hammer",
  "B-hammer",
  "C-hammer",
]) {
  const other = await raw(name);
  let count = 0,
    sum = 0,
    sq = 0;
  const differences = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (
        ((x - 560) / 400) ** 2 + ((y - 690) / 300) ** 2 > 1 ||
        (x >= 430 && x <= 680 && y >= 390 && y <= 620)
      )
        continue;
      const i = (y * width + x) * channels;
      for (let j = 0; j < 3; j++) {
        const v = Math.abs(baseline.data[i + j] - other.data[i + j]);
        sum += v;
        sq += v * v;
        differences.push(v);
        count++;
      }
    }
  differences.sort((a, b) => a - b);
  results.metrics[name] = {
    mae: sum / count,
    rmse: Math.sqrt(sq / count),
    p95: differences[Math.ceil(count * 0.95) - 1],
    count,
  };
}
await fs.writeFile(`${dir}/brass-diff.json`, JSON.stringify(results, null, 2));
console.log(results);
