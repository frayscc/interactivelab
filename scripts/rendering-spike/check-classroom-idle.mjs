// Exercise the actual UI at 1080p. Keep this instrumented draw-count run
// separate from the frame-time and hardware power measurements.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const out = "docs/rendering-evidence/classroom";
const url =
  "http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact";
const groups = ["old", "A", "B", "C", "D", "E"];
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: process.platform === "darwin" ? ["--use-angle=metal"] : [],
});
const log = {
  browser: browser.version(),
  viewport: { width: 1920, height: 1080 },
  method:
    "WebGL2 draw and clear calls for the experiment canvas, including shadow and probe passes. A drawn interval contains at least one draw between two animation callbacks. Callbacks alone do not count as rendered frames. All times in ms.",
  cases: {},
  errors: [],
};

// Observe WebGL submission independently of StageHost.isIdle. Avoid calls to
// getParameter or readPixels during measurement as they can drain the queue.
function instrument() {
  const count = (window.idleAudit = { draws: 0, clears: 0 });
  const proto = WebGL2RenderingContext.prototype;
  for (const name of [
    "clear",
    "drawElements",
    "drawArrays",
    "drawElementsInstanced",
    "drawArraysInstanced",
    "drawRangeElements",
  ]) {
    const native = proto[name];
    proto[name] = function (...args) {
      if (this.canvas.id === "webgl-canvas") {
        if (name === "clear") count.clears++;
        else count.draws++;
      }
      return native.apply(this, args);
    };
  }
}
async function sample(ms) {
  const lab = window.__INTERACTIVE_LAB;
  const state = () => {
    const p = lab.getPhysics(),
      d = lab.getDiagnostics();
    return {
      time: performance.now(),
      ...window.idleAudit,
      idle: d.isIdle,
      dpr: d.dpr,
      renderPhase: window.classroomAudit?.phase,
      probes: window.hybridAudit?.updates,
      playing: p.playing,
      switchClosed: p.switchClosed,
      switchAngle: p.switchAngle,
      stage: p.stage,
      theta: p.theta,
      bellVib: p.bellVib,
      phase: p.bellVibPhase,
      current: p.currentLevel,
      magnetism: p.magnetism,
      spark: p.sparkIntensity,
      screwOffsetMm: p.screwOffsetMm,
      strikes: p.strikeCount,
    };
  };
  const start = state();
  let callbacks = 0,
    drawnIntervals = 0,
    last = start.draws;
  await new Promise((resolve) => {
    function tick() {
      callbacks++;
      if (last !== window.idleAudit.draws) drawnIntervals++;
      last = window.idleAudit.draws;
      if (performance.now() - start.time >= ms) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  const end = state();
  return {
    start,
    end,
    ms: end.time - start.time,
    callbacks,
    drawnIntervals,
    draws: end.draws - start.draws,
    clears: end.clears - start.clears,
    updates: end.probes - start.probes,
  };
}
function checkQuiet(m) {
  assert.ok(m.start.idle && m.end.idle && m.callbacks > 5, JSON.stringify(m));
  assert.equal(m.draws, 0);
  assert.equal(m.clears, 0);
  assert.equal(m.updates, 0);
}
async function test(group) {
  const page = await browser.newPage({
    viewport: log.viewport,
    deviceScaleFactor: 1,
  });
  page.setDefaultTimeout(14000);
  const path = url + (group === "old" ? "" : "&classroom=" + group);
  const entry = (log.cases[group] = { url: path });
  page.on("pageerror", (e) => log.errors.push([group, String(e)]));
  page.on("console", (m) => {
    if (m.type() === "error") log.errors.push([group, m.text().slice(0, 500)]);
  });
  await page.addInitScript(instrument);
  const read = (ms) => page.evaluate(sample, ms);
  const count = () => page.evaluate(() => window.idleAudit.draws);
  const click = (id) => page.locator(id).click();
  const settle = async (since) => {
    await page.waitForFunction((n) => {
      // A capped renderer can skip individual presentation frames.
      // Wait for rest and several consecutive idle callbacks.
      const a = window.idleAudit;
      const quiet =
        a.draws > n &&
        a.draws === a.lastDraws &&
        window.classroomAudit?.phase === "rest" &&
        window.__INTERACTIVE_LAB.getDiagnostics().isIdle;
      a.quiet = quiet ? a.quiet + 1 : 0;
      a.lastDraws = a.draws;
      return a.quiet >= 5;
    }, since);
    return (await count()) - since;
  };
  try {
    await page.goto(path);
    await page.waitForFunction(
      () =>
        window.deliveryAudit?.hdMs &&
        window.__INTERACTIVE_LAB?.getPhysics().strikeCount >= 2,
    );
    assert.equal(
      await page.evaluate(() => window.classroomAudit?.group ?? "old"),
      group,
    );
    entry.running = await read(300);
    assert.ok(entry.running.draws > 0);
    const before = await count();
    await click("#btn-switch");
    await page.waitForFunction(
      () => window.__INTERACTIVE_LAB.getPhysics().switchAngle === 0.92,
    );
    if (group !== "old") await settle(before);
    await page.waitForTimeout(750);
    entry.openingDraws = (await count()) - before;
    assert.ok(entry.openingDraws > 0);
    entry.open = await read(2200);
    const { start, end } = entry.open;
    for (const p of [start, end]) {
      assert.ok(p.playing && !p.switchClosed && p.stage === -1);
      assert.equal(p.switchAngle, 0.92);
      assert.equal(p.theta + p.bellVib + p.current + p.magnetism + p.spark, 0);
    }
    assert.equal(start.strikes, end.strikes);
    assert.ok(
      end.phase > start.phase,
      "Solver should keep integrating while the bell is stopped",
    );
    if (group === "old") {
      assert.ok(entry.open.draws > 0 && !end.idle);
    } else {
      checkQuiet(entry.open);
      // A static open knife must not suppress a user-requested camera move.
      const prior = await count();
      await click('[data-cam="hammer"]');
      entry.cameraDraws = await settle(prior);
      entry.afterCamera = await read(300);
      checkQuiet(entry.afterCamera);
    }
    const openDraws = await count();
    await click("#btn-switch");
    await page.waitForFunction((n) => {
      const p = window.__INTERACTIVE_LAB.getPhysics();
      return (
        p.playing &&
        p.switchClosed &&
        p.switchAngle === 0 &&
        p.strikeCount >= n + 3
      );
    }, end.strikes);
    entry.reclosingDraws = (await count()) - openDraws;
    entry.resumed = await read(400);
    assert.ok(
      entry.reclosingDraws > 0 &&
        entry.resumed.draws > 0 &&
        entry.resumed.end.strikes > entry.resumed.start.strikes,
    );
    if (group !== "old") {
      const prior = await count();
      await click("#btn-play");
      await settle(prior);
      entry.paused = await read(300);
      checkQuiet(entry.paused);
      assert.ok(!entry.paused.end.playing);
      const reset = await count();
      await click("#btn-reset");
      await settle(reset);
      // Single-step after an interrupted cycle must render its final pose.
      const step = await count();
      await click("#btn-step");
      await page.waitForFunction(() => {
        const p = window.__INTERACTIVE_LAB.getPhysics();
        return !p.playing && !p.isStepping && p.stage === 1;
      });
      entry.stepDraws = await settle(step);
      entry.stepped = await read(300);
      checkQuiet(entry.stepped);
      assert.ok(entry.stepped.end.theta > 0);
      const fault = await count();
      await page.evaluate(() =>
        window.__INTERACTIVE_LAB.setFaultMode("screw_too_loose"),
      );
      entry.faultDraws = await settle(fault);
      entry.fault = await read(300);
      assert.equal(entry.fault.end.screwOffsetMm, 1.4);
      checkQuiet(entry.fault);
    }
    console.log(
      group,
      "open draws",
      entry.open.draws,
      "camera",
      entry.cameraDraws,
      "resume strikes",
      entry.resumed.end.strikes - end.strikes,
    );
  } catch (e) {
    console.error(group, await read(40), log.errors);
    throw e;
  } finally {
    await page.close();
  }
}

try {
  const selected = process.argv.slice(2);
  for (const group of selected.length ? selected : groups) {
    assert.ok(groups.includes(group));
    await test(group);
  }
  assert.deepEqual(log.errors, []);
  if (!selected.length) {
    await mkdir(out, { recursive: true });
    await writeFile(out + "/idle.json", JSON.stringify(log, null, 2) + "\n");
  }
} finally {
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}

process.exit(0);
