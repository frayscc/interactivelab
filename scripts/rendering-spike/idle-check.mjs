import { chromium } from "playwright";
import fs from "node:fs/promises";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const logs = [];
p.on("pageerror", (e) => logs.push(String(e)));
p.on("console", (m) => {
  if (m.type() === "error") logs.push(m.text());
});
const result = { logs, samples: [] };
try {
  await p.goto("http://localhost:5176/?exp=electric-bell");
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB?.experimentId === "electric-bell",
  );
  await p.click("#btn-play");
  await p.click("#btn-reset");
  await p.mouse.move(2, 2);
  for (let i = 0; i < 12; i++) {
    await p.waitForTimeout(500);
    result.samples.push(
      await p.evaluate(() => ({
        seconds: performance.now() / 1000,
        diag: window.__INTERACTIVE_LAB.getDiagnostics(),
        physics: window.__INTERACTIVE_LAB.getPhysics(),
      })),
    );
  }
} finally {
  await fs.writeFile(
    "docs/rendering-evidence/idle-check.json",
    JSON.stringify(result, null, 2),
  );
  await browser.close();
}
