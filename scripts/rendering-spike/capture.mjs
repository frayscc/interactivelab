import { chromium } from "playwright";
import fs from "node:fs/promises";
const base = process.env.SPIKE_URL ?? "http://localhost:5176";
const output = "docs/rendering-evidence";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--use-angle=metal",
    "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const logs = [];
page.on("pageerror", (e) => logs.push(String(e)));
page.on("console", (m) => {
  if (
    ["error", "warning"].includes(m.type()) &&
    !m.text().includes("404 (Not Found)")
  )
    logs.push(m.type() + ": " + m.text());
});
const results = { browser: browser.version() };
try {
  await page.goto(`${base}/scripts/rendering-spike/`);
  await page.waitForFunction(() => Boolean(window.spike), { timeout: 60000 });
  const snap = await page.evaluate(() => window.spike.snapshot());
  await fs.writeFile(`${output}/scene.json`, JSON.stringify(snap, null, 2));
  async function capture(mode, views) {
    await page.evaluate((m) => window.spike.mode(m), mode);
    for (const view of views) {
      await page.evaluate((v) => window.spike.draw(v), view);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${output}/${mode}-${view}.png` });
    }
  }
  const views = ["overview", "hammer", "magnet", "contact", "battery"];
  await capture("production", views);
  if (!process.argv.includes("--baseline-only")) {
    results.production = await page.evaluate(() => window.spike.measure(5));
    results.orbit = await page.evaluate(() => window.spike.measure(5, "orbit"));
    for (const mode of [
      "no-probe",
      "no-anisotropy",
      "no-normal",
      "flat-roughness",
      "studio-hdri",
      "neutral",
      "gtao",
      "hybrid",
    ]) {
      try {
        await capture(
          mode,
          mode === "gtao" || mode === "studio-hdri" || mode === "hybrid"
            ? ["overview", "hammer", "magnet"]
            : ["hammer"],
        );
        if (mode === "gtao" || mode === "studio-hdri" || mode === "hybrid")
          results[mode] = await page.evaluate(() => window.spike.measure(5));
      } catch (e) {
        logs.push(`${mode}: ${e}`);
      }
    }
    await page.evaluate(() => window.spike.mode("hybrid"));
    await page.evaluate(() => window.spike.opened());
    await page.screenshot({ path: `${output}/hybrid-open.png` });
    await page.evaluate(() => window.spike.mode("production"));
    await page.evaluate(() => window.spike.opened());
    await page.screenshot({ path: `${output}/production-open.png` });
  }
} finally {
  results.logs = logs;
  await fs.writeFile(
    `${output}/webgl-metrics.json`,
    JSON.stringify(results, null, 2),
  );
  await browser.close();
}
