// Read both sides of the simulated divider in Web Audio. The source varies
// throughout the song, so compare simultaneous signals instead of two notes.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const dir = process.env.LAB_OUTPUT || 'docs/extensions';
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const report = { errors: [], levels: [], browser: browser.version() };
p.on('pageerror', (e) => report.errors.push(e.message));
p.on('console', (m) => {
  if (m.type() === 'error' || /live studio fill|fallback lighting|WebGL: INVALID/i.test(m.text()))
    report.errors.push(m.text());
});
try {
  await p.addInitScript(() => {
    const orig = AudioBufferSourceNode.prototype.connect;
    AudioBufferSourceNode.prototype.connect = function (destination, ...rest) {
      const connected = orig.call(this, destination, ...rest);
      if (destination instanceof GainNode) {
        const a = this.context.createAnalyser(),
          b = this.context.createAnalyser();
        a.fftSize = b.fftSize = 4096;
        orig.call(this, a);
        destination.connect(b);
        // Copy both render quanta before reducing either buffer. Report the
        // median gain over 5 windows to reject a quantum boundary between reads.
        const input = new Float32Array(a.fftSize);
        const output = new Float32Array(b.fftSize);
        const rms = (buf) => Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
        window.audioRms = async () => {
          const windows = [];
          for (let i = 0; i < 5; i++) {
            await new Promise((resolve) => setTimeout(resolve, 40));
            a.getFloatTimeDomainData(input);
            b.getFloatTimeDomainData(output);
            windows.push({ input: rms(input), output: rms(output) });
          }
          windows.sort((l, r) => l.output / l.input - r.output / r.input);
          return { ...windows[2], state: a.context.state, windows };
        };
      }
      return connected;
    };
  });
  await p.goto((process.env.LAB_URL || 'http://127.0.0.1:5197/') + '?exp=potentiometer');
  await p.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio);
  await p.waitForTimeout(1000);
  const click = (s) => p.locator(s).click();
  const state = () => p.evaluate(() => window.__INTERACTIVE_LAB.getState());
  const project = (x, z) => p.evaluate(([x, z]) => window.__INTERACTIVE_LAB.project(x, 0.061, z), [x, z]);
  const from = await project(-0.067, -0.034),
    to = await project(-0.053, -0.02);
  const start = (await state()).level;
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(to.x, to.y, { steps: 18 });
  await p.mouse.up();
  const end = (await state()).level;
  report.drag = { start, end };
  assert(Math.abs(end - start - 100 / 3) < 2);
  await click('#btn-switch');
  await p.waitForFunction(() => !!window.audioRms);
  const volume = async (level) => {
    await p.locator('[data-slider="volume"]').evaluate((el, v) => {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(level));
    await p.waitForTimeout(450);
    const rms = await p.evaluate(() => window.audioRms());
    console.log(level, rms);
    report.levels.push({ level, ...rms });
    assert.equal(rms.state, 'running');
    assert(rms.input > 1e-5);
    if (!level) assert(rms.output < 1e-5);
    else assert(Math.abs(rms.output / rms.input - (level / 100) * 0.37) < 0.008);
  };
  for (const level of [25, 50, 100, 0, 75]) await volume(level);
  await click('#btn-tray');
  await p.selectOption('#fault-select', 'open');
  await p.waitForTimeout(450);
  report.disconnected = await p.evaluate(() => window.audioRms());
  assert(report.disconnected.input > 1e-5);
  assert(report.disconnected.output < 1e-5);
  assert.deepEqual(report.errors, []);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'audio.json'), JSON.stringify(report, null, 2) + '\n');
} finally {
  await browser.close();
}
