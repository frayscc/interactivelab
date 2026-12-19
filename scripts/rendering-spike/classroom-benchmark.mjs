// Benchmark the real shell, including the solver, UI, labels and all WebGL
// passes. One visible WebGL page per machine. Do not capture other views in parallel.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
const out = "docs/rendering-evidence/classroom/";
const m4 = process.platform === "darwin" && process.arch === "arm64";
const power = m4 && !process.env.FPS_ONLY;
const seconds = Number(process.env.SECS || 6);
const directory = out + (process.env.BENCH_NAME || process.platform);
const ids = process.argv.slice(2);
const url =
  "http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact";
const viewport = { width: 1920, height: 1080 };
const launch = {
  channel: process.platform === "win32" ? "msedge" : "chrome",
  args: m4 ? ["--use-angle=metal"] : [],
};
const browser = await chromium.launch(launch);
const path = directory + ".json";
const log = {
  browser: browser.version(),
  platform: process.platform,
  os: os.release(),
  cpu: os.cpus()[0].model,
  viewport,
  deviceScaleFactor: 1,
  seconds,
  method:
    "Frame timestamps (rAF clock) for actual stage draws within each hardware sample window. GPU query measures WebGL elapsed time, CPU covers renderer submission. Energy and utilization are system-wide, not per page. Travel cycles built-in camera moves while ringing. No other test tabs.",
  runs: [],
  errors: [],
};
const save = () => writeFile(path, JSON.stringify(log, null, 2) + "\n");
const stats = (values) => {
  const a = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!a.length) return null;
  return {
    n: a.length,
    mean: a.reduce((x, y) => x + y, 0) / a.length,
    p95: a[Math.ceil(0.95 * a.length) - 1],
    max: a.at(-1),
  };
};
async function readHardware(s) {
  if (!power) {
    const startEpochMs = Date.now();
    await delay(s * 1000);
    return {
      startEpochMs,
      endEpochMs: Date.now(),
      gpuWatts: null,
      gpuBusyPct: null,
    };
  }
  const r = await promisify(execFile)(
    "python3",
    ["scripts/rendering-spike/gpu-power.py", String(s)],
    { timeout: Math.ceil(s * 1000) + 7000 },
  );
  return JSON.parse(r.stdout);
}
async function test(name) {
  const [group, ...flags] = name.split("+");
  assert.ok(
    flags.every((f) =>
      [
        "oldRays",
        "point",
        "noFillShadow",
        "fixedLoops",
        "uniformLoops",
        "studioOnly",
      ].includes(f),
    ),
  );
  const legacy = group === "old";
  assert.ok(legacy || /^[A-E]$/.test(group));
  const p = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const link =
    url +
    (legacy ? "" : "&classroom=" + group + "&timings") +
    flags.map((f) => "&" + f).join("");
  const run = {
    group,
    link,
    directLoop: flags.includes("uniformLoops") ? "uniform" : "constant",
  };
  log.runs.push(run);
  p.on("pageerror", (e) => log.errors.push([group, String(e)]));
  p.on("console", (m) => {
    if (m.type() === "error") log.errors.push([group, m.text().slice(0, 360)]);
  });
  try {
    await p.goto(link);
    await p.waitForFunction(() => window.deliveryAudit?.hdMs);
    await delay(2600);
    run.renderer = await p.evaluate(() => {
      const gl = document.querySelector("#webgl-canvas").getContext("webgl2");
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      return dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
    });
    const read = () =>
      p.evaluate(() => {
        const lab = window.__INTERACTIVE_LAB;
        const a = window.classroomAudit;
        const m = lab.getPhysics();
        const c = document.querySelector("#webgl-canvas");
        return {
          now: performance.timeOrigin + performance.now(),
          visible: !document.hidden,
          closed: m.switchClosed,
          playing: m.playing,
          strikes: m.strikeCount,
          diagnostics: lab.getDiagnostics(),
          width: c.width,
          height: c.height,
          probes: { ...window.hybridAudit.probeUpdates },
          config: a?.state,
          frames: a?.frames,
          skipped: a?.skips,
          shadowRefreshes: a?.partialShadows,
          shadowArea: a?.area,
          disjoint: a?.getDisjoint(),
        };
      });
    async function measure(label, s) {
      const start = await read();
      const hw = await readHardware(s);
      const end = await read();
      await delay(200);
      const rows = await p.evaluate(
        ([a, b]) =>
          window.classroomAudit?.records.filter((r) => r.t >= a && r.t < b) ??
          [],
        [hw.startEpochMs, hw.endEpochMs],
      );
      const gaps = rows.slice(1).map((r, i) => r.t - rows[i].t);
      const intervals = stats(gaps);
      const result = (run[label] = {
        start,
        end,
        hw,
        frames: rows.length,
        fps: intervals ? 1000 / intervals.mean : legacy ? null : 0,
        intervals,
        over40: gaps.filter((x) => x > 40).length,
        cpu: stats(rows.map((r) => r.cpu)),
        gpu: stats(rows.map((r) => r.gpu)),
        dprs: [...new Set(rows.map((r) => r.dpr))],
        levels: [...new Set(rows.map((r) => r.level))],
        disjoint: end.disjoint - start.disjoint || 0,
        frameLog: rows.map((r) => [
          +(r.t - hw.startEpochMs).toFixed(2),
          +r.cpu.toFixed(3),
          r.gpu == null ? null : +r.gpu.toFixed(4),
          r.dpr,
          r.level,
        ]),
      });
      console.log(
        name,
        label,
        "fps",
        result.fps?.toFixed(2),
        "P95",
        intervals?.p95.toFixed(2),
        "gpu",
        result.gpu?.mean.toFixed(2),
        "busy",
        hw.gpuBusyPct?.toFixed(1),
        "W",
        hw.gpuWatts?.toFixed(3),
        result.dprs,
        result.levels,
      );
      assert.ok(start.visible && end.visible);
      assert.ok(
        start.now <= hw.startEpochMs + 4 && end.now >= hw.endEpochMs - 4,
      );
      if (label === "open") {
        assert.equal(end.strikes, start.strikes);
        assert.equal(end.closed, false);
        assert.equal(end.diagnostics.isIdle, !legacy);
        if (!legacy) assert.equal(end.frames, start.frames);
      } else {
        assert.ok(result.fps > 0 && end.strikes > start.strikes);
        assert.ok(rows.every((r) => r.phase === "motion"));
      }
      await save();
    }
    if (!legacy) {
      await measure("ring", seconds);
      if (process.env.RING_ONLY) return;
      await p.evaluate(() => {
        let i = 0;
        function next() {
          window.__INTERACTIVE_LAB.flyTo(
            ["hammer", "magnet", "battery", "contact", "overview"][i++ % 5],
          );
        }
        next();
        window.tour = setInterval(next, 610);
      });
      await delay(1250);
      await measure("travel", seconds);
      if (process.env.SKIP_OPEN) return;
      await p.evaluate(() => {
        clearInterval(window.tour);
        window.__INTERACTIVE_LAB.flyTo("overview");
      });
      await delay(900);
    }
    await p.locator("#btn-switch").click();
    await p.mouse.move(1, 1);
    await delay(1900);
    await measure("open", Math.min(seconds, 3));
  } finally {
    await p.close();
  }
}
try {
  await mkdir(out, { recursive: true });
  for (const group of ids.length ? ids : ["old", "A", "E", "B", "D", "C"])
    await test(group);
  assert.deepEqual(log.errors, []);
} finally {
  await save();
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}
process.exit(0);
