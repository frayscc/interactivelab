// Run against a live local preview. Check the moving hardware with pointer
// events, independently of the bottom slider used for graph regression.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://127.0.0.1:5197/';
const out = process.env.LAB_OUTPUT;
if (out) await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => {
  if (msg.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(msg.text()))
    errors.push(msg.text().slice(0, 500));
});
const click = async selector => {
  await page.locator(selector).click();
  await page.mouse.move(0, 0);
};
const state = () => page.evaluate(() => window.__INTERACTIVE_LAB.getState());
const steady = () => page.waitForFunction(() => window.__INTERACTIVE_LAB.physics.steady);
const project = xyz => page.evaluate(v => window.__INTERACTIVE_LAB.project(...v), xyz);
const shot = async name => {
  if (!out) return;
  await sharp(await page.screenshot()).webp({ quality: 93 }).toFile(join(out, name + '.webp'));
};
try {
  for (const id of ['current-voltage', 'current-resistance']) {
    await page.goto(base + '?exp=' + id);
    await page.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio);
    await page.waitForTimeout(950);
    const switchS = await project([0.086, 0.031, 0.022]);
    await page.mouse.click(switchS.x, switchS.y);
    await page.waitForFunction(() => window.__INTERACTIVE_LAB.physics.closed);
    await steady();
    const initial = await state();
    assert.equal(initial.rheostat, 50);
    await click('[data-cam="rheostat"]');
    await page.waitForTimeout(1100);
    const left = await project([0.0045, 0.041, 0.048]);
    const right = await project([0.030, 0.041, 0.048]);
    await page.mouse.move(left.x, left.y);
    await page.mouse.down();
    await page.mouse.move(right.x, right.y, { steps: 16 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await steady();
    const dragged = await state();
    assert(dragged.rheostat < 20 && dragged.current > initial.current, 'Dragging right must raise I');
    assert.equal(await page.locator('[data-slider="rheostat"]').getAttribute('dir'), 'rtl');
    await shot(id + '-drag');
    console.log(id, '3D switch closed, slider moved from 50 to', dragged.rheostat, 'Ω');
    if (id === 'current-voltage') continue;

    await click('[data-cam="load"]');
    await page.waitForTimeout(1100);
    for (const r of [5, 10, 15, 20, 25]) {
      if (r !== 5) {
        await click('[data-action="replace"]');
        await steady();
        const off = await state();
        assert(!off.switchClosed && off.rheostat === 50 && off.current === 0);
      }
      await click('[data-action="balance"]');
      await steady();
      const reading = await state();
      assert.equal(reading.resistance, r);
      assert.equal(reading.issue, '');
      assert.equal(reading.voltage, 1.5);
      assert.equal(reading.current, 1.5 / r);
      await page.waitForTimeout(150);
      await shot(id + '-load-' + r);
    }
    await click('[data-cam="meters"]');
    await page.waitForTimeout(1100);
    await shot(id + '-read');
  }
  assert.deepEqual(errors, []);
  console.log('Five resistance labels and constant-voltage readings sampled. No browser errors.');
} finally {
  await browser.close();
}
