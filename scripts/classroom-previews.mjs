// Rebuild the directory from the actual classroom cameras and WebGL assets.
// Start Vite, then run node scripts/classroom-previews.mjs [experiment-id ...].
// LAB_OUTPUT lets reviewers check the generated WebP files outside the source tree.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL ?? 'http://127.0.0.1:5173/';
const output = process.env.LAB_OUTPUT || 'src/studio/previews';
const subset = process.argv.slice(2);
const browser = await chromium.launch({
  channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  // Other Vite edits should not interrupt a long capture sequence.
  await page.routeWebSocket(/ws:\/\/.*\?token=/, () => {});
  page.setDefaultTimeout(15000);
  await page.goto(new URL('?lab=studio', base).href);
  await page.waitForSelector('a.lesson');
  const ids = await page.locator('a.lesson').evaluateAll(links => links.map(link => link.dataset.id));
  assert(ids.length && new Set(ids).size === ids.length);
  for (const id of subset) assert(ids.includes(id), 'Unknown experiment ' + id);

  const failures = [];
  const previews = new Map();
  await mkdir(output, {recursive: true});
  page.on('pageerror', e => { console.error(e); failures.push([page.url(), e.message]); });
  page.on('console', m => { if (m.type() === 'error') failures.push([page.url(), m.text()]); });
  for (const id of subset.length ? subset : ids) {
    await page.goto(new URL('?lab=studio&exp=' + id, base).href);
    await page.waitForFunction(id => window.__INTERACTIVE_LAB?.experimentId === id &&
      window.__INTERACTIVE_LAB.getDiagnostics().frames >= 2, id);
    // Select the characteristic operating state using the public controls.
    if (id === 'electric-bell' || id === 'led-polarity' || id === 'lamp-power') await page.click('#btn-switch');
    if (id === 'ampere-rule') {
      for (let step = 0; step < 3; step++) await page.click('#btn-step');
      await page.waitForFunction(() => window.__INTERACTIVE_LAB.getState().hand === 1);
    }
    if (id === 'ammeter' || id === 'voltmeter') {
      await page.evaluate(id => window.__INTERACTIVE_LAB.flyTo(id), id);
    }
    if (id === 'series-parallel-circuit' || id === 'voltage-law') await page.click('[data-action="mode"]');
    await page.click('#clean');
    await page.mouse.move(1, 1);
    await page.addStyleTag({content: 'body > :not(#stage-container), #labels-layer { visibility:hidden!important }'});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(950);
    assert.equal(await page.locator('#webgl-canvas').evaluate(canvas => canvas.width), 1920);
    const low = ['ampere-rule', 'led-polarity', 'static-electricity', 'electroscope'].includes(id);
    const clip = low ? { x: 285, y: 120, width: 1350, height: 900 } : { x: 150, y: 0, width: 1620, height: 1080 };
    const image = await page.screenshot({ clip });
    const thumbnail = await sharp(image).resize(1080).webp({quality: 90}).toBuffer();
    if (process.env.LAB_OUTPUT) await writeFile(join(output, id + '.webp'), thumbnail);
    else previews.set(id, thumbnail);
    console.log(id, thumbnail.length);
  }
  assert.deepEqual(failures, []);
  // Write only after the last navigation, to avoid triggering Vite hot reloads.
  for (const [id, data] of previews) await writeFile(join(output, id + '.webp'), data);
} finally {
  await browser.close();
}
