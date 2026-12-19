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
  if (m.type() === "error" && !m.text().includes("favicon"))
    logs.push(m.text());
});
const preview = process.argv.includes("--preview");
const term = process.argv.includes("--term");
const plus = process.env.OPTICS === "1";
const hybrid = plus || process.argv.includes("--hybrid");
const prefix = hybrid
  ? plus
    ? "optics/ui"
    : "hybrid/ui"
  : term
    ? "term/ui"
    : preview
      ? "fidelity-ui"
      : "ui";
const result = hybrid
  ? { hybrid: plus ? "Dplus" : "D" }
  : term
    ? { term }
    : { preview };
try {
  await p.goto(
    "http://localhost:5176/?exp=electric-bell" +
      (hybrid
        ? "&wear=D&hybrid=D" + (plus ? "&optics=1" : "")
        : term
          ? "&wear=D"
          : preview
            ? "&look=fidelity"
            : ""),
  );
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB?.experimentId === "electric-bell",
  );
  // Observe actual interpolation before and after mode changes without changing it.
  await p.evaluate(async () => {
    const { StageHost } = await import("/src/core/StageHost.ts");
    const get = StageHost.prototype.getMorph;
    StageHost.prototype.getMorph = function () {
      const m = get.call(this);
      window.lastObservedMorph = m;
      return m;
    };
  });
  await p.waitForTimeout(600);
  await p.screenshot({
    path: `docs/rendering-evidence/${prefix}-overview.png`,
  });
  await p.click("#btn-switch");
  await p.waitForTimeout(550);
  await p.screenshot({ path: `docs/rendering-evidence/${prefix}-open.png` });
  result.open = await p.evaluate(() => window.__INTERACTIVE_LAB.getPhysics());
  await p.click("#btn-tray");
  await p.waitForTimeout(200);
  await p.screenshot({
    path: `docs/rendering-evidence/${prefix}-controls.png`,
  });
  await p.click("#btn-tray");
  const start = Date.now();
  await p.click("#mode-schem");
  // Shader compilation can delay the transition. Observe completion in the
  // real stage without advancing the clock or overriding the interpolation.
  await p.waitForFunction(() => window.lastObservedMorph >= 0.999, undefined, {
    timeout: 15000,
  });
  result.schematicTransitionMs = Date.now() - start;
  await p.screenshot({
    path: `docs/rendering-evidence/${prefix}-schematic.png`,
  });
  result.schematicMorph = await p.evaluate(() => window.lastObservedMorph);
  await p.click("#mode-real");
  if (await p.evaluate(() => window.__INTERACTIVE_LAB.getPhysics().playing))
    await p.click("#btn-play");
  await p.click("#btn-reset");
  await p.mouse.move(2, 2);
  result.idleSamples = [];
  for (let i = 1; i <= 12; i++) {
    await p.waitForTimeout(500);
    result.idleSamples.push(
      await p.evaluate(() => ({
        time: performance.now(),
        morph: window.lastObservedMorph,
        ...window.__INTERACTIVE_LAB.getDiagnostics(),
      })),
    );
  }
  await p.screenshot({ path: `docs/rendering-evidence/${prefix}-reset.png` });
  result.paused = await p.evaluate(() => window.__INTERACTIVE_LAB.getPhysics());
  result.idle = await p.evaluate(() =>
    window.__INTERACTIVE_LAB.getDiagnostics(),
  );
} catch (e) {
  result.failure = String(e);
  process.exitCode = 1;
} finally {
  result.logs = logs;
  if (logs.length) process.exitCode = 1;
  console.log(
    prefix,
    logs,
    result.failure,
    result.idleSamples?.map((s) => s.isIdle),
  );
  await fs.writeFile(
    `docs/rendering-evidence/${prefix}-metrics.json`,
    JSON.stringify(result, null, 2),
  );
  await browser.close();
}
