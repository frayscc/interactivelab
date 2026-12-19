import { chromium } from "playwright";
import fs from "node:fs/promises";
const out = "docs/rendering-evidence";
const b = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--disable-background-timer-throttling"],
});
const p = await b.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const logs = [];
p.on("pageerror", (e) => logs.push(String(e)));
p.on("console", (m) => {
  if (["error", "warning"].includes(m.type()))
    logs.push(m.type() + ": " + m.text());
});
const r = { logs };
try {
  await p.goto("http://localhost:5176/scripts/rendering-spike/");
  await p.waitForFunction(() => Boolean(window.spike));
  for (const mode of ["no-anisotropy", "hybrid-small", "gtao-msaa"]) {
    await p.evaluate((m) => window.spike.mode(m), mode);
    for (const view of ["overview", "hammer", "magnet"]) {
      await p.evaluate((v) => window.spike.draw(v), view);
      await p.waitForTimeout(250);
      await p.screenshot({ path: `${out}/${mode}-${view}.png` });
    }
    r[mode] = await p.evaluate(() => window.spike.measure(5));
  }
  for (const mode of ["production", "hybrid-small"]) {
    await p.evaluate((m) => window.spike.mode(m), mode);
    r[mode + "-strike"] = await p.evaluate(() => window.spike.strike());
    await p.screenshot({ path: `${out}/${mode}-strike.png` });
    await p.evaluate(() => window.spike.opened());
    await p.screenshot({ path: `${out}/${mode}-open.png` });
  }
} catch (e) {
  r.failure = String(e);
} finally {
  await fs.writeFile(`${out}/extra-metrics.json`, JSON.stringify(r, null, 2));
  await b.close();
}
