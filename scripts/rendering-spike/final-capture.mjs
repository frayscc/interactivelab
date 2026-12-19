import { chromium } from "playwright";
import fs from "node:fs/promises";
const out = "docs/rendering-evidence";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--use-angle=metal",
    "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling",
  ],
});
const logs = [];
const r = { logs };
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
page.on("pageerror", (e) => logs.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") logs.push(m.text());
});
try {
  await page.goto("http://localhost:5176/scripts/rendering-spike/");
  await page.waitForFunction(() => !!window.spike);
  for (const mode of [
    "production",
    "no-anisotropy",
    "hybrid",
    "hybrid-small",
  ]) {
    await page.evaluate((m) => {
      window.spike.resetClosed();
      return window.spike.mode(m);
    }, mode);
    await page.evaluate(() => window.spike.orbitPose());
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/${mode}-orbit.png` });
    if (mode.startsWith("hybrid")) {
      for (const view of ["overview", "hammer", "magnet"]) {
        await page.evaluate((v) => window.spike.draw(v), view);
        await page.screenshot({ path: `${out}/${mode}-${view}.png` });
      }
      r[mode] = await page.evaluate(() => window.spike.measure(5));
      r[mode + "-strike"] = await page.evaluate(() => window.spike.strike());
      await page.screenshot({ path: `${out}/${mode}-strike.png` });
      await page.evaluate(() => window.spike.opened());
      await page.screenshot({ path: `${out}/${mode}-open.png` });
    }
  }
  await page.goto("http://localhost:5177/scripts/rendering-spike/gpu.html");
  await page.waitForFunction(() => !!window.gpuSpike);
  for (const mode of ["base", "ssr"]) {
    await page.evaluate((m) => window.gpuSpike.configure(m), mode);
    await page.evaluate(() => window.gpuSpike.pose("orbit"));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/gpu-${mode}-orbit.png` });
  }
} catch (e) {
  r.failure = String(e);
} finally {
  await fs.writeFile(
    `${out}/final-capture-metrics.json`,
    JSON.stringify(r, null, 2),
  );
  await browser.close();
}
