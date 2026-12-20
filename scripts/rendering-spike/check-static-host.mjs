// Smoke the complete WebGL path including resources requested after first paint.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const url = process.env.LAB_URL || 'http://127.0.0.1:8787/';
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [],
  files = new Set();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (
    m.type() === 'error' ||
    /fallback lighting|assets unavailable|live studio fill|WebGL: INVALID/i.test(m.text())
  )
    errors.push(m.text());
});
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.url() + ' ' + r.status());
  files.add(new URL(r.url()).pathname);
});
try {
  for (const id of ['electric-bell', 'ampere-rule', 'ammeter', 'lamp-power']) {
    const path = id === 'ammeter' && process.argv.includes('--workers') ? 'exp/ammeter' : '?exp=' + id;
    await page.goto(new URL(path, url).href);
    await page.waitForFunction(
      (id) =>
        window.__INTERACTIVE_LAB?.experimentId === id && window.__INTERACTIVE_LAB.getDiagnostics().studio,
      id,
    );
    if (id === 'electric-bell')
      await page.waitForFunction(() => window.__INTERACTIVE_LAB.getBellQuality() === 'ready');
    if (id === 'ammeter') {
      await page.click('#btn-switch');
      await page.click('[data-action=inside]');
      await page.waitForFunction(
        () => window.__INTERACTIVE_LAB.getCircuit().inside && window.__INTERACTIVE_LAB.getCircuit().steady,
      );
    }
    if (id === 'lamp-power') {
      await page.click('#btn-switch');
      await page.click('[data-action=rated]');
      await page.waitForFunction(() => Math.abs(window.__INTERACTIVE_LAB.getCircuit().voltage - 2.5) < 0.003);
    }
    assert.deepEqual(errors, []);
    console.log(url, id, 'OK');
  }
  for (const asset of [
    'electric-bell/materials.bin',
    'ampere-rule-hand.glb',
    'meter-movement.glb',
    'meter-movement-light.bin',
    'circuit-bench.glb',
    'circuit-bench-light.bin',
  ]) {
    assert(files.has('/models/' + asset), asset + ' missing from the network log');
  }
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
