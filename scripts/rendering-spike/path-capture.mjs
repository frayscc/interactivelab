import { chromium } from "playwright";
import fs from "node:fs/promises";
const out = "docs/rendering-evidence";
const quantized = process.argv.includes("--quantized");
const coat = process.argv.includes("--coat");
const prefix = quantized ? "path-quantized" : coat ? "path-float-coat" : "path";
const b = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--disable-background-timer-throttling"],
});
const page = await b.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const logs = [];
page.on("pageerror", (e) => logs.push(String(e)));
page.on("console", (m) => {
  if (["error", "warning"].includes(m.type()))
    logs.push(m.type() + ": " + m.text());
});
const result = { browser: b.version(), logs };
try {
  await page.goto(
    `http://localhost:5176/scripts/rendering-spike/path.html?quantized=${+quantized}&coat=${+coat}`,
  );
  await page.waitForFunction(() => Boolean(window.pathSpike), {
    timeout: 60000,
  });
  result.initMs = await page.evaluate(() => window.pathSpike.initMs);
  result.convertedAttributes = await page.evaluate(
    () => window.pathSpike.convertedAttributes,
  );
  result.coatDisabled = await page.evaluate(
    () => window.pathSpike.coatDisabled,
  );
  for (const view of ["overview", "hammer"]) {
    await page.evaluate((v) => window.pathSpike.pose(v), view);
    result[view] = {};
    for (const n of quantized || coat ? [1, 8, 32] : [1, 8, 32, 128]) {
      result[view][n] = await page.evaluate(
        (n) => window.pathSpike.samples(n, 25000),
        n,
      );
      await page.screenshot({ path: `${out}/${prefix}-${view}-${n}.png` });
    }
  }
  await page.evaluate(() => window.pathSpike.pose("overview"));
  result.orbit = await page.evaluate(() => window.pathSpike.move());
  await page.screenshot({ path: `${out}/${prefix}-orbit.png` });
  result.mechanical = await page.evaluate(() => window.pathSpike.mechanical());
  result.open = await page.evaluate(() => window.pathSpike.samples(16, 20000));
  await page.screenshot({ path: `${out}/${prefix}-open.png` });
} catch (e) {
  result.failure = String(e);
} finally {
  await fs.writeFile(
    `${out}/${prefix}-metrics.json`,
    JSON.stringify(result, null, 2),
  );
  await b.close();
}
