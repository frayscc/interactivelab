// LAB_URL points to Vite or vite preview. --previews rebuilds the small directory
// thumbnails from this project's real WebGL output, without any third-party media.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://127.0.0.1:5173/';
const out = process.env.LAB_OUTPUT || join(tmpdir(), 'il-studio');
await mkdir(out, {recursive: true});
const ids = ['current-voltage', 'coil-in-magnetic-field', 'electric-bell'];
const previews = process.argv.includes('--previews');
const browser = await chromium.launch({channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : []});
try {
  const p = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('response', r => { if (r.status() >= 400) errors.push([r.url(),r.status()]); });
  p.setDefaultTimeout(9000);
  const click = async selector => { await p.click(selector); await p.mouse.move(2,2); };
  const shot = async name => {
    await p.waitForTimeout(350);
    await p.screenshot({path: join(out, name+'.png')});
  };
  if (process.argv.includes('--compare')) {
    assert(process.env.BASELINE_URL);
    for (const id of ids) {
      let reference;
      for (const original of [true, false]) {
        const url = new URL(original ? process.env.BASELINE_URL : base);
        url.searchParams.set('lab', original ? 'legacy' : 'studio');
        url.searchParams.set('exp', id);
        await p.goto(url.href);
        await p.waitForFunction(() => window.__INTERACTIVE_LAB);
        if (id === 'electric-bell') {
          await p.waitForFunction(() => window.__INTERACTIVE_LAB.getBellQuality() === 'ready');
          await click('#btn-switch');
        }
        // Neutralize HUD framing without touching world geometry, lights or camera.
        // LabShell offsets projection using the midpoint of overviewBounds.
        const inset = id === ids[0] ? .13 : .135;
        await p.addStyleTag({content: `
          body > :not(#stage-container), #labels-layer { visibility:hidden !important }
          body #top-bar { top:0!important; height:${inset*1080}px!important; }
          body #bottom-dock { bottom:0!important; height:0!important; padding:0!important; border:none!important }
          .controls-row { position:absolute; top:180px; }
        `});
        await p.waitForTimeout(1800);
        await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
        const projected = await p.evaluate(() => [[0,0,0],[.12,0,-.04],[-.11,.05,.04]]
          .map(xyz => window.__INTERACTIVE_LAB.project(...xyz)));
        if (original) reference = projected;
        else for (const [i, point] of projected.entries()) {
          const other = reference[i];
          assert(Math.hypot(point.x-other.x, point.y-other.y) < .1, JSON.stringify({id, projected, reference}));
        }
        await shot((original ? 'baseline-' : 'studio-') + id);
        console.log(id, original, projected);
      }
    }
    assert.deepEqual(errors, []);
  } else if (!previews) {
    await p.goto(base);
    await p.waitForSelector('.lesson:visible');
    assert.equal(await p.locator('.lesson:visible').count(), 38);
    await p.waitForFunction(() => [...document.images].filter(img => img.loading !== 'lazy').every(img => img.naturalWidth > 0));
    assert.equal(await p.locator('canvas').count(), 0);
    await shot('menu');
    await click('[data-subject="电与磁"]');
    assert.equal(await p.locator('.lesson:visible').count(), 12);
    await p.selectOption('select', '欧姆定律');
    assert(await p.isVisible('.empty'));
    await click('.empty button');
    await p.fill('input','电压加倍 17.1');
    assert.equal(await p.locator('.lesson:visible').count(), 1);
    await click('.lesson:visible');
    await click('.back');
    await p.waitForSelector('.lesson:visible');
    assert.equal(await p.inputValue('input'), '电压加倍 17.1');
  }
  const inside = () => p.evaluate(() => {
    const visible = [...document.querySelectorAll('#top-bar button, #bottom-dock button, summary, .bar-left, .bar-right, .controls-row')];
    return visible.filter(el => el.checkVisibility()).filter(el => {
      const r = el.getBoundingClientRect();
      return r.x < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
    }).map(el => el.id || el.className);
  });
  if (!process.argv.includes('--compare')) for (const id of ids) {
    if (process.env.LAB_EXP && process.env.LAB_EXP !== id) continue;
    await p.goto(base + '?lab=studio&exp=' + id + (process.env.LAB_EFFICIENT ? '&perf=efficient' : process.env.LAB_ADAPTIVE ? '&perf=adaptive' : process.env.LAB_OPTIMIZED ? '&perf=optimized' : ''));
    await p.waitForFunction(() => window.__INTERACTIVE_LAB && document.body.classList.contains('studio'));
    await p.waitForTimeout(1200);
    console.log(id, await p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics()));
    if (previews) {
      if (id === 'electric-bell') await click('#btn-switch');
      await click('#clean');
      await p.addStyleTag({content: '#leave-clean { visibility:hidden }'});
      await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
      const buffer = await p.screenshot({clip:{x:150,y:0,width:1620,height:1080}});
      await sharp(buffer).resize(1080).webp({quality:91}).toFile('src/studio/previews/'+id+'.webp');
      continue;
    }
    assert.equal(await p.textContent('#val-speed'), '1.00×');
    assert.deepEqual(await inside(), []);
    await shot(id);
    await p.setViewportSize({width:1366, height:768});
    assert.deepEqual(await inside(), []);
    await shot(id+'-small');
    await p.setViewportSize({width:1920, height:1080});
    await click('#toggle-audio');
    assert.equal(await p.getAttribute('#toggle-audio','aria-pressed'), 'false');
    await p.waitForFunction(() => document.querySelector('canvas').width === 1920);
    await click('#top-bar summary');
    await click('[data-cam="overview"]');
    await click('#bottom-dock summary');
    await click('[data-speed="0.20"]');
    assert.equal(await p.textContent('#val-speed'), '0.20×');
    await click('#bottom-dock summary');
    await click('[data-speed="1.0"]');
    await click('#btn-present');
    await p.waitForFunction(() => !!document.fullscreenElement);
    await click('#btn-present');
    await p.waitForFunction(() => !document.fullscreenElement);
    await click('#clean');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#mode-cutaway').count(), 0);
    assert.equal(await p.locator('.process-strip,#live-status-pill').count(), 0);
    assert.equal(await p.isVisible('#mode-schem'), id !== ids[0]);
    if (id !== ids[0]) {
      await click('#mode-schem');
      await p.waitForTimeout(1120);
      await shot(id+'-schematic');
      await click('#mode-real');
      await p.waitForTimeout(1100);
    }
    await click('#btn-tray');
    if (id === ids[2]) await p.waitForTimeout(1150);
    await shot(id+'-settings');
    await click('#toggle-pip');
    assert(await p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics().pipEnabled));
    await shot(id+'-pip');
    await click('#toggle-pip');
    const faults = await p.locator('#fault-select option').evaluateAll(opts => opts.map(o => o.value));
    assert.equal(faults.length, id === ids[0] ? 3 : id === ids[1] ? 0 : 7);
    for (const fault of faults.slice(1)) {
      await p.selectOption('#fault-select', fault);
      if (fault === 'wire_broken') {
        await p.waitForTimeout(800);
        await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
      }
      await p.waitForFunction(f => {
        const api = window.__INTERACTIVE_LAB;
        return (api.getPhysics?.().faultMode ?? api.getState?.().fault) === f;
      }, fault);
    }
    if (faults.length) await p.selectOption('#fault-select', faults[0]);
    await click('#btn-tray');
    await click('#btn-reset');
    await click('#btn-switch');
    await p.waitForTimeout(750);
    await shot(id+'-switch');
    if (id === ids[0]) {
      await click('#btn-notebook');
      for (const [value, voltage, current] of [[50,'0.52','0.051'],[20,'1.01','0.104'],[5,'2.00','0.190']]) {
        await p.locator('[data-slider=rheostat]').fill(String(value));
        await p.waitForSelector('#record-reading:enabled');
        await click('#record-reading');
        const inputs = p.locator('#notebook tbody tr:last-child input');
        assert.equal(await inputs.count(), 2);
        assert.equal(await inputs.first().inputValue(),'');
        assert.equal(await inputs.last().inputValue(),'');
        await inputs.first().fill(voltage);
        await inputs.last().fill(current);
        assert.equal(await inputs.last().inputValue(), current);
      }
      await click('#plot-readings');
      assert.equal(await p.locator('#reading-chart circle').count(),3);
      await shot('plot');
      await click('#btn-diagram');
      assert(await p.isVisible('#diagram-card'));
      await shot('circuit');
      await click('#diagram-close');
    } else if (id === ids[1]) {
      await click('[data-action=preset-yi]');
      await click('#btn-step');
      await p.waitForFunction(() => {
        const api = window.__INTERACTIVE_LAB;
        return api.getThetaDeg() === 90 && api.physics.currentNorm > .08 && !api.physics.playing;
      });
      await shot('balance');
    } else {
      await click('#btn-step');
      await p.waitForFunction(() => !window.__INTERACTIVE_LAB.getPhysics().playing);
      await shot('step');
      await click('#top-bar summary');
      await click('[data-cam=contact]');
      await p.waitForTimeout(1100);
      await shot('contact');
      await click('#btn-tray');
      await p.selectOption('#fault-select', 'screw_too_loose');
      await shot('fault');
    }
  }
  if (!previews && !process.argv.includes('--compare')) {
    for (const query of ['?lab=legacy&exp=ammeter', '?lab=legacy&exp=electric-bell']) {
      await p.goto(base + query);
      await p.waitForFunction(() => window.__INTERACTIVE_LAB);
      assert(!await p.isVisible('.studio'));
      await click('#btn-exp-switcher');
      assert(await p.isVisible('#exp-switcher-popover'));
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
