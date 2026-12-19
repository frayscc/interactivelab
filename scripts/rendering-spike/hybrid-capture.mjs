import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
const enhanced = process.env.OPTICS === "1";
const reverse = enhanced && process.env.REVERSE === "1";
// Isolate the cost of direct light integration. Keep all other D+ optics.
const oldSun = process.env.OLD_SUN === "1";
if (oldSun) assert.ok(enhanced && !reverse && process.env.MEASURE === "1");
const out = "docs/rendering-evidence/" + (enhanced ? "optics" : "hybrid");
const load = async (p) => JSON.parse(await fs.readFile(p, "utf8"));
const rig = await load("scripts/rendering-spike/term.json");
const assets = await load(out + "/../term/assets.json");
const snap = await load("docs/rendering-evidence/scene.json");
if (reverse)
  rig.views = { reverse: (await load(out + "/E-reverse.json")).camera };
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
  for (const route of enhanced
    ? reverse
      ? ["D", "Dplus"]
      : ["Dplus"]
    : modes.length
      ? modes
      : ["A", "B", "C", "D"]) {
    const plus = route === "Dplus";
    const mode = plus ? "D" : route;
    assert.ok(["A", "B", "C", "D"].includes(mode));
    const variant = "C";
    const name = (plus ? "Dplus" : mode) + (scale === 2 ? "-print" : "");
    const url =
      "http://localhost:5176/scripts/rendering-spike/?wear=D&hybrid=" +
      mode +
      (plus ? "&optics=1" : "") +
      (oldSun ? "&oldSun" : "");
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
    await page.waitForFunction("window.spike !== undefined");

    assert.equal(log.glb, assets.variants[variant].sha256);
    const views =
      (reverse ? ["reverse"] : process.env.VIEWS?.split(",")) ??
      (scale === 2 ? ["hero", "brass"] : Object.keys(poses));
    {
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
            audit:
              window.hybridAudit &&
              JSON.parse(JSON.stringify(window.hybridAudit)),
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
    assert.deepEqual(log.logs, []);
    assert.deepEqual(log.dims, [width, height]);
    if (process.env.MEASURE === "1") {
      // Keep time series independent of image collection, GPU readback and disk I/O.
      log.seconds = 5;
      await page.evaluate(async () => {
        await window.spike.measure(1, "running");
      });
      for (const motion of ["running", "orbit"]) {
        log[motion] = await page.evaluate((motion) => {
          window.spike.resetClosed();
          return window.spike.measure(5, motion);
        }, motion);
        const m = log[motion];
        console.log(mode, motion, m.fps, m.intervals.p95, m.strikeDelta);
        if (motion === "running") assert.ok(m.strikeDelta > 0);
      }
      await fs.writeFile(
        out + "/" + name + (oldSun ? "-oldSun" : "") + "-activity.json",
        JSON.stringify(log, null, 2) + "\n",
      );
      assert.deepEqual(log.logs, []);
      await page.close();
      continue;
    }
    async function capture(view) {
      await page.evaluate(async (view) => {
        if (view === "open") {
          await window.spike.opened();
          window.spike.draw("lever");
        } else if (view === "strike") window.spike.strike();
        else
          for (let j = 0; j < 2; j++) {
            window.spike.draw(view);
            await new Promise(requestAnimationFrame);
          }
        await new Promise(requestAnimationFrame);
      }, view);
      if (["strike", "open"].includes(view) && mode === "D") {
        const pose = await page.evaluate(() => {
          const { nodes, physics } = window.spike.snapshot();
          return {
            physics,
            matrices: Object.fromEntries(
              nodes
                .filter((n) => window.hybridAudit.dynamicNames.includes(n.name))
                .map((n) => [n.name, n.matrix]),
            ),
          };
        });
        if (plus)
          assert.deepEqual(
            pose.matrices,
            (await load(out + "/../hybrid/pose-" + view + ".json")).matrices,
          );
        else
          await fs.writeFile(
            out + "/pose-" + view + ".json",
            JSON.stringify(pose, null, 2) + "\n",
          );
      }
      const path = out + "/" + name + "-" + view;
      const img = await page.screenshot({ path: path + ".png" });
      const meta = await sharp(img).metadata();
      assert.ok(img.length > 100000, "Missing rendered content in " + view);
      assert.deepEqual([meta.width, meta.height], log.dims);
      log.images[view] = {
        camera: poses[view] ?? poses[view === "strike" ? "hammer" : "lever"],
        sha256: sha(img),
      };
      await sharp(img)
        .webp({ quality: 96, effort: 5 })
        .toFile(path + ".webp");
    }
    for (const view of views) await capture(view);
    if (!reverse && !process.env.VIEWS && scale === 1) {
      await capture("strike");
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
      out + "/" + name + (reverse ? "-reverse" : "") + ".json",
      JSON.stringify(log, null, 2) + "\n",
    );
    assert.ok(!log.logs.some((s) => !s.startsWith("warning:")));
    await page.close();
  }
} finally {
  await browser.close();
}
