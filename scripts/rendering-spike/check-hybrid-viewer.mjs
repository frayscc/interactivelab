// Smoke test the review UI and its live link using real decoded WebPs.
// OPTICS=1 node scripts/rendering-spike/check-hybrid-viewer.mjs selects D+.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
const optics = process.env.OPTICS === "1";
const out = "docs/rendering-evidence/" + (optics ? "optics" : "hybrid");
const root = "http://localhost:5176/" + out + "/";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal"],
});
const result = {
  url: root,
  browser: browser.version(),
  pairs: 0,
  hd: [],
  errors: [],
};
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

// A similarly sized but wrong WebP would still pass a resolution-only test.
async function verifySources(page, pair, view, hd) {
  const ids = pair === "all" ? ["D", "Dplus", "E"] : pair.split(",");
  const sources = {
    D: view === "reverse" ? "D" : "../hybrid/D",
    Dplus: "Dplus",
    E:
      view === "reverse"
        ? "E"
        : ["open", "strike"].includes(view)
          ? "../hybrid/E"
          : "../term/cycles",
  };
  const expected = ids.map(
    (id) =>
      new URL(sources[id] + (hd ? "-print-" : "-") + view + ".webp", root).href,
  );
  const decoded = await page
    .locator("figure img")
    .evaluateAll((list) => list.map((i) => i.currentSrc));
  assert.deepEqual(decoded, expected);
  assert.deepEqual(
    await page
      .locator("#originals a")
      .evaluateAll((list) => list.map((a) => a.href)),
    expected,
  );
  result.views[pair].push(view);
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
  await page
    .locator(all ? '[data-pair="all"]' : '[data-pair="Dplus,E"]')
    .click();
  await loaded(page);
  const box = await page.locator(all ? "#middle" : "#left").boundingBox();
  const pt = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const count = all ? 3 : 2;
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
  await page.goto(root + "#D,Dplus,hero");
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
    assert.equal(rects.length, 3);
    for (const [i, r] of rects.entries()) {
      assert.ok(r.width > 0 && r.height > 0 && r.x >= 0 && r.right <= width);
      if (i)
        assert.ok(
          portrait ? r.top > rects[i - 1].bottom : r.left > rects[i - 1].right,
        );
    }
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: out + "/viewer-all-" + width + ".png",
      fullPage: true,
    });
    layouts.push({ width, height, stacked: portrait });
  }
  await page.close();
  return { emulated: true, split, pinch, layouts };
}

async function sampleOrbit(bytes) {
  // Ignore controls at the edges and compare the central scene only.
  return sharp(bytes)
    .extract({ left: 240, top: 150, width: 960, height: 600 })
    .greyscale()
    .raw()
    .toBuffer();
}

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  watch(page);
  await page.goto(root);
  if (optics) result.views = {};
  for (const pair of await page
    .locator("[data-pair]")
    .evaluateAll((list) => list.map((b) => b.dataset.pair))) {
    await page.locator('[data-pair="' + pair + '"]').click();
    if (optics) result.views[pair] = [];
    for (const view of await page
      .locator("[data-view]")
      .evaluateAll((list) => list.map((b) => b.dataset.view))) {
      await page.locator('[data-view="' + view + '"]').click();
      await loaded(page);
      const dims = await page
        .locator("figure img")
        .evaluateAll((list) =>
          list.map((i) => [i.naturalWidth, i.naturalHeight]),
        );
      const hd = (optics || pair === "D,E") && ["hero", "brass"].includes(view);
      const goal = hd ? [2880, 1800] : [1440, 900];
      assert.deepEqual(
        dims,
        pair === "all" ? [goal, goal, goal] : [goal, goal],
      );
      if (optics) await verifySources(page, pair, view, hd);
      if (hd) result.hd.push(optics ? pair + "," + view : view);
      assert.equal(new URL(page.url()).hash, "#" + pair + "," + view);
      result.pairs++;
    }
  }
  assert.equal(result.pairs, optics ? 44 : 50);
  if (optics) {
    assert.deepEqual(Object.keys(result.views), [
      "D,Dplus",
      "Dplus,E",
      "D,E",
      "all",
    ]);
    for (const list of Object.values(result.views))
      assert.deepEqual(list, [
        "hero",
        "overview",
        "brass",
        "hammer",
        "magnet",
        "lever",
        "contact",
        "battery",
        "open",
        "strike",
        "reverse",
      ]);
    assert.equal(result.hd.length, 8);
    await page.locator('[data-view="brass"]').click();
    await loaded(page);
    result.zoom = [await checkZoom(page, false), await checkZoom(page, true)];
    await page.screenshot({
      path: out + "/viewer-all-1440.png",
      fullPage: true,
    });
    await page.locator('[data-pair="D,Dplus"]').click();
  }
  await page.locator('[data-view="hero"]').click();
  await page.waitForFunction(
    () => !document.querySelector("#status").textContent,
  );
  const divider = page.locator("#line");
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  assert.ok(Number(await divider.getAttribute("aria-valuenow")) > 50);
  await page.locator("#plus").click();
  assert.notEqual(await page.locator("#reset").innerText(), "100%");
  await page.locator("#reset").click();
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    if (optics && width === 390) continue; // Use the independent mobile context above.
    await page.setViewportSize({ width, height });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: out + "/viewer-" + width + ".png",
      fullPage: true,
    });
  }
  if (optics) result.mobile = await checkMobile();
  const link = await page.locator("#live").getAttribute("href");
  result.preview = new URL(link, root).href;
  assert.equal(
    result.preview,
    "http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D" +
      (optics ? "&optics=1" : ""),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(result.preview);
  await page.waitForFunction(
    () =>
      window.hybridAudit?.mode === "D" &&
      window.__INTERACTIVE_LAB?.experimentId === "electric-bell",
  );
  const t = await page.evaluate(() => ({
    readyMs: performance.now(),
    navigation: performance.getEntriesByType("navigation")[0].duration,
    glb: performance
      .getEntriesByType("resource")
      .find((e) => e.name.endsWith("wear-C.glb"))?.duration,
  }));
  result.localhostLoad = t;
  await page.waitForFunction(
    () => window.__INTERACTIVE_LAB.getPhysics().strikeCount > 1,
  );
  let before;
  if (optics) {
    result.optics = await page.evaluate(() => window.hybridAudit.optics);
    const log = JSON.parse(await fs.readFile(out + "/probes.json", "utf8"));
    assert.deepEqual(
      result.optics,
      log.probes.map((p) => p.id),
    );
    before = await sampleOrbit(
      await page.screenshot({ path: out + "/orbit-before.png" }),
    );
    result.beforeOrbit = await page.evaluate(() => ({
      strikes: window.__INTERACTIVE_LAB.getPhysics().strikeCount,
      updates: window.hybridAudit.updates,
    }));
  }
  await page.mouse.move(735, 410);
  await page.mouse.down();
  await page.mouse.move(910, 455, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const orbit = await page.screenshot({ path: out + "/orbit.png" });
  if (optics) {
    const after = await sampleOrbit(orbit);
    const changed = after.reduce(
      (n, v, i) => n + Number(Math.abs(v - before[i]) > 16),
      0,
    );
    result.orbitDelta = { pixels: after.length, changed, threshold: 16 };
    assert.ok(changed > after.length * 0.1);
    await page.waitForFunction(
      (count) => window.__INTERACTIVE_LAB.getPhysics().strikeCount > count,
      result.beforeOrbit.strikes,
    );
  }
  result.afterOrbit = await page.evaluate(() => ({
    strikes: window.__INTERACTIVE_LAB.getPhysics().strikeCount,
    updates: window.hybridAudit.updates,
  }));
  assert.ok(result.afterOrbit.updates > 7);
  if (optics) assert.ok(result.afterOrbit.updates > result.beforeOrbit.updates);
  assert.deepEqual(result.errors, []);
  console.log(result);
  await fs.writeFile(
    out + "/viewer.json",
    JSON.stringify(result, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
