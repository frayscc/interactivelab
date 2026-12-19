import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
const out = "docs/rendering-evidence/term";
const load = async (p) => JSON.parse(await fs.readFile(p, "utf8"));
const rig = await load("scripts/rendering-spike/term.json");
const assets = await load(out + "/assets.json");
const snap = await load("docs/rendering-evidence/scene.json");
const poses = { ...snap.views, ...rig.views };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const modes = process.argv.slice(2);
const scale = Number(process.env.SCALE ?? 1);
assert.ok([1, 2].includes(scale));
const width = 1440 * scale,
  height = 900 * scale;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--use-angle=metal",
    "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ],
});
try {
  for (const mode of modes.length
    ? modes
    : ["A", "B", "C", "D", "gpu", "gtao"]) {
    const gpu = ["gpu", "gtao"].includes(mode);
    const variant = gpu || mode === "D" ? "C" : mode;
    const name = mode + (scale === 2 ? "-print" : "");
    const url = gpu
      ? "http://localhost:5177/scripts/rendering-spike/gpu.html?wear=D&scale=" +
        scale +
        (mode === "gtao" ? "&post=gtao" : "")
      : "http://localhost:5176/scripts/rendering-spike/?wear=" + mode;
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const log = { url, browser: browser.version(), logs: [], images: {} };
    page.on("pageerror", (e) => {
      console.error(e);
      log.logs.push(String(e));
    });
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) {
        console.error(m.text().slice(0, 240));
        log.logs.push(m.type() + ": " + m.text());
      }
    });
    await page.route("**/wear-" + variant + ".glb", async (route) => {
      const response = await route.fetch();
      const body = await response.body();
      log.glb = sha(body);
      await route.fulfill({ response, body });
    });
    await page.goto(url);
    await page.waitForFunction(
      gpu ? "window.gpuSpike !== undefined" : "window.spike !== undefined",
    );

    assert.equal(log.glb, assets.variants[variant].sha256);
    const views =
      process.env.VIEWS?.split(",") ??
      (scale === 2 ? ["hero", "brass"] : Object.keys(poses));
    if (gpu) {
      Object.assign(
        log,
        await page.evaluate(() => {
          const { revision, native, backend, registration, dims, rig } =
            window.gpuSpike;
          return { revision, native, backend, registration, dims, rig };
        }),
      );
      assert.ok(log.native);
      assert.deepEqual(rig, log.rig);
    } else {
      Object.assign(
        log,
        await page.evaluate((extra) => {
          const s = window.spike;
          Object.assign(s.views, extra);
          s.resetClosed();
          const { dims, nodes, exposure, lights, environmentIntensity } =
            s.snapshot();
          const gl = s.renderer.getContext();
          const ext = gl.getExtension("WEBGL_debug_renderer_info");
          return {
            dims,
            exposure,
            lights,
            environmentIntensity,
            backend: gl.getParameter(gl.VERSION),
            device: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
            nodes: nodes.map((n) => [n.name, n.matrix, n.indices]),
          };
        }, rig.views),
      );
      let maxTransformDelta = 0;
      assert.equal(log.nodes.length, snap.nodes.length);
      for (const [key, mat, indices] of log.nodes) {
        const orig = snap.nodes.find((n) => n.name === key);
        assert.equal(orig.indices, indices);
        mat.forEach(
          (x, i) =>
            (maxTransformDelta = Math.max(
              maxTransformDelta,
              Math.abs(x - orig.matrix[i]),
            )),
        );
      }
      assert.ok(maxTransformDelta < 1e-6);
      log.registration = {
        visible: log.nodes.length,
        maxTransformDelta,
        triangles: log.nodes.reduce((n, a) => n + a[2] / 3, 0),
      };
      delete log.nodes;
    }
    assert.deepEqual(log.dims, [width, height]);
    if (process.env.MEASURE === "1") {
      // Keep time series independent of image collection, GPU readback and disk I/O.
      log.seconds = 5;
      await page.evaluate(async () => {
        const g = window.gpuSpike;
        if (g) await g.measure(1, "run");
        else await window.spike.measure(1, "running");
      });
      for (const motion of ["running", "orbit"]) {
        log[motion] = await page.evaluate((motion) => {
          const g = window.gpuSpike;
          if (g) return g.measure(5, motion === "running" ? "run" : motion);
          window.spike.resetClosed();
          return window.spike.measure(5, motion);
        }, motion);
        const m = log[motion];
        console.log(mode, motion, m.fps, m.intervals.p95, m.strikeDelta);
        if (motion === "running") assert.ok(m.strikeDelta > 0);
      }
      await fs.writeFile(
        out + "/" + name + "-activity.json",
        JSON.stringify(log, null, 2) + "\n",
      );
      assert.deepEqual(log.logs, []);
      await page.close();
      continue;
    }
    async function capture(view) {
      await page.evaluate(async (view) => {
        const g = window.gpuSpike;
        if (view === "open") g ? g.open() : await window.spike.opened();
        else if (view === "strike") window.spike.strike();
        else
          for (let j = 0; j < 2; j++) {
            if (g) g.pose(view);
            else window.spike.draw(view);
            await new Promise(requestAnimationFrame);
          }
        await new Promise(requestAnimationFrame);
      }, view);
      const path = out + "/" + name + "-" + view;
      const img = await page.screenshot({ path: path + ".png" });
      const meta = await sharp(img).metadata();
      assert.deepEqual([meta.width, meta.height], log.dims);
      log.images[view] = {
        camera: poses[view] ?? poses[view === "strike" ? "hammer" : "overview"],
        sha256: sha(img),
      };
      await sharp(img)
        .webp({ quality: 96, effort: 5 })
        .toFile(path + ".webp");
    }
    for (const view of views) await capture(view);
    if (!process.env.VIEWS && scale === 1 && ["D", "gpu"].includes(mode)) {
      if (!gpu) await capture("strike");
      await capture("open");
    }
    console.log(
      name,
      log.backend,
      log.registration,
      log.logs.length,
      Object.keys(log.images).length,
    );
    await fs.writeFile(
      out + "/" + name + ".json",
      JSON.stringify(log, null, 2) + "\n",
    );
    assert.ok(!log.logs.some((s) => !s.startsWith("warning:")));
    await page.close();
  }
} finally {
  await browser.close();
}
