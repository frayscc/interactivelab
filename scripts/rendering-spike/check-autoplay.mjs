// Run against npm run preview -- --port 5183 --strictPort. These two Chrome
// policies apply only to isolated test profiles. Headless runs measure the
// application's Web Audio graph, not the computer's volume or speakers.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.LAB_URL || 'http://localhost:5183';
const ids = ['electric-bell', 'electromagnetic-relay', 'ampere-force', 'coil-in-magnetic-field'];
const report = { cases: [], errors: [] };

// Tap the same signal as the output, without replacing or resuming any context.
function monitor() {
  const outputs = [];
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...args) {
    const result = connect.call(this, dest, ...args);
    if (dest === this.context.destination) {
      const meter = this.context.createAnalyser();
      meter.fftSize = 4096;
      connect.call(this, meter);
      outputs.push({ meter, samples: new Float32Array(meter.fftSize) });
    }
    return result;
  };
  let peak = 0;
  setInterval(() => {
    for (const { meter, samples } of outputs) {
      if (meter.context.state !== 'running') continue;
      meter.getFloatTimeDomainData(samples);
      for (const x of samples) peak = Math.max(peak, Math.abs(x));
    }
  }, 25);
  window.audioCheck = (clear = false) => {
    if (clear) peak = 0;
    return {
      id: window.__INTERACTIVE_LAB?.experimentId,
      activated: navigator.userActivation.hasBeenActive,
      enabled: document.querySelector('#toggle-audio')?.classList.contains('active'),
      states: outputs.map(({ meter }) => meter.context.state),
      peak,
    };
  };
}

async function test(browser, id, gesture) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    hasTouch: gesture === 'touch',
  });
  page.on('pageerror', (e) => report.errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text());
  });
  await page.addInitScript(monitor);
  const cdp = await page.context().newCDPSession(page);
  // Playwright's evaluate can set userGesture:true. Even our initial readiness
  // checks must leave the page unactivated for the restricted case to be valid.
  async function read(clear = false) {
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: 'window.audioCheck(' + clear + ')',
      userGesture: false,
      returnByValue: true,
    });
    return result.value;
  }
  async function waitFor(predicate, label) {
    const deadline = Date.now() + 20000;
    let state;
    do {
      state = await read();
      if (predicate(state)) return state;
      await page.waitForTimeout(80);
    } while (Date.now() < deadline);
    assert.fail([id, gesture, label, JSON.stringify(state), ...report.errors].join(' '));
  }
  const heard = (s) => s.states.includes('running') && s.peak > 0.0001;
  const select = async (target) => {
    await page.locator('#btn-exp-switcher').click();
    await page.locator('[data-exp-id="' + target + '"]').click();
    await waitFor((s) => s.id === target, 'switch experiment');
  };
  try {
    await page.goto(base + '/?lab=legacy&exp=' + id);
    const before = await waitFor(
      (s) => s.id === id && s.states.includes(gesture ? 'suspended' : 'running'),
      'startup audio state',
    );
    assert.equal(before.activated, false);
    assert.equal(before.enabled, true);
    const row = { id, gesture, before };
    if (gesture) {
      await page.waitForTimeout(450);
      assert.equal((await read()).peak, 0);
      if (gesture === 'key') await page.keyboard.press('a');
      else if (gesture === 'touch') await page.touchscreen.tap(2, 2);
      else await page.mouse.click(2, 2);
    }
    // The coil starts with an open circuit. Do not expect sound for a stationary apparatus.
    if (id !== ids[0]) await page.locator('#btn-switch').click();
    row.signal = await waitFor(heard, 'output signal');
    if (id === ids[0]) assert.equal(row.signal.activated, Boolean(gesture));
    if (gesture === 'key') {
      await select(ids[3]);
      await waitFor((s) => s.enabled && s.states.includes('running'), 'audio after switch');
      await page.locator('#btn-tray').click();
      await page.locator('#toggle-audio').click();
      await page.locator('#btn-tray').click();
      await read(true);
      await select(ids[0]);
      await page.waitForTimeout(1100);
      row.muted = await read();
      assert.equal(row.muted.states.length, 1, 'unexpected new audio output on switching');
      assert.equal(row.muted.enabled, false);
      assert.equal(row.muted.peak, 0);
      await page.locator('#btn-tray').click();
      await page.locator('#toggle-audio').click();
      row.restored = await waitFor((s) => s.enabled && heard(s), 'unmute');
    }
    report.cases.push(row);
  } finally {
    await page.close();
  }
}

for (const policy of ['no-user-gesture-required', 'document-user-activation-required']) {
  const args = ['--autoplay-policy=' + policy];
  if (process.platform === 'darwin') args.push('--use-angle=metal');
  const browser = await chromium.launch({ channel: 'chrome', args });
  report.browser = browser.version();
  try {
    if (policy === 'no-user-gesture-required') {
      for (const id of ids) await test(browser, id, null);
    } else {
      for (const gesture of ['pointer', 'touch', 'key']) await test(browser, ids[0], gesture);
    }
  } finally {
    await browser.close();
  }
}
assert.deepEqual(report.errors, []);
const json = JSON.stringify(report, null, 2);
if (process.env.LAB_OUTPUT) {
  await mkdir(process.env.LAB_OUTPUT, { recursive: true });
  await writeFile(process.env.LAB_OUTPUT + '/autoplay.json', json + '\n');
}
console.log(json);
