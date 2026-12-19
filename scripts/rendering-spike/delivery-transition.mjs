// Exercise the precise frame boundary, not only settled HD screenshots.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createHash } from "node:crypto";
const classroom = process.argv.includes("--classroom");
const out = classroom
  ? "docs/rendering-evidence/classroom/"
  : "docs/rendering-evidence/delivery/";
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const link = process.argv.includes("--link");
const url = classroom
  ? "http://localhost:5180"
  : link
    ? "http://localhost:5179"
    : "http://localhost:5178";
const bench = "/scripts/rendering-spike/?";
const query =
  "wear=D&hybrid=D&optics=1&oldSun&delivery=" +
  (classroom ? "compact&classroom=" : "");
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const log = {
  browser: browser.version(),
  origin: url,
  measurements: [],
  ui: [],
  errors: [],
};
async function page() {
  const p = await browser.newPage({
    viewport: classroom
      ? { width: 1920, height: 1080 }
      : { width: 1440, height: 900 },
  });
  p.on("pageerror", (e) => log.errors.push(String(e)));
  p.on("console", (m) => {
    if (m.type() === "error") log.errors.push(m.text().slice(0, 300));
  });
  return p;
}
const rgb = async (p) =>
  sha(
    await sharp(await p.screenshot())
      .removeAlpha()
      .raw()
      .toBuffer(),
  );
const read = async (id) => JSON.parse(await fs.readFile(out + id + ".json"));
async function verify(tier, kind) {
  const p = await page();
  let send;
  const gate = new Promise((r) => {
    send = r;
  });
  await p.route("**/*.patch", async (route) => {
    await gate;
    await route.continue();
  });
  await p.goto(url + bench + query + tier);
  await p.waitForFunction(
    () => window.spike && window.deliveryAudit.readyMs > 0,
  );
  const ref = classroom
    ? { images: (await read(tier)).motion }
    : await read(tier + "-direct");
  await p.evaluate(
    async ({ kind, cams }) => {
      const s = window.spike;
      Object.assign(s.views, cams);
      window.classroomAudit?.setPhase("motion");
      s.resetClosed();
      if (kind === "open") {
        await s.opened();
        s.draw("lever");
      } else if (kind === "strike") s.strike();
      else {
        s.draw("hammer");
        s.exp.setPlaying(true);
      }
      const getPose = () =>
        JSON.stringify(
          s
            .snapshot()
            .nodes.filter((n) =>
              window.hybridAudit.dynamicNames.includes(n.name),
            )
            .map((n) => [n.name, n.matrix]),
        );
      window.bellRef = {
        model: s.model,
        exp: s.exp,
        pose: getPose(),
        getPose,
        prior: { ...window.hybridAudit.probeUpdates },
      };
      if (kind === "moving") {
        const opts = { morphValue: 0, showCurrent: false, showMagnet: false };
        const step = () => {
          if (window.deliveryAudit.hdMs || window.deliveryAudit.error) return;
          s.exp.updatePhysics(1 / 60);
          s.exp.syncVisuals(1 / 60, opts);
          s.host.requestRender(1);
          s.host.renderIfNeeded(false, false);
          window.bellRef.pose = getPose();
          window.bellRef.prior = { ...window.hybridAudit.probeUpdates };
          requestAnimationFrame(step);
        };
        step();
      }
    },
    {
      kind,
      cams: Object.fromEntries(
        Object.entries(ref.images).map(([k, i]) => [k, i.camera]),
      ),
    },
  );
  const lo = await rgb(p);
  if (!classroom && kind !== "moving")
    assert.equal(lo, (await read("preview")).images[kind].rgb);
  send();
  await p.waitForFunction(
    () => window.deliveryAudit.hdMs || window.deliveryAudit.error,
  );
  const state = await p.evaluate(() => {
    const s = window.spike,
      prev = window.bellRef;
    return {
      audit: window.deliveryAudit,
      sameModel: prev.model === s.model,
      sameExperiment: prev.exp === s.exp,
      samePose: prev.getPose() === prev.pose,
      strikes: s.snapshot().physics.strikeCount,
      refreshed: Object.entries(window.hybridAudit.probeUpdates)
        .filter(([id, n]) => n > prev.prior[id])
        .map(([id]) => id),
    };
  });
  assert.ok(!state.audit.error, state.audit.error);
  assert.ok(state.sameModel && state.sameExperiment && state.samePose);
  assert.equal(state.audit.swaps, 1);
  assert.equal(state.refreshed.length, 7);
  const first = await rgb(p);
  if (kind !== "moving") assert.equal(first, ref.images[kind].rgb);
  else assert.ok(state.strikes > 0);
  await p.evaluate(() => {
    const s = window.spike;
    window.hybridAudit.forceRefresh();
    s.renderer.shadowMap.needsUpdate = true;
    s.host.requestRender(1);
    s.host.renderIfNeeded(false, false);
  });
  const regenerated = await rgb(p);
  assert.equal(first, regenerated);
  const phases = [];
  if (classroom) {
    for (const phase of ["rest", "motion"]) {
      const unchanged = await p.evaluate((phase) => {
        const s = window.spike;
        window.classroomAudit.setPhase(phase);
        s.host.requestRender(1);
        s.host.renderIfNeeded(false, false);
        return window.bellRef.getPose() === window.bellRef.pose;
      }, phase);
      assert.ok(unchanged);
      const hash = await rgb(p);
      if (phase === "motion") assert.equal(hash, first);
      if (kind !== "moving")
        assert.equal(hash, (await read(tier))[phase][kind].rgb);
      phases.push({ phase, hash, unchanged });
    }
  }
  log.measurements.push({
    tier,
    kind,
    ...state,
    lo,
    first,
    regenerated,
    ...(classroom ? { phases } : {}),
  });
  console.log("transition", tier, kind, state.strikes, state.refreshed.length);
  await p.close();
}
// Physical switch click during a real CDP-limited transfer. Separate from
// the undisturbed compositor benchmark, whose camera and pose must stay fixed.
async function interactive(tier) {
  const p = await page();
  if (!link) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 50,
      downloadThroughput: 2500000,
      uploadThroughput: 2500000,
    });
  }
  await p.goto(url + "/?exp=electric-bell&" + query + tier, {
    waitUntil: "commit",
  });
  await p.waitForFunction(
    () =>
      window.__INTERACTIVE_LAB?.experimentId === "electric-bell" &&
      window.deliveryAudit.readyMs > 0,
  );
  await p.locator("#btn-switch").click();
  await p.waitForFunction(
    () => !window.__INTERACTIVE_LAB.getPhysics().switchClosed,
  );
  const responseMs = await p.evaluate(() => performance.now());
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB.getPhysics().switchAngle > 0.9,
  );
  const openMs = await p.evaluate(() => performance.now());
  assert.equal(await p.evaluate(() => window.deliveryAudit.swaps), 0);
  const snap = async (id) =>
    !link &&
    sharp(await p.screenshot())
      .webp({ quality: 94 })
      .toFile(out + "ui-" + tier + "-" + id + ".webp");
  await snap("open");
  await p.locator("#btn-switch").click();
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB.getPhysics().switchClosed,
  );
  const prior = await p.evaluate(
    () => window.__INTERACTIVE_LAB.getPhysics().strikeCount,
  );
  await p.waitForFunction(
    () => window.deliveryAudit.hdMs || window.deliveryAudit.error,
  );
  const after = await p.evaluate(() => ({
    audit: window.deliveryAudit,
    physics: window.__INTERACTIVE_LAB.getPhysics(),
  }));
  assert.equal(after.audit.error, "");
  assert.equal(after.audit.swaps, 1);
  assert.ok(after.physics.switchClosed && after.physics.strikeCount > prior);
  await snap("playing");
  await p.locator("#btn-tray").click();
  await p.waitForTimeout(250);
  await snap("controls");
  await p.locator("#btn-tray").click();
  await p.locator("#mode-schem").click();
  await p.waitForTimeout(1900);
  await snap("schematic");
  await p.locator("#mode-real").click();
  if (await p.evaluate(() => window.__INTERACTIVE_LAB.getPhysics().playing))
    await p.locator("#btn-play").click();
  await p.locator("#btn-reset").click();
  await p.mouse.move(1, 1);
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB.getDiagnostics().isIdle,
  );
  await snap("reset");
  log.ui.push({ tier, responseMs, openMs, prior, ...after, idle: true });
  console.log("click", tier, responseMs, openMs, after.audit.hdMs);
  await p.close();
}
try {
  for (const tier of classroom ? [..."ABCDE"] : ["compact", "quality"]) {
    if (!link)
      for (const kind of ["strike", "open", "moving"]) await verify(tier, kind);
    if (!classroom) await interactive(tier);
  }
  assert.deepEqual(log.errors, []);
  await fs.writeFile(
    out + (link ? "link.json" : "transition.json"),
    JSON.stringify(log, null, 2) + "\n",
  );
} finally {
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}

if (classroom) process.exit(0);
