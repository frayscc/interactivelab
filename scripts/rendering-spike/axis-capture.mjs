import { chromium } from "playwright";
import fs from "node:fs/promises";
import sharp from "sharp";
const out = "docs/rendering-evidence";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const result = { logs: [], tests: {} };
p.on("pageerror", (e) => result.logs.push(String(e)));
p.on("console", (m) => {
  if (["error", "warning"].includes(m.type())) result.logs.push(m.text());
});
const raw = (name) =>
  sharp(out + "/" + name + "-hammer.png")
    .removeAlpha()
    .raw()
    .toBuffer();
const base = await raw("production");
const offline = await raw("B");
function diff(a, b) {
  let sum = 0,
    n = 0;
  for (let y = 0; y < 900; y++)
    for (let x = 0; x < 1440; x++) {
      if (
        ((x - 560) / 400) ** 2 + ((y - 690) / 300) ** 2 > 1 ||
        (x >= 430 && x <= 680 && y >= 390 && y <= 620)
      )
        continue;
      const k = (y * 1440 + x) * 3;
      for (let c = k; c < k + 3; c++) {
        sum += Math.abs(a[c] - b[c]);
        n++;
      }
    }
  return sum / n;
}
try {
  for (const [name, params] of [
    ["axis-flip", "axis=flip"],
    ["axis-project", "axis=project"],
    ["axis-low", "axis=project&strength=.045"],
  ]) {
    await p.goto("http://localhost:5176/scripts/rendering-spike/?" + params);
    await p.waitForFunction(() => !!window.spike);
    for (const v of ["overview", "hammer", "orbit"]) {
      await p.evaluate(
        (v) =>
          v === "orbit" ? window.spike.orbitPose() : window.spike.draw(v),
        v,
      );
      await p.screenshot({ path: out + "/" + name + "-" + v + ".png" });
    }
    const snap = await p.evaluate(() => window.spike.snapshot());
    const brass = snap.nodes.find((m) => m.name === "bell_dome");
    result.tests[name] = {
      params,
      anisotropy: brass.anisotropy,
      roughness: brass.roughness,
    };
  }
  for (const name of [
    "production",
    "no-anisotropy",
    "axis-flip",
    "axis-project",
    "axis-low",
    "no-probe",
    "studio-hdri",
  ]) {
    const image = await raw(name);
    result.tests[name] = {
      ...result.tests[name],
      maeFromA: diff(base, image),
      maeFromB: diff(offline, image),
    };
  }
  result.hdriChangeUnderGlobalReflectionMAE = diff(
    await raw("no-probe"),
    await raw("studio-hdri"),
  );
  console.log(result);
  if (result.logs.length) throw Error("Inspect browser console");
} finally {
  await fs.writeFile(
    out + "/axis-comparison.json",
    JSON.stringify(result, null, 2),
  );
  await browser.close();
}
