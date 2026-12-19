import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const report = await fs.readFile(
  "docs/rendering-technology-evaluation.md",
  "utf8",
);
const references = new Set(
  [...report.matchAll(/\]\(([^)]+)\)/g)]
    .map((m) => m[1])
    .filter((url) => !url.startsWith("http")),
);
let count = 0;
for (const link of references) {
  const name = path.resolve("docs", link);
  if (name.endsWith(".webp")) {
    const source = name.replace(/\.webp$/, ".png");
    // Some historical probes, notably WebGPU r170, have separate launchers.
    // Keep their existing evidence when only a subset of the captures was run.
    const exists = await fs.access(source).then(
      () => true,
      () => false,
    );
    if (exists) {
      await sharp(source).webp({ quality: 96, effort: 4 }).toFile(name);
      count++;
    }
  }
  await fs.access(name);
}
console.log(
  `Updated ${count} WebP images. Verified ${references.size} local references.`,
);
