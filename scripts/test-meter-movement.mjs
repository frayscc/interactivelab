// node scripts/test-meter-movement.mjs [--web]
// Optional WebGL check needs local Chrome and Playwright, just like the classroom smoke tests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const web = process.argv.includes('--web');
const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: !web, host: '127.0.0.1', port: 5287, hmr: false, ws: false },
  appType: 'custom',
});
const near = (a, b, t = 1e-8) => assert(Math.abs(a - b) <= t, a + ' ≠ ' + b);
try {
  const { network, movementAngle, caption } = await server.ssrLoadModule(
    '/src/experiments/meter-movement/physics.ts',
  );
  for (const [kind, ranges] of [
    ['A', [0.6, 3]],
    ['V', [3, 15]],
  ]) {
    for (const range of ranges) {
      for (const fraction of [0, -1 / 3, 0.25, 0.5, 0.8, 1, 1.2]) {
        const r = network(kind, fraction * range, range);
        near(r.fraction, fraction);
        near(r.coil, 0.001 * fraction);
        near(r.coilVoltage, 0.1 * fraction);
        if (kind === 'A') {
          near(r.coil + r.bypass, r.value);
          near(r.shunt * r.bypass, r.coilVoltage + r.extraVoltage);
        } else {
          near(r.coilVoltage + r.extraVoltage, r.value);
        }
        assert.equal(r.overload, fraction > 1);
        assert.equal(r.reversed, fraction < 0);
        assert(caption(r, fraction).length > 10);
      }
    }
    near(network(kind, 0.25, ranges[0]).coil, 5 * network(kind, 0.25, ranges[1]).coil);
    assert.throws(() => network(kind, 1, 0));
  }
  near(movementAngle(0), (46 * Math.PI) / 180);
  near(movementAngle(0.5), 0);
  near(movementAngle(1), (-46 * Math.PI) / 180);
  near(movementAngle(-1), movementAngle(-0.04));
  near(movementAngle(2), movementAngle(1.04));
  assert.match(caption(network('V', 0, 3), 0.3), /回零/);

  // Balance and force arrows do not run a second integration. The host sends
  // the pointer response from its 1/1600 s solver, including overshoot.
  const { MeterMovement } = await server.ssrLoadModule('/src/experiments/meter-movement/index.ts');
  let release;
  let disposals = 0;
  const movement = new MeterMovement(
    {
      loadGltf: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
      disposeGltf: () => {
        disposals++;
      },
      invalidateShadows: () => {},
      requestRender: () => {},
    },
    'V',
  );
  const mount = movement.setVisible(true);
  await movement.setVisible(false);
  const remount = movement.setVisible(true);
  movement.dispose();
  release({});
  await Promise.all([mount, remount]);
  assert.equal(movement.visible, false);
  assert.equal(disposals, 1);

  const bytes = await readFile('public/models/meter-movement.glb');
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const node = (name) => gltf.nodes.find((n) => n.name === name);
  const rotor = node('moving_rotor');
  near(rotor.translation[1], 0.041, 1e-6);
  near(rotor.translation[2], 0.032, 1e-6);
  for (const name of ['lancet', 'turns', 'former', 'balance'])
    assert(rotor.children.includes(gltf.nodes.indexOf(node(name))), name);
  for (const name of [
    'moving_lower_spring',
    'moving_upper_spring',
    'moving_low',
    'moving_high',
    'moving_multiplier',
    'moving_shunt',
  ])
    assert(node(name));
  const manifest = JSON.parse(await readFile('docs/instruments/meter-movement-light.json', 'utf8'));
  for (const name of ['lancet', 'turns', 'top_spring', 'bottom_spring', 'resistor_wire', 'shunt_long'])
    assert(manifest.excluded.includes(name), name);
  console.log(
    'DC meter movement · both ranges, shunt KCL and KVL, series drop, polarity, stops, lifecycle and bake OK',
  );
  if (web) await verifyWeb();
} finally {
  await server.close();
}

async function verifyWeb() {
  const { chromium } = await import('playwright');
  await server.listen();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.route('**/meter-standalone', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!DOCTYPE html><html lang="zh-CN"><head>
        <link rel="icon" href="data:,"><link rel="stylesheet" href="/src/styles.css"></head>
        <body><div id="stage-container"><canvas id="webgl-canvas"></canvas><div id="labels-layer"></div></div>
        <aside class="surface-card" id="diagram-card"><svg viewBox="0 0 360 228" id="schem-svg"></svg></aside>
        </body></html>`,
      }),
    );
    await page.goto(server.resolvedUrls.local[0] + 'meter-standalone');
    await page.evaluate(async () => {
      const { StageHost } = await import('/src/core/StageHost.ts');
      const { LabelProjector } = await import('/src/core/LabelProjector.ts');
      const { createClassroomStudio, loadStudioAssets } = await import('/src/core/ClassroomStudio.ts');
      const { MeterMovement } = await import('/src/experiments/meter-movement/index.ts');
      const labels = new LabelProjector(document.getElementById('labels-layer'), [
        document.getElementById('diagram-card'),
      ]);
      const host = new StageHost(document.querySelector('canvas'), null, (defs) => labels.setItems(defs));
      const ctx = host.createContext('meter-movement');
      const studio = await loadStudioAssets('meter-movement');
      studio[4]?.image.close();
      studio[4] = null;
      ctx.applyStudioProfile((renderer) => createClassroomStudio(renderer, ctx.scene, [], [], studio));
      let m, kind;
      window.paint = async (k, value, range, deflection, close = false) => {
        if (kind !== k) {
          m?.dispose();
          m = new MeterMovement(ctx, k);
          await m.setVisible(true);
          kind = k;
          ctx.setLabels(m.labels);
        }
        const moved = m.sync(value, range, deflection, true);
        m.syncDiagram(document.querySelector('svg'));
        document.querySelector('aside').classList.toggle('hidden', close);
        ctx.setSceneView(close ? { pos: [0.019, 0.182, 0.1], target: [0, 0.054, 0.032] } : m.pose, 1);
        for (let i = 0; i < 6; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          host.renderIfNeeded(false, false);
        }
        labels.update(ctx.camera, !close, false);
        const rotor = ctx.scene.getObjectByName('moving_rotor');
        const spring = ctx.scene.getObjectByName('top_spring').geometry.getAttribute('position');
        const tip = ctx.scene.getObjectByName('lancet');
        const attr = tip.geometry.getAttribute('position');
        const pt = rotor.position.clone();
        let far = 0,
          angle = NaN;
        for (let i = 0; i < attr.count; i++) {
          pt.fromBufferAttribute(attr, i).applyMatrix4(tip.matrixWorld).sub(rotor.position);
          if (pt.lengthSq() > far) {
            far = pt.lengthSq();
            angle = (Math.atan2(-pt.x, -pt.z) * 180) / Math.PI;
          }
        }
        let outer = 0,
          inner = 1;
        const ends = [];
        for (let i = 0; i < spring.count; i++) {
          const x = spring.getX(i),
            z = spring.getZ(i);
          const r = Math.hypot(x, z);
          if (r > outer) {
            outer = r;
            ends[0] = [x, z];
          }
          if (r < inner) {
            inner = r;
            ends[1] = [x, z];
          }
        }
        return {
          moved,
          angle,
          ends,
          atlas: !!ctx.scene.getObjectByName('base_board').material.lightMap,
          shunt: ctx.scene.getObjectByName('moving_shunt').visible,
          series: ctx.scene.getObjectByName('moving_multiplier').visible,
          stable: !m.sync(value, range, deflection, true),
          caption: m.caption,
        };
      };
    });
    const frames = [
      ['rest', 'A', 0, 0.6, 0],
      ['ampere', 'A', 0.3, 0.6, 0.5],
      ['high', 'A', 0.3, 3, 0.1],
      ['voltage', 'V', 3, 3, 1],
      ['reverse', 'V', -3, 15, -0.016],
      ['close', 'V', 2.1, 3, 0.7, true],
    ];
    let anchors;
    for (const [tag, ...args] of frames) {
      const result = await page.evaluate((a) => window.paint(...a), args);
      assert(result.atlas && result.stable);
      near(result.angle, 46 - 92 * args[3], 0.03);
      assert.equal(result.shunt, args[0] === 'A');
      assert.equal(result.series, args[0] === 'V');
      if (tag === 'rest') anchors = result.ends;
      if (tag === 'ampere') {
        const travel = (i) => Math.hypot(...anchors[i].map((c, j) => c - result.ends[i][j]));
        assert(travel(0) < 1e-6 && travel(1) > 0.0018);
      }
      await page.screenshot({ path: join(tmpdir(), 'meter-movement-' + tag + '.png') });
      console.log(tag, result.angle, result.caption);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
