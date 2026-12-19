import sharp from "sharp";
import fs from "node:fs/promises";
const dir = "docs/rendering-evidence";
async function sheet(output, rows) {
  const w = 480,
    h = 300,
    labelH = 29,
    images = [];
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const n = rows[y][x];
      if (!n) continue;
      try {
        await fs.access(`${dir}/${n}.png`);
      } catch {
        continue;
      }
      const tile = await sharp(`${dir}/${n}.png`).resize(w, h).png().toBuffer();
      const label = Buffer.from(
        `<svg width="${w}" height="${labelH}"><rect width="100%" height="100%" fill="#222"/><text x="10" y="20" fill="white" font-size="14" font-family="sans-serif">${n}</text></svg>`,
      );
      images.push(
        { input: tile, left: x * w, top: y * (h + labelH) + labelH },
        { input: label, left: x * w, top: y * (h + labelH) },
      );
    }
  }
  await sharp({
    create: {
      width: Math.max(...rows.map((r) => r.length)) * w,
      height: rows.length * (h + labelH),
      channels: 3,
      background: "#222",
    },
  })
    .composite(images)
    .jpeg({ quality: 90 })
    .toFile(`${dir}/${output}.jpg`);
}
await sheet(
  "ABC-comparison",
  ["overview", "hammer", "magnet", "contact", "battery"].map((v) => [
    `production-${v}`,
    `B-${v}`,
    `C-opt-${v}`,
  ]),
);
await sheet("brass-ablation", [
  ["production-hammer", "no-probe-hammer", "no-anisotropy-hammer"],
  ["no-normal-hammer", "flat-roughness-hammer", "studio-hdri-hammer"],
  ["neutral-hammer", "B-hammer", "C-hammer"],
]);
await sheet("realtime-comparison", [
  ["production-overview", "studio-hdri-overview", "gtao-overview"],
  ["hybrid-small-overview", "gpu-base-overview", "gpu-gtao-overview"],
  ["gpu-ssr-overview", "path-overview-32", "path-overview-128"],
]);

await sheet(
  "scan-material-comparison",
  ["hammer", "magnet", "battery"].map((v) => [
    `C-light-${v}`,
    `C-${v}`,
    `C-opt-${v}`,
  ]),
);

await sheet("brass-direction", [
  ["production-hammer", "axis-flip-hammer", "axis-project-hammer"],
  ["no-anisotropy-hammer", "axis-low-hammer", "B-hammer"],
  ["production-orbit", "axis-project-orbit", "axis-low-orbit"],
]);

await sheet(
  "fidelity-comparison",
  ["overview", "hammer", "magnet", "contact", "battery"].map((view) => [
    "production-" + view,
    "fidelity-" + view,
    "C-opt-" + view,
  ]),
);
await sheet("fidelity-variants", [
  ["fidelity-hard-overview", "fidelity-noGround-overview", "fidelity-overview"],
  ["fidelity-noLocal-hammer", "fidelity-noParallax-hammer", "fidelity-hammer"],
  ["fidelity-open", "fidelity-strike", "fidelity-orbit"],
]);
await sheet("fidelity-ui", [
  ["fidelity-ui-overview", "fidelity-ui-open"],
  ["fidelity-ui-schematic", "fidelity-ui-controls"],
  ["ui-reset", "fidelity-ui-reset"],
]);
