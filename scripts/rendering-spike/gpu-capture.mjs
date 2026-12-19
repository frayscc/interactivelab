import { chromium } from "playwright";
import fs from "node:fs/promises";
const out = "docs/rendering-evidence";
const b = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--enable-unsafe-webgpu",
    "--use-angle=metal",
    "--disable-background-timer-throttling",
  ],
});
const p = await b.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const logs = [];
p.on("pageerror", (e) => logs.push(String(e)));
p.on("console", (m) => {
  if (
    ["error", "warning"].includes(m.type()) &&
    !m.text().includes("404 (Not Found)") &&
    logs.length < 100
  )
    logs.push(m.type() + ": " + m.text());
});
const r = { browser: b.version(), logs };
try {
  await p.goto("http://localhost:5177/scripts/rendering-spike/gpu.html");
  await p.waitForFunction(() => Boolean(window.gpuSpike), { timeout: 60000 });
  Object.assign(
    r,
    await p.evaluate(() => ({
      revision: window.gpuSpike.revision,
      backend: window.gpuSpike.backend,
      mountMs: window.gpuSpike.mountMs,
      adapter: window.gpuSpike.adapter,
    })),
  );
  for (const mode of ["base", "gtao", "ssr"]) {
    try {
      await p.evaluate((m) => window.gpuSpike.configure(m), mode);
      for (const v of ["overview", "hammer", "magnet"]) {
        await p.evaluate((v) => window.gpuSpike.pose(v), v);
        await p.waitForTimeout(600);
        await p.screenshot({ path: `${out}/gpu-${mode}-${v}.png` });
      }
      r[mode] = await p.evaluate(() => window.gpuSpike.measure(5));
      if (mode === "base" || mode === "ssr") {
        r[mode + "-orbit"] = await p.evaluate(() =>
          window.gpuSpike.measure(3, "orbit"),
        );
        await p.evaluate(() => window.gpuSpike.pose("orbit"));
        await p.screenshot({ path: `${out}/gpu-${mode}-orbit.png` });
      }
    } catch (e) {
      logs.push(`${mode}: ${e}`);
    }
  }
  await p.evaluate(() => {
    window.gpuSpike.configure("base");
    window.gpuSpike.open();
  });
  await p.screenshot({ path: `${out}/gpu-open.png` });
} catch (e) {
  r.failure = String(e);
} finally {
  await fs.writeFile(`${out}/gpu-metrics.json`, JSON.stringify(r, null, 2));
  await b.close();
}
