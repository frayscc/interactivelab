// Read only. No GLBs, PNGs, browser, native hardware counters or npm packages.
// Optional positional arguments select alternative hardware runs, e.g.
// node scripts/rendering-spike/check-classroom-evidence.mjs m4-uniform m4-uniform-reverse
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const base = new URL(
  "../../docs/rendering-evidence/classroom/",
  import.meta.url,
);
const read = (file) => readFile(new URL(file, base));
async function load(name, optional = false) {
  try {
    const data = JSON.parse(await read(name + ".json"));
    if ("errors" in data) assert.deepEqual(data.errors, [], name);
    return data;
  } catch (error) {
    if (!optional || error.code !== "ENOENT") throw error;
    console.log(name + ".json absent, skipped");
  }
}
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (value) => assert.match(value, /^[0-9a-f]{64}$/);
function near(actual, expected, tolerance = 1e-7) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    actual + " vs " + expected,
  );
}
const ids = [..."ABCDE"],
  phases = ["motion", "rest"];
const viewport = { width: 1920, height: 1080 },
  dims = Object.values(viewport);
const baseline = await load("../delivery/motion-compact/motion-D");
const reference = await load("../delivery/compact");
const original = await load("A"),
  originalMotion = await load("motion-A/motion-D");
const report = await load("difference");
const views = [...Object.keys(reference.images), "rebound"];
const square = (n) => [n, n];
function settings(id, phase) {
  const [light, reflection] =
    id === "B"
      ? [1, 0]
      : phase === "motion" && id === "D"
        ? [9, 32]
        : phase === "motion" && id === "E"
          ? [5, 16]
          : [16, 96];
  return { phase, level: 0, cap: id === "E" ? 30 : 0, light, reflection };
}
function checkLink(url, id) {
  const params = new URL(url).searchParams;
  assert.equal(params.get("classroom"), id === "old" ? null : id);
  assert.equal(params.get("delivery"), "compact");
  assert.ok(params.has("oldSun") && !params.has("direct"));
}
function checkSwap(a) {
  assert.equal(a.tier, "compact");
  assert.ok(
    !a.direct &&
      !a.error &&
      a.swaps === 1 &&
      a.hdMs > a.readyMs &&
      a.readyMs > 0,
  );
}

function checkMotion(m, id, key, fill) {
  checkLink(m.url, id);
  checkSwap(m.delivery);
  assert.deepEqual([m.width, m.height], dims);
  assert.equal(m.profile.group, id);
  assert.deepEqual(m.profile.state, settings(id, "motion"));
  assert.deepEqual(m.start.dynamic, baseline.start.dynamic);
  assert.deepEqual(m.start.lightMapped, baseline.start.lightMapped);
  assert.deepEqual(m.start.depth, key);
  assert.deepEqual(m.start.fillDepth, fill);
  const probes = Object.keys(baseline.start.cubeFaces);
  assert.equal(probes.length, 7);
  for (const p of probes)
    assert.deepEqual(m.start.cubeFaces[p], [
      ...square(id === "E" ? 128 : 192),
      6,
    ]);
  const s = m.summary;
  assert.deepEqual([s.checks, s.historyChecks], [48, 20]);
  assert.deepEqual(s.changed, baseline.summary.changed);
  assert.deepEqual(
    [
      s.forcedColorPixels,
      s.forcedShadowTexels,
      s.forcedFillTexels,
      s.forcedCubeTexels,
    ],
    [0, 0, fill ? 0 : undefined, 0],
  );
  assert.deepEqual(
    [s.colorChanges, s.shadowChanges, s.fillChanges, s.historyFailures],
    [[], [], fill ? [] : undefined, []],
  );
  assert.deepEqual(Object.keys(m.samples), Object.keys(baseline.samples));
  assert.equal(Object.keys(m.samples).length, 48);
  const clean = { pixels: 0, max: 0 };
  let active = 0;
  for (const [name, r] of Object.entries(m.samples)) {
    const prior = baseline.samples[name];
    assert.equal(r.pose, prior.pose, id + " " + name);
    if (id === "C")
      assert.equal(r.first, originalMotion.samples[name].first, name);
    assert.deepEqual(r.color, clean);
    assert.deepEqual(r.depth, clean);
    assert.deepEqual(r.fillDepth, fill ? clean : undefined);
    for (const hash of [r.first, r.shadow, ...(fill ? [r.fillShadow] : [])])
      digest(hash);
    if (!fill) assert.equal(r.fillShadow, undefined);
    // The schematic transition deliberately disables reflection capture.
    const live = r.morph < 0.35;
    assert.equal(r.forced.updates - r.regular.updates, live ? 7 : 0);
    if (!live) {
      assert.equal(r.cubes, undefined);
      continue;
    }
    active++;
    assert.deepEqual(Object.keys(r.cubes), probes);
    for (const p of probes) {
      const cube = r.cubes[p];
      assert.equal(r.forced.probes[p] - r.regular.probes[p], 1);
      assert.ok(cube.pixels === 0 && cube.occupied > 0);
      digest(cube.sha256);
    }
  }
  assert.equal(active, 40);
  // Recheck the paired hashes, independently of the saved comparison flags.
  assert.equal(m.history.length, 20);
  for (const [i, entry] of m.history.entries()) {
    const { a, b } = baseline.history[i];
    assert.deepEqual([entry.a, entry.b], [a, b]);
    const x = m.samples[a],
      y = m.samples[b];
    for (const field of ["pose", "first", "shadow", "fillShadow", "cubes"]) {
      const flag = field === "first" ? "rgba" : field;
      assert.equal(entry[flag], x[field] === undefined ? undefined : true);
      assert.deepEqual(x[field], y[field], [id, a, b, field].join(" "));
    }
  }
}

const lookup = JSON.parse(
  (await read("index.html"))
    .toString()
    .match(
      /<script id="frames" type="application\/json">([\s\S]*?)<\/script>/,
    )[1],
);
for (const id of ids) {
  const key = square(id === "D" ? 3072 : id === "E" ? 2048 : 4096);
  const fill = id === "B" ? undefined : square(key[0] / 2);
  checkMotion(await load("motion-" + id + "/motion-D"), id, key, fill);
  const log = await load(id);
  checkLink(log.url, id);
  checkSwap(log.delivery);
  assert.deepEqual(log.dims, dims);
  assert.equal(log.id, id);
  assert.equal(log.triangles, 72224);
  assert.equal(log.restMatrices, reference.restMatrices);
  for (const phase of phases) {
    assert.equal(Object.keys(log[phase]).length, 12);
    for (const view of views) {
      const name = [id, phase, view].join("-"),
        image = log[phase][view],
        ref = original.motion[view];
      assert.equal(image.group, id);
      assert.equal(image.phase, phase);
      assert.deepEqual(image.settings, settings(id, phase));
      assert.deepEqual(image.buffer, dims);
      assert.deepEqual(
        image.shadows.filter(([w]) => w),
        fill ? [key, fill] : [key],
      );
      for (const field of [
        "camera",
        "cameraMatrix",
        "projection",
        "pose",
        "physics",
      ])
        assert.deepEqual(image[field], ref[field], name + " " + field);
      if (view !== "rebound")
        assert.equal(image.pose, reference.images[view].pose);
      else
        assert.ok(
          image.physics.playing &&
            image.physics.mechanicalState === "rebounding" &&
            image.physics.strikes === 1,
        );
      if (id === "C") assert.equal(image.rgb, ref.rgb, name);
      if ("ABC".includes(id))
        assert.equal(image.rgb, log.motion[view].rgb, name);
      const { rgb, png, file } = report.inputs[name];
      digest(rgb);
      digest(png);
      assert.deepEqual(
        [rgb, png, file],
        [image.rgb, image.sha256, lookup[name]],
        name,
      );
      assert.ok(report.review[file]);
    }
  }
  console.log(id, "48 poses, 20 return paths, 24 matched views passed");
}
assert.equal(Object.keys(lookup).length, 120);
for (const [file, meta] of Object.entries(report.review))
  assert.equal(sha(await read(file)), meta.sha256, file);
for (const [name, meta] of Object.entries(report.sheets))
  assert.equal(sha(await read(name + ".webp")), meta.sha256, name);
for (const phase of phases) {
  const rows = Object.values(report[phase].static);
  assert.equal(rows.length, 8);
  for (const id of ids)
    for (const field of ["mae", "ssim", "over5Pct"])
      near(
        report[phase].mean[id][field],
        rows.reduce((sum, r) => sum + r[id][field], 0) / 8,
      );
}

const viewer = await load("viewer");
assert.equal(viewer.pairs, 144);
assert.equal(viewer.uniqueFiles, Object.keys(report.review).length);
for (const phase of phases)
  for (const layout of ["A,B", "A,C", "A,D", "A,E", "D,E", "all"])
    assert.deepEqual(
      [...viewer.views[phase + "-" + layout]].sort(),
      [...views].sort(),
    );
for (const id of ids) {
  const live = viewer.live[id];
  checkLink(live.url, id);
  checkSwap(live.audit);
  assert.ok(
    live.after.strikes > live.before.strikes &&
      live.after.updates > live.before.updates,
  );
  assert.ok(live.orbit.changed > 0.1 * live.orbit.pixels);
}
const idle = await load("idle");
assert.deepEqual(idle.viewport, viewport);
for (const id of ["old", ...ids]) {
  const r = idle.cases[id],
    o = r.open;
  checkLink(r.url, id);
  assert.ok(r.openingDraws > 0 && r.running.draws > 0 && r.reclosingDraws > 0);
  assert.ok(
    r.resumed.draws > 0 && r.resumed.end.strikes > r.resumed.start.strikes,
  );
  assert.ok(
    o.ms >= 2200 &&
      o.end.phase > o.start.phase &&
      o.end.strikes === o.start.strikes,
  );
  for (const x of [o.start, o.end])
    assert.ok(
      x.playing && !x.switchClosed && x.switchAngle === 0.92 && x.stage === -1,
    );
  if (id === "old") {
    assert.ok(o.draws > 0 && !o.end.idle);
    continue;
  }
  assert.ok(r.cameraDraws > 0 && r.stepDraws > 0 && r.faultDraws > 0);
  for (const q of [o, r.afterCamera, r.paused, r.stepped, r.fault]) {
    assert.ok(q.start.idle && q.end.idle && q.callbacks > 0);
    assert.deepEqual(
      [q.drawnIntervals, q.draws, q.clears, q.updates],
      [0, 0, 0, 0],
    );
    for (const key of ["draws", "clears", "probes"])
      assert.equal(q.start[key], q.end[key]);
  }
}
console.log(
  "Review files, 144 viewer combinations, five live links and open-switch idle passed",
);

const swaps = await load("transition");
assert.equal(swaps.measurements.length, 15);
for (const id of ids) {
  const source = await load(id);
  const entries = swaps.measurements.filter((x) => x.tier === id);
  assert.deepEqual(
    entries.map((x) => x.kind),
    ["strike", "open", "moving"],
  );
  for (const r of entries) {
    checkSwap(r.audit);
    assert.ok(r.samePose && r.sameModel && r.sameExperiment);
    assert.equal(new Set(r.refreshed).size, 7);
    assert.equal(r.first, r.regenerated);
    assert.deepEqual(
      r.phases.map((x) => x.phase),
      ["rest", "motion"],
    );
    for (const p of r.phases) {
      assert.ok(p.unchanged);
      if (p.phase === "motion") assert.equal(p.hash, r.first);
      if (r.kind !== "moving")
        assert.equal(p.hash, source[p.phase][r.kind].rgb);
      else assert.ok(r.strikes > 0);
    }
  }
}
for (const name of ["portable-before", "portable"]) {
  const log = await load(name);
  const r = log.report;
  assert.deepEqual(log.network, []);
  assert.equal(r.group, "E");
  assert.equal(r.mode, "offline");
  assert.deepEqual(r.resolution, dims);
  assert.deepEqual(r.open, { newFrames: 0, idle: true, closed: false });
  for (const x of [r.ring, r.travel]) {
    assert.ok(x.native && x.strikes > 0);
    assert.deepEqual(x.ratios, [1]);
    const gaps = [...x.intervalsMs].sort((a, b) => a - b);
    assert.equal(x.frames, gaps.length + 1);
    near(x.fps, (1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0), 0.01);
    near(x.p95, gaps[Math.ceil(gaps.length * 0.95) - 1], 0.006);
    assert.equal(x.ok, x.fps >= 29.5 && x.p95 <= 35);
  }
  assert.equal(r.pass, r.ring.ok && r.travel.ok);
  console.log(name, "offline result verified, met target:", r.pass);
}

function checkPower(hw) {
  assert.ok(hw.samples.length && hw.elapsedMs > 0);
  let ms = 0,
    ticks = 0,
    off = 0,
    energy = 0,
    busy = 0;
  for (const s of hw.samples) {
    assert.ok(
      s.ms > 0 &&
        s.totalTicks > 0 &&
        s.offTicks >= 0 &&
        s.offTicks <= s.totalTicks,
    );
    assert.ok(s.energyNJ >= 0 && s.devicePct >= 0 && s.devicePct <= 100);
    ms += s.ms;
    ticks += s.totalTicks;
    off += s.offTicks;
    energy += s.energyNJ;
    busy += s.devicePct * s.ms;
  }
  near(ms, hw.elapsedMs);
  near(ms, hw.endEpochMs - hw.startEpochMs, 0.001);
  near(ticks / 24000, ms, 0.05 * ms);
  near(hw.gpuBusyPct, busy / ms);
  near(hw.gpuActivePct, 100 * (1 - off / ticks));
  near(hw.gpuJoules, energy / 1e9);
  near(hw.gpuWatts, energy / 1e6 / ms);
}
function checkStats(stats, values, tolerance) {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b);
  assert.ok(ordered.length > 0);
  assert.equal(stats.n, ordered.length);
  near(stats.mean, ordered.reduce((a, b) => a + b) / ordered.length, tolerance);
  near(stats.p95, ordered[Math.ceil(0.95 * ordered.length) - 1], tolerance);
  near(stats.max, ordered.at(-1), tolerance);
}
const requested = process.argv.slice(2);
for (const file of requested.length
  ? requested
  : ["m4", "m4-reverse", "m4-extended"]) {
  const r = await load(file.replace(/\.json$/, ""), !requested.length);
  if (!r) continue;
  assert.deepEqual(r.viewport, viewport);
  assert.equal(r.deviceScaleFactor, 1);
  assert.match(r.cpu, /Apple M4/);
  const reverse = file.includes("reverse");
  const extended = file.includes("extended");
  if (extended) assert.equal(r.seconds, 24);
  assert.deepEqual(
    r.runs.map((x) => x.group).sort(),
    extended ? ["D", "E"] : reverse ? ids : [...ids, "old"],
  );
  for (const run of r.runs) {
    checkLink(run.link, run.group);
    const legacy = run.group === "old";
    for (const label of legacy
      ? ["open"]
      : reverse
        ? ["ring"]
        : ["ring", "travel", "open"]) {
      const m = run[label],
        { start, end, hw, frameLog: rows } = m;
      assert.ok(
        start.visible &&
          end.visible &&
          start.now <= hw.startEpochMs + 4 &&
          end.now >= hw.endEpochMs - 4,
      );
      checkPower(hw);
      assert.equal(m.frames, rows.length);
      if (label === "open") {
        assert.ok(!end.closed && end.strikes === start.strikes);
        assert.equal(end.diagnostics.isIdle, !legacy);
        // Old has no frame hook. Absence of records there does not mean idle.
        assert.equal(m.fps, legacy ? null : 0);
        if (!legacy) assert.equal(start.frames, end.frames);
        continue;
      }
      assert.ok(rows.length > 1 && end.strikes > start.strikes);
      assert.ok(hw.elapsedMs >= r.seconds * 995);
      assert.deepEqual(
        [start.width, start.height, end.width, end.height],
        [...dims, ...dims],
      );
      assert.deepEqual(m.dprs, [1]);
      const gaps = rows.slice(1).map((row, i) => row[0] - rows[i][0]);
      assert.ok(gaps.every((x) => x > 0));
      // Logs are rounded to 0.01 ms timestamps, 0.001 CPU and 0.0001 GPU.
      checkStats(m.intervals, gaps, 0.011);
      checkStats(
        m.cpu,
        rows.map((row) => row[1]),
        0.00051,
      );
      checkStats(
        m.gpu,
        rows.map((row) => row[2]),
        0.000051,
      );
      near(m.fps, 1000 / m.intervals.mean);
      assert.deepEqual([...new Set(rows.map((row) => row[3]))], m.dprs);
      assert.deepEqual([...new Set(rows.map((row) => row[4]))], m.levels);
    }
  }
  console.log(file, "power, utilization and frame logs passed");
}
