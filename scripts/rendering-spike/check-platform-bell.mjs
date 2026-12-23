// Run against the normal app (LAB_URL). Optional --reference additionally
// checks the experimental E build from 403fdbc served at REFERENCE_URL.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const lab = process.env.LAB_URL || 'http://localhost:5181';
const reference = process.argv.includes('--reference');
const prior = process.env.REFERENCE_URL || 'http://localhost:5180';
const url = lab + '/?lab=legacy&exp=electric-bell';
const out = process.env.LAB_OUTPUT || 'docs/classroom/';
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const log = {
  browser: browser.version(),
  viewport: { width: 1920, height: 1080 },
  images: {},
  recovery: {},
  errors: [],
};
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function setup() {
  const p = await browser.newPage({ viewport: log.viewport, deviceScaleFactor: 1 });
  p.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text().slice(0, 500));
  });
  p.on('pageerror', (e) => log.errors.push(e.message));
  return p;
}

const state = (p) =>
  p.evaluate(() => {
    const app = window.__INTERACTIVE_LAB;
    return { id: app.experimentId, quality: app.getBellQuality?.(), diagnostics: app.getDiagnostics() };
  });
const waitForQuality = (p, phase) =>
  p.waitForFunction((phase) => window.__INTERACTIVE_LAB?.getBellQuality?.() === phase, phase);
async function changeExperiment(p, id) {
  await p.click('#btn-exp-switcher');
  await p.click('[data-exp-id="' + id + '"]');
  await p.waitForFunction((id) => window.__INTERACTIVE_LAB?.experimentId === id, id);
}

async function capture(p, key) {
  await p.mouse.move(1, 1);
  await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
  await p.waitForTimeout(200);
  const css = await p.addStyleTag({
    content: 'body>*:not(#stage-container),#labels-layer{visibility:hidden !important}',
  });
  const bytes = await p.screenshot();
  await css.evaluate((n) => n.remove());
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { diagnostics } = await state(p);
  assert.deepEqual([info.width, info.height, diagnostics.dpr, diagnostics.isIdle], [1920, 1080, 1, true]);
  const record = { png: digest(bytes), rgb: digest(data), triangles: diagnostics.triangles };
  log.images[key] = record;
  return record.rgb;
}
async function visual(old) {
  const p = await setup();
  try {
    if (old) {
      await p.goto(
        prior + '/?lab=legacy&exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=E',
      );
      await p.waitForFunction(() => window.deliveryAudit?.hdMs);
    } else {
      await p.goto(url);
      await waitForQuality(p, 'ready');
    }
    await p.waitForFunction(() => window.__INTERACTIVE_LAB.getPhysics().strikeCount > 0);
    await p.click('#btn-switch');
    await p.waitForFunction(() => !window.__INTERACTIVE_LAB.getPhysics().switchClosed);
    const open = await capture(p, old ? 'prior' : 'open');
    if (old) return;
    if (reference) assert.equal(open, log.images.prior.rgb);
    await p.click('#mode-schem');
    await p.waitForTimeout(1900);
    const schematic = await capture(p, 'schematic');
    assert.notEqual(schematic, open);
    await p.click('#mode-real');
    await p.waitForTimeout(1900);
    assert.equal(await capture(p, 'returned'), open);
  } finally {
    await p.close();
  }
}

async function recovery() {
  const p = await setup();
  try {
    const corrupt = (route) => route.fulfill({ body: 'bad data' });
    await p.route('**/materials.bin*', corrupt, { times: 1 });
    await p.goto(url);
    await waitForQuality(p, 'fallback');
    await p.waitForFunction(() => window.__INTERACTIVE_LAB.getPhysics().strikeCount > 1);
    log.recovery.invalidHD = await state(p);
    await changeExperiment(p, 'ampere-force');
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let started = false;
    await p.route(
      '**/materials.bin*',
      async (route) => {
        started = true;
        await gate;
        await route.continue().catch(() => {});
      },
      { times: 1 },
    );
    await changeExperiment(p, 'electric-bell');
    try {
      for (let i = 0; i < 100 && !started; i++) await p.waitForTimeout(100);
      assert.ok(started);
      log.recovery.staging = await state(p);
      assert.equal(log.recovery.staging.quality, 'preview');
      await changeExperiment(p, 'coil-in-magnetic-field');
    } finally {
      release();
    }
    log.recovery.switched = await state(p);
    await changeExperiment(p, 'electric-bell');
    await waitForQuality(p, 'ready');
    await p.waitForFunction(() => window.__INTERACTIVE_LAB.getPhysics().strikeCount > 1);
    log.recovery.reentered = await state(p);
    await p.route('**/layout.json*', corrupt, { times: 1 });
    await p.reload();
    await waitForQuality(p, 'fallback');
    await p.waitForFunction(() => window.__INTERACTIVE_LAB.getPhysics().strikeCount > 1);
    log.recovery.invalidLayout = await state(p);
  } finally {
    await p.close();
  }
}
try {
  if (reference) await visual(true);
  await visual(false);
  await recovery();
  assert.deepEqual(log.errors, []);
  if (reference || process.env.LAB_OUTPUT) {
    await mkdir(out, { recursive: true });
    await writeFile(out + 'bell-parity.json', JSON.stringify(log, null, 2) + '\n');
  }
  console.log(log.images, 'Mode round-trip, recovery and switch during HD upgrade passed');
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3500).unref())]);
}
process.exit(0);
