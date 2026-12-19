import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";

const out = "docs/rendering-evidence";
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
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const result = {
  browser: browser.version(),
  view: "overview",
  seconds: 5,
  logs: [],
  tests: {},
};
p.on("pageerror", (e) => result.logs.push({ type: "error", text: String(e) }));
p.on("console", (m) => {
  if (["error", "warning"].includes(m.type()))
    result.logs.push({ type: m.type(), text: m.text() });
});
const capture = (name) => p.screenshot({ path: out + "/" + name + ".png" });
const prepare = async (query) => {
  await p.goto("http://localhost:5176/scripts/rendering-spike/?" + query);
  await p.waitForFunction(() => !!window.spike);
  return p.evaluate(() => {
    const s = window.spike;
    s.resetClosed();
    const snap = s.snapshot();
    return {
      mountMs: snap.mountMs,
      drawingBuffer: snap.dims,
      exposure: snap.exposure,
      camera: snap.views.overview,
      lights: snap.lights,
      visibleMeshes: snap.nodes.length,
      materials: snap.nodes.filter((n) =>
        ["bell_dome", "coil_bobbin_left", "base_board"].includes(n.name),
      ),
      groundLoad: performance
        .getEntriesByType("resource")
        .filter((r) => r.name.includes("ground-ao.png"))
        .map((r) => ({ bytes: r.encodedBodySize, duration: r.duration })),
    };
  });
};
const pose = (v) =>
  p.evaluate((v) => {
    const s = window.spike;
    if (v === "orbit") s.orbitPose();
    else s.draw(v);
  }, v);
try {
  for (const [name, query] of [
    ["baseline", ""],
    ["fidelity", "look=fidelity"],
  ]) {
    const test = await prepare(query);
    result.tests[name] = test;
    assert.equal(test.visibleMeshes, 45);
    assert.deepEqual(test.drawingBuffer, [1440, 900]);
    for (const v of [
      "overview",
      "hammer",
      "magnet",
      "contact",
      "battery",
      "orbit",
    ]) {
      await pose(v);
      if (name === "fidelity" || v === "overview")
        await capture(name + "-" + v);
    }
    test.strike = await p.evaluate(() => window.spike.strike());
    assert.equal(test.strike.theta, 0.044);
    if (name === "fidelity") await capture(name + "-strike");
    await p.evaluate(() => window.spike.opened());
    if (name === "fidelity") await capture(name + "-open");
    test.open = await p.evaluate(() => window.spike.snapshot().physics);
    assert.equal(test.open.circuitClosed, false);
    for (const motion of ["running", "orbit"]) {
      await p.evaluate(() => {
        window.spike.resetClosed();
        window.spike.draw("overview");
      });
      await p.waitForTimeout(400);
      test[motion] = await p.evaluate(async (motion) => {
        const s = window.spike;
        const hammer = s.model.getObjectByName("hammer_ball");
        const before = hammer.userData.probeUpdates ?? 0;
        const metrics = await s.measure(5, motion);
        return {
          ...metrics,
          probeUpdatesIncludingReset:
            (hammer.userData.probeUpdates ?? 0) - before,
        };
      }, motion);
      const m = test[motion];
      console.log(
        name,
        motion,
        m.fps,
        m.intervals.p95,
        m.gpu,
        m.strikeDelta,
        m.probeUpdatesIncludingReset,
      );
      if (motion === "running") assert.ok(m.strikeDelta > 0);
    }
    if (name === "fidelity") {
      assert.ok(test.running.probeUpdatesIncludingReset > 0);
      assert.equal(test.orbit.probeUpdatesIncludingReset, 0);
    }
  }
  for (const [flag, views] of [
    ["first", ["overview"]],
    ["noGround", ["overview"]],
    ["hard", ["overview", "magnet"]],
    ["noLocal", ["overview", "hammer"]],
    ["noParallax", ["hammer", "magnet"]],
  ]) {
    await prepare("look=fidelity&" + flag);
    for (const v of views) {
      await pose(v);
      await capture("fidelity-" + flag + "-" + v);
    }
  }
  if (!process.argv.includes("--webgl-only")) {
    await p.goto("http://localhost:5177/scripts/rendering-spike/gpu.html");
    await p.waitForFunction(() => !!window.gpuSpike);
    for (const mode of ["base", "gtao", "ssr"]) {
      const test = (result.tests["webgpu-" + mode] = {});
      await p.evaluate((mode) => window.gpuSpike.configure(mode), mode);
      // Record the pipeline's initial compile cost separately from steady state.
      await p.evaluate(() => window.gpuSpike.pose("overview"));
      test.warmup = await p.evaluate(() => window.gpuSpike.measure(2, "run"));
      for (const motion of ["run", "orbit"]) {
        await p.evaluate(() => window.gpuSpike.pose("overview"));
        await p.waitForTimeout(800);
        const m = await p.evaluate(
          (motion) => window.gpuSpike.measure(5, motion),
          motion,
        );
        test[motion === "run" ? "running" : motion] = m;
        console.log(mode, motion, m.fps, m.intervals.p95, m.gpu, m.strikeDelta);
      }
    }
  }
  assert.equal(result.logs.filter((l) => l.type === "error").length, 0);
} catch (e) {
  result.failure = String(e);
  throw e;
} finally {
  console.log(result.logs.slice(0, 4));
  await fs.writeFile(
    out + "/fidelity-metrics.json",
    JSON.stringify(result, null, 2),
  );
  await browser.close();
}
