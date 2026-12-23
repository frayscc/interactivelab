// Compare identical poses using disjoint timer queries where available.
// Only diagnostic, not part of the classroom or the automatic CSV.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const {
  LAB_URL = 'http://127.0.0.1:5173/',
  LAB_OUTPUT = '/tmp/il-cd-gpu',
  LAB_EXP,
  LAB_RES = 'native',
} = process.env;
await mkdir(LAB_OUTPUT, { recursive: true });
const br = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const p = await br.newPage({ viewport: { width: 2505, height: 1343 }, deviceScaleFactor: 1.5 });
  let errors = [];
  p.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('GL_INVALID')) errors.push(m.text());
  });
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.addInitScript(() => {
    const native = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      native((t) => {
        if (!window.queryFrame || fn.name === 'readResults') return fn(t);
        const { gl, ext, queue, mode } = window.queryFrame;
        const q = gl.createQuery();
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        fn(t);
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        queue.push({ q, mode });
      });
  });
  for (const id of LAB_EXP ? [LAB_EXP] : ['current-voltage', 'coil-in-magnetic-field', 'electric-bell']) {
    for (const variant of ['adaptive', 'efficient']) {
      const url = new URL('?lab=studio&bench=1&res=' + LAB_RES + '&perf=' + variant + '&exp=' + id, LAB_URL);
      await p.goto(url.href);
      await p.waitForSelector('#performance');
      await p.waitForTimeout(1000);
      const ready = await p.evaluate(async () => {
        const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
        const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        if (!ext) return false;
        const info = { gl, ext, queue: [], mode: '' };
        gl.getParameter(ext.GPU_DISJOINT_EXT);
        window.measure = async (mode) => {
          info.mode = mode;
          window.queryFrame = info;
          await new Promise((r) => setTimeout(r, 1800));
          window.queryFrame = null;
          await new Promise((r) => setTimeout(r, 120));
          const data = [];
          for (const { q } of info.queue) {
            if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))
              data.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
          }
          info.queue = [];
          const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
          data.sort((a, b) => a - b);
          const { cache, drawCalls } = window.__INTERACTIVE_LAB.getDiagnostics();
          return {
            disjoint,
            cache,
            drawCalls,
            error: gl.getError(),
            width: gl.drawingBufferWidth,
            height: gl.drawingBufferHeight,
            n: data.length,
            median: data[data.length >> 1],
            p95: data[Math.floor(data.length * 0.95)],
            data,
          };
        };
        const toggle = document.querySelector('#btn-switch');
        if (toggle.classList.contains('off')) toggle.click();
        return true;
      });
      if (!ready) throw Error('Timer unavailable');
      if (id === 'current-voltage')
        await p.evaluate(() => {
          let i = 0;
          window.slide = setInterval(
            () => window.__INTERACTIVE_LAB.physics.setRheostat(25 + 18 * Math.sin(i++ * 0.04), true),
            16,
          );
        });
      await p.waitForTimeout(850);
      const run = await p.evaluate(() => window.measure('run'));
      await p.evaluate(() => {
        clearInterval(window.slide);
        document.querySelector('#btn-switch').click();
      });
      await p.waitForTimeout(600);
      await p.mouse.move(180, 790);
      await p.mouse.down();
      await p.evaluate(() => {
        let i = 0;
        const el = document.elementFromPoint(180, 790);
        window.orbit = setInterval(
          () =>
            el.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
                buttons: 1,
                clientX: 180 + 120 * Math.sin(i++ * 0.047),
                clientY: 790,
              }),
            ),
          16,
        );
      });
      await p.waitForTimeout(600);
      const orbit = await p.evaluate(() => window.measure('orbit'));
      await p.evaluate(() => clearInterval(window.orbit));
      await p.mouse.up();
      await writeFile(LAB_OUTPUT + '/' + id + '-' + variant + '.json', JSON.stringify({ run, orbit, errors }));
      for (const [mode, { data, ...stats }] of Object.entries({ run, orbit })) {
        console.log(id, variant, mode, JSON.stringify(stats));
        assert(!stats.disjoint && !stats.error && stats.n > 25);
        assert.equal(stats.cache, mode === 'run' ? 'hit' : 'motion');
        const sizes = { '1080p': [1920, 1080], '1440p': [2560, 1440], native: [3758, 2015] };
        assert.deepEqual([stats.width, stats.height], sizes[LAB_RES]);
      }
      assert.deepEqual(errors.slice(0, 3), []);
    }
  }
} finally {
  await br.close();
}
