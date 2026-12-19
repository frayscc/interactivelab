// The camera hook exists only inside a routed Playwright response. Neither
// the production UI nor the lab's default presets are changed for the review.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const base = process.env.LAB_URL || 'http://localhost:5183';
const folder = 'docs/instruments/';
const tag = process.argv.includes('--before') ? 'before' : 'after';
const movie = process.argv.includes('--movie');
const connections = movie || process.argv.includes('--connections');
const views = connections
  ? {
      'ampere-force': { terminals: [78, 29, 24], reversed: [78, 29, 24] },
      'coil-in-magnetic-field': {
        terminals: [76, 27, 24],
        transparent: [-42, 7, 54],
        flow: [-42, 7, 54],
        bore: [-42, -15, 54],
      },
    }
  : {
      'electric-bell': { battery: [-94, -32.5, 24.8], plate: [76.5, -62.5, 14], knife: [-94, 14, 26] },
      'electromagnetic-relay': {
        battery: [-102, -34, 24.8],
        plate: [-4, -68, 14],
        knife: [-102, 22, 26],
        relay: [-3, 6, 43],
        lamps: [91, 16, 32],
      },
      'ampere-force': {
        battery: [78, 38, 28.3],
        plate: [-54, -67, 14],
        knife: [84, -22, 26],
        rod: [-52, 8, 43],
        slide: [18, -48, 29],
      },
      'coil-in-magnetic-field': {
        battery: [76, 36, 28.3],
        plate: [-62, -68.5, 14],
        knife: [74, -34, 26],
        joint: [-42, -28, 41],
        magnet: [-42, 10, 51],
      },
    };
const vector = connections
  ? {
      terminals: [25, -76, 106],
      reversed: [25, -76, 106],
      transparent: [54, -56, 81],
      flow: [54, -56, 81],
      bore: [29, -14, 50],
    }
  : {
      battery: [21, -54, 84],
      plate: [1, -16, 51],
      knife: [30, -55, 70],
      relay: [47, -87, 69],
      lamps: [31, -88, 98],
      rod: [58, -118, 78],
      slide: [28, -79, 58],
      joint: [12, -52, 48],
      magnet: [32, -103, 72],
    };
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const report = { browser: browser.version(), views, vector, errors: [] };
try {
  await mkdir(folder, { recursive: true });
  for (const [id, presets] of Object.entries(views)) {
    if (movie && id !== 'coil-in-magnetic-field') continue;
    if (process.env.ONLY && !process.env.ONLY.includes(id)) continue;
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    p.on('pageerror', (e) => report.errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 220));
      if (m.type() === 'error') report.errors.push(m.text().slice(0, 400));
    });
    await p.route(/\/assets\/index-[^/]+\.js$/, async (r) => {
      const response = await r.fetch();
      const text = await response.text();
      const body = text.replace(/getDiagnostics:\(\)=>(\w+)\.getDiagnostics\(\)/, 'host:$1,$&');
      await r.fulfill({ response, body });
    });
    await p.goto(base + '/?exp=' + id);
    await p.waitForFunction(() => {
      const a = window.__INTERACTIVE_LAB;
      return a?.host && a.getDiagnostics().studio && (!a.getBellQuality || a.getBellQuality() === 'ready');
    });
    await p.waitForTimeout(1400);
    const light = await p.evaluate(() => {
      const found = [];
      window.__INTERACTIVE_LAB.host.scene.traverse((o) => {
        if (o.userData.studio) found.push(o.userData.studio);
      });
      return found;
    });
    console.log(id, light);
    if (tag === 'after' && id !== 'electric-bell') {
      assert.ok(light[0]?.staticReceivers > 0 && light[0].liveProbes === 3, 'Studio incomplete: ' + id);
    }
    await p.evaluate(() => {
      const click = (k) => document.getElementById(k).click();
      click('btn-reset');
      if (document.querySelector('#btn-play').textContent.includes('暂停')) click('btn-play');
      for (const n of ['current', 'magnet', 'labels']) click('toggle-' + n);
    });
    await p.addStyleTag({
      content: 'body>*:not(#stage-container),#labels-layer{visibility:hidden!important}',
    });
    // Reset flies the camera back to the overview. Wait before the first
    // macro as well, otherwise the next animation tick overrides our pose.
    await p.waitForTimeout(750);
    await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
    for (const [key, xyz] of Object.entries(connections ? presets : { overview: null, ...presets })) {
      if (movie && key !== 'transparent') continue;
      if (key === 'reversed') {
        await p.evaluate(() => window.__INTERACTIVE_LAB.toggleCurrentPolarity());
        await p.waitForFunction(() => window.__INTERACTIVE_LAB.physics.batteryFlipT === 1);
      }
      if (key === 'flow') {
        // Sample the real fixed-step solver at the same time after closure.
        // Pause before the next animation frame so the two versions line up.
        report.flow = await p.evaluate(() => {
          const lab = window.__INTERACTIVE_LAB;
          document.querySelector('#toggle-current').click();
          lab.toggleSwitch();
          lab.physics.step(0.04);
          lab.physics.setPlaying(false);
          return { angle: lab.getThetaDeg(), current: lab.physics.currentNorm };
        });
        assert.ok(report.flow.current > 0.8);
      }
      if (xyz)
        await p.evaluate(
          ({ xyz, v }) => {
            const world = ([x, y, z]) => [x / 1000, z / 1000, -y / 1000];
            window.__INTERACTIVE_LAB.host.setCameraPoseImmediate({
              pos: world(xyz.map((c, i) => c + v[i])),
              target: world(xyz),
            });
          },
          { xyz, v: vector[key] },
        );
      await p.waitForTimeout(440);
      await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
      if (xyz) {
        const target = await p.evaluate(() => window.__INTERACTIVE_LAB.host.controls.target.toArray());
        assert.ok(
          [xyz[0], xyz[2], -xyz[1]].every((x, i) => Math.abs(target[i] * 1000 - x) < 0.001),
          key,
        );
      }
      if (movie) {
        // Record just the live WebGL canvas, with the classroom slow motion
        // factor. No audio, post-drawn indicators or retiming.
        const data = await p.evaluate(async () => {
          const lab = window.__INTERACTIVE_LAB;
          const stream = document.querySelector('#webgl-canvas').captureStream(30);
          const recorder = new MediaRecorder(stream, {
            mimeType: 'video/webm;codecs=vp9',
            videoBitsPerSecond: 6500000,
          });
          const chunks = [];
          recorder.ondataavailable = (e) => chunks.push(e.data);
          const done = new Promise((resolve) => {
            recorder.onstop = resolve;
          });
          document.querySelector('#toggle-current').click();
          lab.physics.setSpeed(0.2);
          recorder.start();
          lab.host.requestRender(6);
          await new Promise((r) => setTimeout(r, 400));
          lab.toggleSwitch();
          await new Promise((r) => setTimeout(r, 6200));
          recorder.stop();
          await done;
          stream.getTracks().forEach((t) => t.stop());
          const file = new FileReader();
          const result = new Promise((resolve, reject) => {
            file.onload = () => resolve(file.result.split(',')[1]);
            file.onerror = () => reject(file.error);
          });
          file.readAsDataURL(new Blob(chunks));
          return result;
        });
        await writeFile(process.env.MOVIE_PATH || 'coil-current.webm', Buffer.from(data, 'base64'));
        continue;
      }
      const out = folder + id + '-' + tag + '-' + key + '.webp';
      await sharp(await p.screenshot())
        .resize(1440)
        .webp({ quality: 94 })
        .toFile(out);
      console.log(out);
    }
    await p.close();
  }
  assert.deepEqual(report.errors, []);
  if (!movie && !process.env.ONLY)
    await writeFile(
      folder + (connections ? 'connections-' : '') + tag + '.json',
      JSON.stringify(report, null, 2) + '\n',
    );
} finally {
  await browser.close();
}
