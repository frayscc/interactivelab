// Run against the classroom server on :5180 after classroom-report.mjs.
// node scripts/rendering-spike/check-classroom-viewer.mjs
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
const out = "docs/rendering-evidence/classroom";
const root = "http://localhost:5180/" + out + "/";
const tiers = [..."ABCDE"];
const evidence = JSON.parse(
  await fs.readFile(out + "/difference.json", "utf8"),
);
const patches = JSON.parse(
  await fs.readFile(out + "/../delivery/pack.json", "utf8"),
);
const modes = {
  A: "A · D+ 紧凑",
  B: "B · 轻量交互",
  C: "C · 静态烘焙增强",
  D: "D · 动态自适应",
  E: "E · 课堂节能",
};
const pairs = ["A,B", "A,C", "A,D", "A,E", "D,E", "all"];
const phases = ["motion", "rest"];
const views = [
  "hero",
  "overview",
  "brass",
  "magnet",
  "hammer",
  "contact",
  "battery",
  "lever",
  "open",
  "strike",
  "rebound",
  "reverse",
];
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const result = {
  url: root,
  browser: browser.version(),
  pairs: 0,
  views: {},
  live: {},
  errors: [],
};
const unique = new Set();
function watch(page) {
  page.on("pageerror", (e) => result.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") result.errors.push(m.text());
  });
}
const loaded = (page) =>
  page.waitForFunction(
    () => !document.querySelector("#status").textContent,
    undefined,
    { timeout: 5000 },
  );

async function verifySources(page, pair, view, phase) {
  const ids = pair === "all" ? tiers : pair.split(",");
  const expected = ids.map(
    (id) =>
      new URL(evidence.inputs[[id, phase, view].join("-")].file, root).href,
  );
  const sources = await page
    .locator("figure img")
    .evaluateAll((images) =>
      images.map((i) => [i.currentSrc, i.naturalWidth, i.naturalHeight]),
    );
  assert.deepEqual(
    sources,
    expected.map((file) => [file, 1920, 1080]),
  );
  assert.deepEqual(
    await page.locator("figure .tag").allTextContents(),
    ids.map((id) => modes[id]),
  );
  assert.deepEqual(
    await page
      .locator("#originals a")
      .evaluateAll((links) => links.map((l) => l.href)),
    expected,
  );
  assert.equal(new URL(page.url()).hash, "#" + pair + "," + view + "," + phase);
  assert.equal(await page.locator("#line").isVisible(), pair !== "all");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  expected.forEach((url) => unique.add(url));
  result.views[phase + "-" + pair].push(view);
  result.pairs++;
}
// Use actual DOM rectangles, accounting for subpixel rounding across columns.
async function checkCrop(page, count, scale, x, y) {
  const crops = await page.locator("figure img").evaluateAll((images) =>
    images.map((img) => {
      const a = img.getBoundingClientRect(),
        b = img.parentElement.getBoundingClientRect();
      return [
        a.width / b.width,
        a.height / b.height,
        (b.left - a.left) / b.width,
        (b.top - a.top) / b.height,
      ];
    }),
  );
  assert.equal(crops.length, count);
  for (const crop of crops) {
    for (const [i, target] of [scale, scale, x, y].entries()) {
      assert.ok(
        Math.abs(crop[i] - target) < 0.015,
        JSON.stringify({ crop, target, i }),
      );
      assert.ok(Math.abs(crop[i] - crops[0][i]) < 0.001);
    }
  }
  return crops[0].map((n) => Number(n.toFixed(4)));
}

async function checkZoom(page, all) {
  await page.locator(all ? '[data-pair="all"]' : '[data-pair="D,E"]').click();
  await loaded(page);
  const box = await page.locator(all ? "#middle" : "#left").boundingBox();
  const pt = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const count = all ? 5 : 2;
  await page.mouse.dblclick(...pt(0.3, 0.25));
  const zoom = await checkCrop(page, count, 2, 0.3, 0.25);
  await page.mouse.move(...pt(0.7, 0.6));
  await page.mouse.down();
  await page.mouse.move(...pt(0.6, 0.4), { steps: 5 });
  await page.mouse.up();
  const pan = await checkCrop(page, count, 2, 0.4, 0.45);
  await page.locator("#reset").click();
  await checkCrop(page, count, 1, 0, 0);
  return { count, zoom, pan };
}

async function checkMobile() {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  watch(page);
  await page.goto(root + "#A,E,hero,motion");
  await loaded(page);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: out + "/viewer-390.png" });
  await page.tap('[data-view="brass"]');
  await loaded(page);
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ id, x, y })),
    });
  const box = await page.locator("figure").boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await touch("touchStart", [x, y]);
  await touch("touchMove", [x + box.width * 0.2, y]);
  await touch("touchEnd");
  const split = Number(
    await page.locator("#line").getAttribute("aria-valuenow"),
  );
  assert.ok(Math.abs(split - 70) < 1);
  await touch("touchStart", [x - 50, y], [x + 50, y]);
  await touch("touchMove", [x - 100, y], [x + 100, y]);
  await touch("touchEnd");
  const pinch = await checkCrop(page, 2, 2, 0.5, 0.5);
  await page.tap("#reset");
  await page.tap('[data-pair="all"]');
  await loaded(page);
  const layouts = [];
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    const rects = await page
      .locator(".layer")
      .evaluateAll((list) =>
        list.map((e) => e.getBoundingClientRect().toJSON()),
      );
    const portrait = height > width;
    assert.equal(rects.length, 5);
    for (const [i, r] of rects.entries()) {
      assert.ok(r.width > 0 && r.height > 0 && r.x >= 0 && r.right <= width);
      if (i)
        assert.ok(
          portrait
            ? r.top > rects[i - 1].bottom
            : i === 3
              ? r.top > rects[i - 1].bottom
              : r.left > rects[i - 1].right,
        );
    }
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    // Test rotation on the same page above. Capture landscape evidence on a
    // fresh surface to avoid stale portrait tiles in Chromium full-page PNGs.
    const capture = portrait
      ? page
      : await browser.newPage({
          viewport: { width, height },
          isMobile: true,
          hasTouch: true,
        });
    if (!portrait) {
      watch(capture);
      await capture.goto(root + "#all,brass");
      await loaded(capture);
    }
    await capture.screenshot({
      path: out + "/viewer-all-" + width + ".png",
      fullPage: true,
    });
    if (!portrait) await capture.close();
    layouts.push({ width, height, stacked: portrait });
  }
  await page.close();
  return { emulated: true, split, pinch, layouts };
}

async function sampleOrbit(bytes) {
  // Ignore controls at the edges and compare the central scene only.
  return sharp(bytes)
    .extract({ left: 320, top: 180, width: 1280, height: 720 })
    .greyscale()
    .raw()
    .toBuffer();
}

async function verifyLive(viewer, tier) {
  const link = viewer.locator("#live-" + tier);
  const url = await link.getAttribute("href");
  assert.equal(
    url,
    "http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=" +
      tier,
  );
  // Exercise the actual target=_blank link, including the progressive texture swap.
  const [page] = await Promise.all([
    viewer.context().waitForEvent("page"),
    link.click(),
  ]);
  watch(page);
  try {
    await page.waitForFunction(
      () =>
        window.deliveryAudit?.error ||
        (window.deliveryAudit?.hdMs > 0 &&
          window.__INTERACTIVE_LAB?.experimentId === "electric-bell" &&
          window.hybridAudit?.mode === "D" &&
          window.__INTERACTIVE_LAB.getPhysics().strikeCount > 1),
      undefined,
      { timeout: 90000 },
    );
    const audit = await page.evaluate(() => ({ ...window.deliveryAudit }));
    assert.equal(audit.error, "");
    assert.equal(audit.tier, "compact");
    assert.equal(await page.evaluate(() => window.classroomAudit.group), tier);
    assert.equal(audit.direct, false);
    assert.equal(audit.swaps, 1);
    assert.ok(
      audit.upgraded >= patches.compact.changed &&
        audit.previewFrames > 0 &&
        audit.readyMs > 0 &&
        audit.hdMs > audit.readyMs,
    );
    const state = () =>
      page.evaluate(() => ({
        strikes: window.__INTERACTIVE_LAB.getPhysics().strikeCount,
        updates: window.hybridAudit.updates,
      }));
    const before = await state();
    const a = await sampleOrbit(
      await page.screenshot({ path: out + "/viewer-" + tier + "-live.png" }),
    );
    await page.mouse.move(970, 480);
    await page.mouse.down();
    await page.mouse.move(1180, 555, { steps: 14 });
    await page.mouse.up();
    await page.waitForFunction(
      (n) => window.__INTERACTIVE_LAB.getPhysics().strikeCount > n,
      before.strikes,
    );
    const b = await sampleOrbit(
      await page.screenshot({ path: out + "/viewer-" + tier + "-orbit.png" }),
    );
    const changed = b.reduce(
      (n, v, i) => n + Number(Math.abs(v - a[i]) > 16),
      0,
    );
    assert.ok(changed > b.length * 0.1);
    const after = await state();
    assert.ok(after.updates > before.updates);
    return {
      url,
      audit,
      before,
      after,
      orbit: { threshold: 16, pixels: b.length, changed },
    };
  } finally {
    await page.close();
  }
}
try {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  watch(page);
  await page.goto(root);
  await loaded(page);
  assert.equal(new URL(page.url()).hash, "#A,E,hero,motion");
  assert.deepEqual(
    await page
      .locator("[data-pair]")
      .evaluateAll((list) => list.map((b) => b.dataset.pair)),
    pairs,
  );
  assert.deepEqual(
    await page
      .locator("[data-view]")
      .evaluateAll((list) => list.map((b) => b.dataset.view)),
    views,
  );
  await page.screenshot({ path: out + "/viewer-1920.png", fullPage: true });
  for (const phase of phases) {
    await page.locator('[data-phase="' + phase + '"]').click();
    await loaded(page);
    for (const pair of pairs) {
      await page.locator('[data-pair="' + pair + '"]').click();
      result.views[phase + "-" + pair] = [];
      for (const view of views) {
        await page.locator('[data-view="' + view + '"]').click();
        await loaded(page);
        await verifySources(page, pair, view, phase);
      }
    }
  }
  result.uniqueFiles = unique.size;
  assert.equal(result.uniqueFiles, Object.keys(evidence.review).length);
  assert.equal(result.pairs, phases.length * pairs.length * views.length);
  await page.locator('[data-view="brass"]').click();
  await loaded(page);
  await page.screenshot({ path: out + "/viewer-all-1920.png", fullPage: true });
  result.zoom = [await checkZoom(page, false), await checkZoom(page, true)];
  await page.locator('[data-pair="A,E"]').click();
  await loaded(page);
  const divider = page.locator("#line");
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(Number(await divider.getAttribute("aria-valuenow")), 51);
  await page.locator("#plus").click();
  await checkCrop(page, 2, 1.5, 0.25, 0.25);
  await page.locator("#reset").click();
  result.mobile = await checkMobile();
  if (!process.argv.includes("--static"))
    for (const tier of tiers) result.live[tier] = await verifyLive(page, tier);
  assert.deepEqual(result.errors, []);
  await fs.writeFile(
    out +
      (process.argv.includes("--static")
        ? "/viewer-static.json"
        : "/viewer.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(
    result.pairs,
    result.uniqueFiles,
    result.zoom,
    result.mobile,
    Object.keys(result.live),
    result.errors,
  );
} finally {
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}
// On macOS the Chrome updater can inherit the test runner's stderr pipe
// after all pages and the browser have closed. No work remains at this point.
process.exit(0);
