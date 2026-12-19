// Repeat the full D comparison, omitting one term at a time. Render at the
// same camera in the real WebGL stage. Do not infer performance from readback.
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import sharp from "sharp";
const plus = process.env.OPTICS === "1";
const dir = "docs/rendering-evidence/" + (plus ? "optics" : "hybrid") + "/";
const base = plus ? "Dplus" : "D";
const json = async (name) =>
  JSON.parse(await fs.readFile(dir + name + ".json"));
const d = await json(base),
  ref = await json("difference");
const raw = async (data, [left, top, width, height]) =>
  sharp(data)
    .extract({ left, top, width, height })
    .removeAlpha()
    .raw()
    .toBuffer();
const mae = (a, b) => {
  assert.equal(a.length, b.length);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return Number((total / a.length).toFixed(4));
};
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const log = {
  url: d.url,
  browser: browser.version(),
  units: ref.units,
  views: Object.keys(ref.static),
  samples: {},
};
try {
  for (const flag of plus
    ? [
        "",
        "oldSun",
        "oldBasis",
        "oldRays",
        "noHits",
        "oldProbes",
        "noVisibility",
        "singleFlange",
      ]
    : [
        "",
        "gain=0",
        "noSky",
        "noFillShadow",
        "point",
        "noLut",
        "noDynamic",
        "single",
      ]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(d.url + (flag ? "&" + flag : ""));
    await page.waitForFunction(() => window.spike !== undefined);
    await page.evaluate(
      (poses) => {
        Object.assign(window.spike.views, poses);
        window.spike.resetClosed();
      },
      Object.fromEntries(
        Object.entries(d.images).map(([k, v]) => [k, v.camera]),
      ),
    );
    const results = {};
    for (const [key, rect] of Object.entries(ref.regions)) {
      await page.evaluate(async (key) => {
        for (let i = 0; i < 2; i++) {
          window.spike.draw(key);
          await new Promise(requestAnimationFrame);
        }
        await new Promise(requestAnimationFrame);
      }, key);
      const image = await page.screenshot(),
        sha256 = createHash("sha256").update(image).digest("hex");
      if (!flag) assert.equal(sha256, d.images[key].sha256);
      const region = await raw(image, rect);
      results[key] = {
        sha256,
        toCycles: mae(
          region,
          await raw(dir + "../term/cycles-" + key + ".png", rect),
        ),
        toFull: mae(region, await raw(dir + base + "-" + key + ".png", rect)),
      };
    }
    assert.deepEqual(errors, []);
    const mean = Number(
      (
        Object.values(results).reduce((n, r) => n + r.toCycles, 0) /
        log.views.length
      ).toFixed(4),
    );
    log.samples[flag || "full"] = { mean, results, errors };
    console.log(flag || "full", mean);
    await page.close();
  }
  await fs.writeFile(
    dir + "ablation.json",
    JSON.stringify(log, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
