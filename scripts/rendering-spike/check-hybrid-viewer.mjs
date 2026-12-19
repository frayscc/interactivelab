// Smoke test the review UI and its live link using real decoded WebPs.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
const root = "http://localhost:5176/docs/rendering-evidence/hybrid/";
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
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.on("pageerror", (e) => result.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") result.errors.push(m.text());
  });
  await page.goto(root);
  for (const pair of await page
    .locator("[data-pair]")
    .evaluateAll((list) => list.map((b) => b.dataset.pair))) {
    await page.locator('[data-pair="' + pair + '"]').click();
    for (const view of await page
      .locator("[data-view]")
      .evaluateAll((list) => list.map((b) => b.dataset.view))) {
      await page.locator('[data-view="' + view + '"]').click();
      await page.waitForFunction(
        () => !document.querySelector("#status").textContent,
        {},
        { timeout: 5000 },
      );
      const dims = await page
        .locator("figure img")
        .evaluateAll((list) =>
          list.map((i) => [i.naturalWidth, i.naturalHeight]),
        );
      const hd = pair === "D,E" && ["hero", "brass"].includes(view);
      const goal = hd ? [2880, 1800] : [1440, 900];
      assert.deepEqual(dims, [goal, goal]);
      if (hd) result.hd.push(view);
      assert.equal(new URL(page.url()).hash, "#" + pair + "," + view);
      result.pairs++;
    }
  }
  assert.equal(result.pairs, 50);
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
    await page.setViewportSize({ width, height });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      path: "docs/rendering-evidence/hybrid/viewer-" + width + ".png",
      fullPage: true,
    });
  }
  const link = await page.locator("#live").getAttribute("href");
  result.preview = new URL(link, root).href;
  assert.equal(
    result.preview,
    "http://localhost:5176/?exp=electric-bell&wear=D&hybrid=D",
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
  await page.mouse.move(735, 410);
  await page.mouse.down();
  await page.mouse.move(910, 455, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  await page.screenshot({ path: "docs/rendering-evidence/hybrid/orbit.png" });
  result.afterOrbit = await page.evaluate(() => ({
    strikes: window.__INTERACTIVE_LAB.getPhysics().strikeCount,
    updates: window.hybridAudit.updates,
  }));
  assert.ok(result.afterOrbit.updates > 7);
  assert.deepEqual(result.errors, []);
  console.log(result);
  await fs.writeFile(
    "docs/rendering-evidence/hybrid/viewer.json",
    JSON.stringify(result, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
