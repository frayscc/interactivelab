// Offline consistency checks on the published measurements. No ignored GLBs,
// local EXRs or running Chrome instances required.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const base = new URL(
  "../../docs/rendering-evidence/delivery/",
  import.meta.url,
);
async function read(key) {
  const record = JSON.parse(
    await readFile(new URL(key + ".json", base), "utf8"),
  );
  if (Array.isArray(record.errors)) assert.deepEqual(record.errors, [], key);
  return record;
}
const glb = await read("glb");
const reference = await read("old");
const motion = await read("../optics/oldSun/motion-D");
const poses = (log) =>
  Object.fromEntries(
    Object.entries(log.samples).map(([id, s]) => [id, s.pose]),
  );
for (const tier of ["preview", "compact", "quality"]) {
  const asset = glb.variants[tier];
  assert.equal(asset.geometrySha256, glb.geometrySha256);
  assert.equal(asset.errors + asset.warnings, 0);
  assert.ok(asset.verifiedAllNonImageBytes && asset.verifiedRestoredJson);
  const candidate = await read(tier);
  const straight = tier === "preview" ? null : await read(tier + "-direct");
  assert.equal(Object.keys(candidate.images).length, 11);
  for (const [id, img] of Object.entries(candidate.images)) {
    assert.deepEqual(img.camera, reference.images[id].camera);
    assert.equal(img.pose, reference.images[id].pose);
    if (straight) assert.equal(img.rgb, straight.images[id].rgb);
    await readFile(new URL(tier + "-" + id + ".webp", base));
  }
  const m = await read("motion-" + tier + "/motion-D");
  assert.deepEqual(poses(m), poses(motion));
  const s = m.summary;
  assert.equal(s.checks, 48);
  assert.equal(s.changed.length, 11);
  assert.equal(s.historyChecks, 20);
  assert.deepEqual(s.historyFailures, []);
  assert.equal(
    s.forcedColorPixels +
      s.forcedShadowTexels +
      s.forcedFillTexels +
      s.forcedCubeTexels,
    0,
  );
  console.log(tier, s.checks, "poses,", s.historyChecks, "return paths");
}
const changes = await read("transition");
assert.equal(changes.measurements.length, 6);
for (const step of changes.measurements) {
  assert.ok(step.sameModel && step.sameExperiment && step.samePose);
  assert.equal(step.refreshed.length, 7);
  assert.equal(step.first, step.regenerated);
}
for (const test of [changes, await read("link")]) {
  assert.equal(test.ui.length, 2);
  for (const action of test.ui)
    assert.ok(action.physics.strikeCount > action.prior && action.idle);
}
const activity = await read("activity");
for (const { audit, after, before } of Object.values(activity.fallback))
  assert.ok(audit.error && !audit.swaps && after >= before + 5);
assert.equal((await read("viewer")).pairs, 55);
for (const tier of [
  "old",
  "quality-direct",
  "quality",
  "compact-direct",
  "compact",
]) {
  const local = await read("load-" + tier);
  const slow = await read("load-" + tier + "-20mbps");
  const cold = slow.median;
  for (const run of [...local.samples, ...slow.samples, ...slow.revisits]) {
    assert.deepEqual(run.errors, []);
    assert.ok(run.timesMs.hdVisible >= run.timesMs.hd);
    assert.equal(
      run.network.resources.filter((r) => r.kind === "glb").length,
      1,
    );
    assert.equal(
      run.network.overall.wireBytes,
      run.network.startup.wireBytes + run.network.upgrade.wireBytes,
    );
  }
  console.log(
    tier,
    cold.startupBytes,
    cold.wireBytes,
    cold.timesMs.firstVisible,
    cold.timesMs.hdVisible,
    slow.revisitMedian.wireBytes,
  );
}
