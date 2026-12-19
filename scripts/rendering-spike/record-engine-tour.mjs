// Local, silent review video. Chrome draws the real page and its controls at one
// simulation step per video frame. This deliberately does not measure live FPS.
// LAB_VIDEO_SECONDS=2 node scripts/rendering-spike/record-engine-tour.mjs /tmp/test.mp4
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { chromium } from 'playwright';

const url = new URL('?exp=four-stroke-engine', process.env.LAB_URL || 'http://127.0.0.1:5197/');
const output = process.argv[2] || 'assets/experiments/four-stroke-engine/build/tour/preview.mp4';
const fps = 30;
const duration = 15 + 8;
const count = Math.round(Number(process.env.LAB_VIDEO_SECONDS || duration) * fps);
assert(count >= 1 && count <= duration * fps && output.endsWith('.mp4'));
await mkdir(dirname(output), { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /fallback lighting|WebGL: INVALID/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(url.href);
  await page.waitForFunction(() => {
    const d = window.__INTERACTIVE_LAB?.getDiagnostics();
    return d?.studio && d.isIdle;
  });
  await page.evaluate(async (fps) => {
    await document.fonts.ready;
    // Let the already scheduled animation callback run and collect its
    // successor. Leave the renderer, camera and physics code untouched.
    const callbacks = [];
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => callbacks.push(fn);
    const origin = await new Promise((resolve) => raf(resolve));
    document.getElementById('btn-play').click();
    window.nextFrame = (i) => {
      for (const fn of callbacks.splice(0)) fn(origin + (i * 1000) / fps);
      const lab = window.__INTERACTIVE_LAB;
      return { ...lab.getState(), frames: lab.getDiagnostics().frames };
    };
  }, fps);

  async function* frames() {
    let previous;
    for (let i = 1; i <= count; i++) {
      const state = await page.evaluate((n) => window.nextFrame(n), i);
      assert.deepEqual(errors, []);
      assert(state.playing, 'Playback unexpectedly stopped');
      if (previous !== undefined) assert.equal(state.frames, previous + 1, 'WebGL frame skipped');
      previous = state.frames;
      if (i < 15 * fps) {
        assert(Math.abs(state.tour.seconds - i / fps) < 0.001);
      } else {
        assert.equal(state.tour, null);
        assert(Math.abs(state.angle - ((((i - 15 * fps) * 90) / fps) % 720)) < 0.11);
      }
      yield await page.screenshot({ type: 'jpeg', quality: 95, animations: 'disabled' });
      if (i % fps === 0) console.log(i / fps, 's', state.tour?.index ?? state.angle);
    }
  }

  const encoder = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-vcodec',
      'mjpeg',
      '-i',
      '-',
      // Convert the JPEG's full range before signalling standard HD video levels.
      '-vf',
      'scale=in_range=pc:out_range=tv:out_color_matrix=bt709',
      '-colorspace',
      'bt709',
      '-color_range',
      'tv',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '17',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      output,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  );
  const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)]);
  assert.equal(code, 0, 'FFmpeg encode failed');
  console.log(output, count, 'frames');
} finally {
  await browser.close();
}
