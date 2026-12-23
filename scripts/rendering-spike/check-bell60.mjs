// Run against vite preview. Use --baseline for the unmodified production build.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.LAB_URL || 'http://127.0.0.1:5281';
const out = process.env.LAB_OUTPUT || join(tmpdir(), 'interactivelab-bell60');
const baseline = process.argv.includes('--baseline');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const report = { browser: browser.version(), errors: [] };
  p.on('console', m => {
    if (m.type() === 'error') {
      console.error(m.text().slice(0, 400));
      report.errors.push(m.text().slice(0, 1000));
    }
  });
  p.on('pageerror', e => report.errors.push(String(e)));
  p.on('response', r => { if (r.status() >= 400) report.errors.push([r.status(), r.url()]); });
  // Count shadow and cube-camera passes too. renderer.info resets on nested renders.
  await p.addInitScript(() => {
    window.calls = 0;
    const proto = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = proto[name];
      proto[name] = function (...args) {
        window.calls++;
        return draw.apply(this, args);
      };
    }
  });
  const click = async id => { await p.locator(id).click(); await p.mouse.move(2, 2); };
  const shot = name => p.screenshot({ path: out + '/' + name + '.png' });
  const stats = () => p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
  const ready = () => p.waitForFunction(() => window.__INTERACTIVE_LAB?.getBellQuality?.() === 'ready');
  const idle = () => p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
  const checkOutput = async (width, height) => {
    const { output, padding, live, hitArea } = await p.evaluate(() => {
      const c = document.querySelector('#webgl-canvas');
      const plate = document.querySelector('#stage-container canvas[aria-hidden="true"]');
      const style = getComputedStyle(c);
      const pad = ['Left', 'Right', 'Top', 'Bottom'].map(k => parseFloat(style['padding' + k]) * devicePixelRatio);
      return {
        output: plate && [plate.width, plate.height], live: [c.width, c.height], padding: pad,
        hitArea: [c.clientWidth * devicePixelRatio, c.clientHeight * devicePixelRatio],
      };
    });
    assert.deepEqual(output, [width, height]);
    assert.deepEqual(hitArea, output, 'pointer target must stay full size');
    assert.ok(Math.abs(live[0] + padding[0] + padding[1] - width) < .5);
    assert.ok(Math.abs(live[1] + padding[2] + padding[3] - height) < .5);
  };
  const measure = async (name, travel = false) => {
    const seconds = travel || name === 'inset' ? 6 : 20;
    const counters = seconds === 20 && process.argv.includes('--apple-gpu')
      ? promisify(execFile)('python3', ['scripts/rendering-spike/gpu-power.py', String(seconds - 1)])
          .then(({ stdout }) => JSON.parse(stdout)).catch(e => ({ error: e.message }))
      : null;
    const m = await p.evaluate(async ({ travel, seconds }) => {
      const lab = window.__INTERACTIVE_LAB;
      const nameTarget = lab.getDiagnostics().targetFps ?? 30;
      const start = performance.now();
      let next = start, index = 0, callbacks = 0;
      const rows = [];
      do {
        await new Promise(requestAnimationFrame);
        callbacks++;
        const d = lab.getDiagnostics();
        if (travel && index < 8 && performance.now() >= next) {
          lab.flyTo(['hammer', 'overview', 'contact', 'overview'][index++ % 4]);
          next += 750;
        }
        if (d.frames !== rows.at(-1)?.frame)
          rows.push({ frame: d.frames, time: d.lastFrameTime, calls: window.calls, dpr: d.dpr });
      } while (performance.now() - start < seconds * 1000);
      const callbackHz = +(callbacks * 1000 / (performance.now() - start)).toFixed(1);
      const canvas = document.getElementById('webgl-canvas');
      const dt = rows.slice(1).map((v, i) => v.time - rows[i].time).sort((a,b) => a-b);
      return {
        fps: +(1000 * dt.length / (rows.at(-1).time - rows[0].time)).toFixed(2),
        callbackHz,
        webglBuffer: [canvas.width, canvas.height],
        slowFrames: dt.filter(ms => ms > (nameTarget > 30 ? 25 : 42)).length,
        p95: +dt[Math.ceil(dt.length * .95) - 1].toFixed(2),
        callsPerFrame: +((rows.at(-1).calls - rows[0].calls) / dt.length).toFixed(1),
        dpr: [...new Set(rows.map(r => r.dpr))], frames: rows.length,
      };
    }, { travel, seconds });
    if (counters) {
      const hw = await counters;
      m.systemGPU = hw.error || { utilization: hw.gpuBusyPct, watts: hw.gpuWatts };
    }
    assert.ok(m.frames > 5);
    if (name === 'smooth' || name === 'smooth-camera') {
      assert.deepEqual(m.dpr, [1], '1080p must remain full resolution');
      if (!travel) {
        assert.ok(m.webglBuffer[0] * m.webglBuffer[1] < 1920 * 1080 * .60);
        await checkOutput(1920, 1080);
      }
      assert.ok(m.callsPerFrame < (travel ? 75 : 22), 'Check static cache and shadow passes');
    }
    console.log(name, m);
    report[name] = m;
  };
  await p.goto(base + '/?exp=electric-bell');
  await ready();
  report.renderer = await p.evaluate(() => {
    const gl = [...document.querySelectorAll('canvas')].map(c => c.getContext('webgl2')).find(Boolean);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  });
  console.log(report.renderer);
  for (const mode of baseline ? ['before'] : ['smooth', 'high']) {
    if (mode === 'high') {
      await click('#btn-tray');
      await click('#bell-high');
      await click('#btn-tray');
    }
    if (!baseline) assert.equal((await stats()).targetFps, mode === 'smooth' ? 60 : 30);
    if (await p.locator('#btn-switch.off').count()) await click('#btn-switch');
    await p.waitForTimeout(5000);
    await measure(mode);
    await shot(mode);
    await measure(mode + '-camera', true);
    await p.evaluate(() => window.__INTERACTIVE_LAB.flyTo('overview'));
    await p.waitForTimeout(1300);
    await click('#btn-switch');
    await p.waitForTimeout(1200);
    await idle();
    const s = await stats();
    await p.waitForTimeout(1200);
    assert.equal((await stats()).frames, s.frames);
    assert.equal(s.dpr, 1);
    assert.equal(s.moving, false);
    assert.equal(await p.locator('#stage-container canvas').count(), 1);
    await shot(mode + '-idle');
    if (mode === 'smooth') {
      await p.evaluate(() => window.__INTERACTIVE_LAB.flyTo('hammer'));
      await p.waitForTimeout(1200);
      await shot('hammer');
      await p.evaluate(() => window.__INTERACTIVE_LAB.flyTo('overview'));
      await p.waitForTimeout(1200);
      await click('#mode-schem');
      await p.waitForTimeout(1800);
      await shot('schematic');
      await click('#mode-real');
      await p.waitForTimeout(1800);
      await click('#btn-switch');
      await click('#btn-tray');
      await p.waitForTimeout(2000);
      assert.match(await p.locator('#bell-performance').innerText(), /FPS/);
      await p.waitForFunction(() => /回调.*P95/.test(document.querySelector('#bell-timing').innerText));
      await shot('settings');
      await click('#toggle-pip');
      await p.waitForTimeout(1000);
      await measure('inset');
      await shot('inset');
      assert.equal((await stats()).pipEnabled, true);
      await click('#toggle-pip');
      await click('#btn-tray');
    }
  }
  if (!baseline) {
    await p.reload();
    await ready();
    assert.equal((await stats()).targetFps, 30);
    await click('#btn-tray');
    await click('#bell-smooth');
    await click('#btn-tray');
    await p.waitForTimeout(1800);
    assert.equal((await stats()).targetFps, 60);
    await shot('restored');
    await p.setViewportSize({ width: 1366, height: 768 });
    await p.waitForTimeout(1300);
    assert.equal((await stats()).dpr, 1);
    await checkOutput(1366, 768);
    await shot('resized');
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 720, deviceScaleFactor: 1.5, mobile: false,
    });
    await p.waitForTimeout(1200);
    await checkOutput(1920, 1080);
    // Playwright's normal screenshot restores the original 1366 × 768
    // viewport. Capture through the same CDP session as the DPR override.
    const captureScaled = async name => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(out, name + '.png'), Buffer.from(data, 'base64'));
    };
    await captureScaled('scaled');
    // Artificially skip every other browser callback to exercise the weak-GPU
    // path. Never include this interval in the performance measurements above.
    await p.evaluate(() => {
      const native = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = fn => native(() => native(fn));
      window.restoreClock = () => { window.requestAnimationFrame = native; };
    });
    await p.waitForFunction(() => document.querySelector('#webgl-canvas').dataset.bellScale === '80');
    const fallback = await p.evaluate(() => {
      const c = document.querySelector('#webgl-canvas');
      const plate = document.querySelector('#stage-container canvas[aria-hidden="true"]');
      window.restoreClock();
      return { output: [plate.width, plate.height], foreground: [c.width, c.height] };
    });
    assert.deepEqual(fallback.output, [1920, 1080]);
    assert.ok(fallback.foreground[0] * fallback.foreground[1] < 1920 * 1080 * .4);
    await captureScaled('scaled-fallback');
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await click('#mode-cutaway');
    await p.waitForTimeout(1400);
    await shot('cutaway');
    await click('#mode-real');
    await p.waitForTimeout(1400);
    await click('#btn-exp-switcher');
    await click('[data-exp-id="electromagnetic-relay"]');
    await p.waitForFunction(() => window.__INTERACTIVE_LAB?.experimentId === 'electromagnetic-relay');
    assert.equal((await stats()).targetFps, 30);
    await click('#btn-tray');
    assert.equal(await p.locator('#bell-quality').isVisible(), false);
  }
  console.log('Screenshots and report:', out);
  await writeFile(out + (baseline ? '/baseline.json' : '/results.json'), JSON.stringify(report, null, 2));
  assert.deepEqual(report.errors, []);
} finally {
  await browser.close();
}
