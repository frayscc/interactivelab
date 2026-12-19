// Record the live WebGL page and its actual controls, without modifying the simulation clock.
// The generated film is a local review artifact outside the production package.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.LAB_URL || 'http://127.0.0.1:5197/';
const out = 'assets/experiments/ampere-rule/build/grip';
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'interactivelab-grip-'));
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--window-size=1720,1080', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const viewport = { width: 1600, height: 900 };
const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
const cdp = await page.context().newCDPSession(page);
const { windowId } = await cdp.send('Browser.getWindowForTarget');
await cdp.send('Browser.setWindowBounds',{windowId,bounds:{width:viewport.width,height:viewport.height+87}});
const frames = [];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const click = async (id) => {
  await page.locator(id).click();
  await page.mouse.move(2, 2);
};
try {
  await page.goto(base + '?exp=ampere-rule');
  await page.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio);
  await page.waitForTimeout(1000);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    const filename = join(dir, frames.length + '.jpg');
    writeFileSync(filename, Buffer.from(data, 'base64'));
    frames.push({ filename, t: metadata.timestamp });
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 94,
    maxWidth: viewport.width,
    maxHeight: viewport.height,
    everyNthFrame: 1,
  });
  await page.waitForTimeout(750);
  // Gray-code order means exactly one independent variable changes per comparison.
  const seen = new Set();
  for (const id of ['#btn-switch', '[data-action="reverse"]', '[data-action="wind"]', '[data-action="reverse"]']) {
    await click(id);
    await page.waitForTimeout(250);
    await page.waitForFunction(() => window.__INTERACTIVE_LAB.getState().hand === 1);
    const state = await page.evaluate(() => window.__INTERACTIVE_LAB.getState());
    assert.equal(state.north, state.polarity * state.winding);
    seen.add(state.polarity + ',' + state.winding);
    await page.waitForTimeout(600);
    await click('[data-cam="' + (state.north === 1 ? 'coil' : 'rear') + '"]');
    await page.waitForTimeout(2150);
    await click('[data-cam="overview"]');
    await page.waitForTimeout(1350);
  }
  assert.equal(seen.size, 4);
  await cdp.send('Page.stopScreencast');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
assert(frames.length > 200);
const entries = frames.map(({ filename, t }, i) => {
  const dt = i + 1 < frames.length ? frames[i + 1].t - t : 0.6;
  return "file '" + filename + "'\noption framerate 1000\nduration " + Math.max(0.001, dt).toFixed(6);
});
const list = join(dir, 'frames.txt');
writeFileSync(list, entries.join('\n') + '\n');
const dest = join(out, 'ampere-rule.mp4');
execFileSync(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    list,
    '-vf',
    'fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
    '-c:v',
    'libx264',
    '-crf',
    '18',
    '-preset',
    'fast',
    '-movflags',
    '+faststart',
    dest,
  ],
  { stdio: 'inherit' },
);
// The raw intermediate frames alone are much larger than the recording.
for (const { filename } of frames) unlinkSync(filename);
unlinkSync(list);
rmdirSync(dir);
console.log(dest, frames.length, 'Chrome frames, duration', frames.at(-1).t - frames[0].t);
