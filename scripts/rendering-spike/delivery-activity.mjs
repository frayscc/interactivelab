// Independent of the load benchmark. Look for stalls while ringing and check
// the behavior of the live switch if a second-stage response is truncated.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

const origin = "http://localhost:5178";
const query = "wear=D&hybrid=D&optics=1&oldSun";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal"],
});
const evidence = {
  browser: browser.version(),
  steady: {},
  upgrades: {},
  fallback: {},
  errors: [],
};

async function page() {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.on("console", (m) => {
    if (m.type() === "error") evidence.errors.push(m.text().slice(0, 300));
  });
  p.on("pageerror", (e) => evidence.errors.push(String(e)));
  return p;
}
async function steady(tier) {
  const p = await page();
  await p.goto(
    origin +
      "/scripts/rendering-spike/?" +
      query +
      (tier === "old" ? "" : "&delivery=" + tier),
  );
  await p.waitForFunction(
    () => window.spike && (!window.deliveryAudit || window.deliveryAudit.hdMs),
  );
  await p.evaluate(() => window.spike.measure(1, "running"));
  const result = (evidence.steady[tier] = {});
  for (const motion of ["running", "orbit"]) {
    const m = (result[motion] = await p.evaluate((motion) => {
      window.spike.resetClosed();
      return window.spike.measure(5, motion);
    }, motion));
    if (motion === "running") assert.ok(m.strikeDelta > 0);
    console.log(tier, motion, m.fps, m.intervals.p95);
  }
  await p.close();
}
async function fallback(tier) {
  const p = await page();
  const pattern = tier === "compact" ? "**/*.patch" : "**/quality/sky.webp";
  await p.route(pattern, (r) =>
    r.fulfill({ status: 200, body: Buffer.from([1, 0, 0]) }),
  );
  await p.goto(origin + "/?exp=electric-bell&" + query + "&delivery=" + tier);
  await p.waitForFunction(
    () => window.deliveryAudit?.error && window.__INTERACTIVE_LAB?.getPhysics,
  );
  await p.locator("#btn-switch").click();
  await p.waitForFunction(
    () => window.__INTERACTIVE_LAB.getPhysics().switchAngle > 0.9,
  );
  const before = await p.evaluate(
    () => window.__INTERACTIVE_LAB.getPhysics().strikeCount,
  );
  await p.locator("#btn-switch").click();
  await p.waitForFunction(
    (n) => window.__INTERACTIVE_LAB.getPhysics().strikeCount >= n + 5,
    before,
  );
  const value = await p.evaluate(() => ({
    audit: window.deliveryAudit,
    after: window.__INTERACTIVE_LAB.getPhysics().strikeCount,
  }));
  assert.ok(
    value.audit.readyMs > 0 &&
      value.audit.error &&
      !value.audit.swaps &&
      !value.audit.hdMs,
  );
  evidence.fallback[tier] = { pattern, before, ...value };
  console.log(tier, "fallback", value.audit.error, before, value.after);
  await p.close();
}
async function upgrade(tier, burst = false) {
  const p = await page(),
    cdp = await p.context().newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 50,
    downloadThroughput: 2500000,
    uploadThroughput: 2500000,
  });
  await p.goto(
    origin +
      "/?exp=electric-bell&" +
      query +
      "&delivery=" +
      tier +
      (burst ? "&burst" : ""),
    {
      waitUntil: "commit",
    },
  );
  await p.waitForFunction(
    () => window.deliveryAudit?.readyMs && window.__INTERACTIVE_LAB?.getPhysics,
  );
  const m = await p.evaluate(async () => {
    const start = window.__INTERACTIVE_LAB.getPhysics().strikeCount;
    let last = 0;
    const samples = [];
    const audit = window.deliveryAudit;
    await new Promise((resolve, reject) => {
      function frame(t) {
        if (last) samples.push([t, t - last]);
        last = t;
        if (audit.error || t > 45000) reject(Error(audit.error || "timeout"));
        else if (audit.hdMs && t > audit.hdMs + 500) resolve();
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    const gaps = samples.map((v) => v[1]).sort((a, b) => a - b);
    return {
      audit,
      strikes: window.__INTERACTIVE_LAB.getPhysics().strikeCount - start,
      frames: gaps.length,
      p95: gaps[Math.ceil(gaps.length * 0.95) - 1],
      max: gaps.at(-1),
      stallsOver33ms: samples.filter((v) => v[1] > 33),
    };
  });
  assert.ok(m.strikes > 0 && m.audit.swaps === 1);
  evidence.upgrades[tier + (burst ? "-burst" : "")] = m;
  console.log(tier, burst ? "burst" : "streaming", m.p95, m.max);
  await p.close();
}
try {
  for (const tier of ["compact", "quality"]) await fallback(tier);
  for (const tier of ["compact", "quality"]) await upgrade(tier);
  for (const tier of ["compact", "quality"]) await upgrade(tier, true);
  for (const tier of ["old", "compact", "quality"]) await steady(tier);
  assert.deepEqual(evidence.errors, []);
  await writeFile(
    "docs/rendering-evidence/delivery/activity.json",
    JSON.stringify(evidence, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
