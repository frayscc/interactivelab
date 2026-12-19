// Launch the classroom preview first. No development server, injected shaders,
// synthetic meshes or re-posing. The actual solver stops at reproducible states.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";

const root = "docs/rendering-evidence/classroom/";
const json = async (id) =>
  JSON.parse(await fs.readFile(root + id + ".json", "utf8"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ref = await json("../delivery/compact");
const cameras = Object.fromEntries(
  Object.entries(ref.images).map(([k, i]) => [k, i.camera]),
);
cameras.rebound = cameras.hammer;
const scene = await json("../scene");
const viewport = { width: 1920, height: 1080 };
const ids = process.argv.length > 2 ? process.argv.slice(2) : [..."ABCDE"];
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal"],
});
try {
  for (const id of ids) {
    assert.match(id, /^[A-E]$/);
    const url =
      "http://localhost:5180/scripts/rendering-spike/?wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=" +
      id;
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const log = {
      id,
      url,
      browser: browser.version(),
      errors: [],
      warnings: [],
      rest: {},
      motion: {},
    };
    page.on("pageerror", (e) => log.errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") log.errors.push(m.text().slice(0, 600));
      if (m.type() === "warning") log.warnings.push(m.text().slice(0, 600));
    });
    await page.goto(url);
    await page.waitForFunction(
      () =>
        window.spike &&
        (window.deliveryAudit?.hdMs || window.deliveryAudit?.error),
      undefined,
      { timeout: 45000 },
    );
    const data = await page.evaluate((cams) => {
      const s = window.spike;
      if (typeof window.classroomAudit?.setPhase !== "function")
        throw Error("Missing classroom phase control");
      Object.assign(s.views, cams);
      s.resetClosed();
      const { nodes, dims, exposure, fov, environmentIntensity, lights } =
        s.snapshot();
      const gl = s.renderer.getContext(),
        ext = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        nodes: nodes.map(({ name, matrix, indices }) => ({
          name,
          matrix,
          indices,
        })),
        dims,
        exposure,
        fov,
        environmentIntensity,
        lights,
        delivery: window.deliveryAudit,
        dpr: devicePixelRatio,
        gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      };
    }, cameras);
    assert.deepEqual(data.delivery.error, "");
    assert.equal(data.delivery.tier, "compact");
    assert.equal(data.delivery.direct, false);
    assert.equal(data.delivery.swaps, 1);
    assert.deepEqual(data.dims, [viewport.width, viewport.height]);
    assert.equal(data.dpr, 1);
    assert.equal(data.fov, 34);
    assert.equal(data.nodes.length, 45);
    for (const { name, matrix, indices } of data.nodes) {
      const original = scene.nodes.find((n) => n.name === name);
      assert.deepEqual(matrix, original.matrix, name);
      assert.equal(indices, original.indices, name);
    }
    log.triangles = data.nodes.reduce((n, o) => n + o.indices / 3, 0);
    log.restMatrices = sha(JSON.stringify(data.nodes));
    delete data.nodes;
    Object.assign(log, data);
    for (const phase of ["motion", "rest"]) {
      await page.evaluate(async (phase) => {
        window.spike.resetClosed();
        await window.classroomAudit.setPhase(phase);
      }, phase);
      for (const [view, camera] of Object.entries(cameras)) {
        const item = await page.evaluate(async (view) => {
          const s = window.spike,
            frame = () => new Promise(requestAnimationFrame);
          const baselineStrikes = s.exp.getDebugApi().getPhysics().strikeCount;
          if (view === "strike") s.strike();
          if (view === "open") await s.opened();
          if (view === "rebound") {
            s.resetClosed();
            s.exp.setPlaying(true);
            const opts = {
              morphValue: 0,
              showCurrent: false,
              showMagnet: false,
            };
            const physics = s.exp.getDebugApi().getPhysics;
            // Advance through a real first strike to half travel on the return.
            for (let tick = 0; tick < 500; tick++) {
              s.exp.updatePhysics(1 / 1600);
              s.exp.syncVisuals(1 / 1600, opts);
              const f = physics();
              if (
                f.strikeCount === baselineStrikes + 1 &&
                f.omega < 0 &&
                f.theta < 0.5 * f.thetaStrike
              )
                break;
            }
          }
          // Freeze the pose, not the renderer. draw() uses the unmodified solver
          // at dt=0, original materials and actual camera/shadow machinery.
          for (let i = 0; i < 2; i++) {
            s.draw(view);
            await frame();
          }
          const state = s.snapshot(),
            cam = s.host.camera;
          const matrices = Object.fromEntries(
            state.nodes
              .filter((n) => window.hybridAudit.dynamicNames.includes(n.name))
              .map((n) => [n.name, n.matrix]),
          );
          const c = s.renderer.domElement;
          const {
            playing,
            strikeCount,
            switchAngle,
            theta,
            omega,
            bellVib,
            mechanicalState,
          } = state.physics;
          const shadows = [];
          s.scene.traverse((o) => {
            if (o.isLight && o.castShadow)
              shadows.push([o.shadow.map?.width, o.shadow.map?.height]);
          });
          return {
            matrices,
            buffer: [c.width, c.height],
            cameraMatrix: cam.matrixWorld.toArray(),
            projection: cam.projectionMatrix.toArray(),
            phase: window.classroomAudit.phase,
            group: window.classroomAudit.group,
            settings: window.classroomAudit.state,
            shadows,
            physics: {
              playing,
              strikes: strikeCount - baselineStrikes,
              switchAngle,
              theta,
              omega,
              bellVib,
              mechanicalState,
            },
          };
        }, view);
        assert.deepEqual(item.buffer, data.dims);
        assert.equal(item.phase, phase);
        assert.equal(item.group, id);
        assert.equal(Object.keys(item.matrices).length, 11);
        if (view === "strike" || view === "open")
          assert.deepEqual(
            item.matrices,
            (await json("../hybrid/pose-" + view)).matrices,
          );
        if (view === "rebound") {
          assert.ok(
            item.physics.playing &&
              item.physics.strikes === 1 &&
              item.physics.theta > 0 &&
              item.physics.omega < 0,
          );
          assert.equal(item.physics.mechanicalState, "rebounding");
        }
        const pose = sha(JSON.stringify(item.matrices));
        delete item.matrices;
        const name = id + "-" + phase + "-" + view;
        const png = await page.screenshot({ path: root + name + ".png" });
        const { data: rgb, info } = await sharp(png)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        assert.equal(info.width, viewport.width);
        assert.equal(info.height, viewport.height);
        assert.ok(png.length > 100000);
        log[phase][view] = {
          camera,
          pose,
          ...item,
          sha256: sha(png),
          rgb: sha(rgb),
        };
      }
      console.log(
        id,
        phase,
        Object.keys(log[phase]).length,
        "views",
        log[phase].hero.phase,
        log[phase].hero.shadows,
      );
    }
    await page.close();
    assert.deepEqual(log.errors, []);
    await fs.writeFile(
      root + id + ".json",
      JSON.stringify(log, null, 2) + "\n",
    );
  }
} finally {
  await Promise.race([
    browser.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}
// On macOS the Chrome updater can inherit the test runner's stderr pipe
// after all pages and the browser have closed. No work remains at this point.
process.exit(0);
