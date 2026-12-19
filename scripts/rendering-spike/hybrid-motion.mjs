// Probe the actual electric-bell solver, stage and WebGL2 framebuffer. No
// temporal filters or synthetic poses. The comparisons below use raw pixels.
// Start the bell spike on :5176, then run "node scripts/rendering-spike/hybrid-motion.mjs A"
// followed by the same command with B, C, and D. Only review copies use lossy compression.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";

const classroom = process.env.CLASSROOM;
if (classroom) assert.match(classroom, /^[A-E]$/);
const delivery = classroom ? "compact" : process.env.DELIVERY;
if (delivery) assert.ok(["preview", "quality", "compact"].includes(delivery));
const plus = !!delivery || process.env.OPTICS === "1";
const mode = process.argv[2] ?? "D";
const oldSun = !!delivery || (plus && process.env.OLD_SUN === "1");
if (plus) assert.equal(mode, "D");
assert.ok(["A", "B", "C", "D"].includes(mode));
const series = "docs/rendering-evidence/" + (plus ? "optics" : "hybrid");
const out =
  process.env.MOTION_DIR ||
  (classroom
    ? "docs/rendering-evidence/classroom/motion-" + classroom
    : delivery
      ? "docs/rendering-evidence/delivery/motion-" + delivery
      : series + (oldSun ? "/oldSun" : ""));
const width = classroom ? 1920 : 1440,
  height = classroom ? 1080 : 900;
const rig = JSON.parse(
  await fs.readFile("scripts/rendering-spike/term.json", "utf8"),
);
const url =
  "http://localhost:" +
  (classroom ? 5180 : delivery ? 5178 : 5176) +
  "/scripts/rendering-spike/?wear=D&hybrid=" +
  mode +
  (plus ? "&optics=1" : "") +
  (oldSun ? "&oldSun" : "") +
  (delivery
    ? "&delivery=" + (delivery === "preview" ? "compact" : delivery)
    : "") +
  (classroom ? "&classroom=" + classroom : "");
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [
    "--use-angle=metal",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ],
});
const log = {
  mode,
  url,
  browser: browser.version(),
  width,
  height,
  errors: [],
  samples: {},
  history: [],
};
const shots = {},
  deltas = {};
const refreshCases = ["switch-close", "slow", "vibrating-only"];
try {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (e) => log.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") log.errors.push(m.text());
  });
  // Do not let Vite hot updates replace the scene between the two reads.
  await page.routeWebSocket("ws://localhost:5176/**", () => {});
  if (delivery === "preview") await page.route("**/*.patch", () => {});
  await page.goto(url);
  await page.waitForFunction(() => !!window.spike, undefined, {
    timeout: 90000,
  });
  if (delivery) {
    if (delivery !== "preview")
      await page.waitForFunction(
        () => window.deliveryAudit?.hdMs || window.deliveryAudit?.error,
      );
    log.delivery = await page.evaluate(() => window.deliveryAudit);
    assert.equal(log.delivery.error, "");
    assert.equal(log.delivery.swaps, delivery === "preview" ? 0 : 1);
  }
  if (classroom)
    await page.evaluate(() => window.classroomAudit.setPhase("motion"));
  log.start = await page.evaluate(
    ({ rig, mode }) => {
      const {
        host,
        renderer,
        model,
        scene,
        exp,
        views: presets,
        resetClosed,
      } = window.spike;
      const api = exp.getDebugApi();
      Object.assign(presets, rig.views);
      resetClosed();
      const live = () => window.hybridAudit;
      if (
        mode === "D" &&
        (live()?.mode !== "D" || typeof live().forceRefresh !== "function")
      )
        throw Error("Missing D cache invalidation hook");
      const gl = renderer.getContext();
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      const visible = new Map(),
        lightMapped = [];
      const dynamic = {};
      const parts = [
        "moving_armature",
        "bell_gong",
        "switch_lever",
        "contact_screw",
      ];
      model.traverseVisible((o) => {
        if (!o.isMesh) return;
        visible.set(o.name, o.matrixWorld.clone());
        if (o.material.lightMap) lightMapped.push(o.name);
        let parent = o;
        while (parent) {
          if (parts.includes(parent.name)) {
            dynamic[o.name] = parent.name;
            break;
          }
          parent = parent.parent;
        }
      });
      const shadowLights = [];
      scene.traverseVisible((o) => {
        if (o.isDirectionalLight && o.castShadow && o.shadow.map)
          shadowLights.push(o);
      });
      const expected =
        mode === "D" && window.classroomAudit?.group !== "B"
          ? ["key", "fill"]
          : ["key"];
      if (shadowLights.length !== expected.length)
        throw Error("Unexpected shadow light count");
      // Match by source position, not order. Each light has its own target
      // size. Do not combine key and fill into a single difference count.
      const shadows = expected.map((name) => {
        const light = shadowLights.find((o) =>
          o.position.toArray().every((v, i) => v === rig[name].position[i]),
        );
        if (!light) throw Error("Missing shadow caster " + name);
        const { width, height } = light.shadow.map;
        const bytes = width * height * 4;
        return {
          name,
          light,
          size: [width, height],
          buffers: [new Uint8Array(bytes), new Uint8Array(bytes)],
        };
      });
      const [key, fill] = shadows;
      const color = [new Uint8Array(w * h * 4), new Uint8Array(w * h * 4)];
      // Read the actual base levels of all six faces. RGBA FLOAT readback
      // preserves each finite RGBA16F value and avoids half-float driver limits.
      const cubes =
        mode === "D"
          ? live()
              .targets()
              .map(([id, target]) => {
                const length = target.width * target.height * 4;
                return {
                  id,
                  target,
                  length,
                  buffers: [
                    new Float32Array(6 * length),
                    new Float32Array(6 * length),
                  ],
                };
              })
          : [];
      function readCubes(frame) {
        if (!cubes.length || host.getMorph() >= 0.35) return;
        if (renderer.getRenderTarget())
          throw Error("Unexpected offscreen framebuffer");
        try {
          for (const { id, target, length, buffers } of cubes) {
            for (let face = 0; face < 6; face++) {
              renderer.setRenderTarget(target, face);
              gl.readPixels(
                0,
                0,
                target.width,
                target.height,
                gl.RGBA,
                gl.FLOAT,
                buffers[frame],
                length * face,
              );
            }
            if (gl.getError() !== gl.NO_ERROR)
              throw Error("Cube read failure: " + id);
          }
        } finally {
          renderer.setRenderTarget(null);
        }
      }
      async function compareCubes() {
        if (!cubes.length || host.getMorph() >= 0.35) return;
        const stats = {};
        for (const {
          id,
          buffers: [a, b],
        } of cubes) {
          let pixels = 0,
            occupied = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (
              a[i] !== b[i] ||
              a[i + 1] !== b[i + 1] ||
              a[i + 2] !== b[i + 2] ||
              a[i + 3] !== b[i + 3]
            )
              pixels++;
            if (a[i + 3] > 0) occupied++;
          }
          if (!occupied) throw Error("Empty cube: " + id);
          stats[id] = { pixels, occupied, sha256: await digest(a) };
        }
        return stats;
      }
      function read(frame) {
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, color[frame]);
        for (const { name, light, size, buffers } of shadows) {
          const target = light.shadow.map;
          if (target.width !== size[0] || target.height !== size[1])
            throw Error("Shadow size changed: " + name);
          renderer.readRenderTargetPixels(
            target,
            0,
            0,
            ...size,
            buffers[frame],
          );
          if (gl.getError() !== gl.NO_ERROR)
            throw Error("WebGL readback failed: " + name);
          if (
            !new Uint32Array(buffers[frame].buffer).some(
              (p) => p !== 0 && p !== 0xffffffff,
            )
          )
            throw Error("Empty shadow map: " + name);
        }
        readCubes(frame);
      }
      function compare([a, b]) {
        const x = new Uint32Array(a.buffer),
          y = new Uint32Array(b.buffer);
        let pixels = 0,
          max = 0;
        for (let i = 0; i < x.length; i++)
          if (x[i] !== y[i]) {
            pixels++;
            for (let j = i * 4; j < i * 4 + 4; j++)
              max = Math.max(max, Math.abs(a[j] - b[j]));
          }
        return { pixels, max };
      }
      const digest = async (bytes) =>
        [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      const counter = () => ({
        updates: live()?.updates ?? null,
        probes: { ...live()?.probeUpdates },
      });
      function render() {
        host.requestRender(1);
        if (!host.renderIfNeeded(false, false)) throw Error("No frame");
      }
      const changed = new Set(),
        previous = new Map();
      for (const [name, m] of visible) previous.set(name, m.clone());
      function moved() {
        const names = [];
        for (const [name, m] of previous) {
          const o = model.getObjectByName(name);
          if (!o.matrixWorld.equals(m)) names.push(name);
          m.copy(o.matrixWorld);
        }
        return names.sort();
      }
      function track() {
        if (host.getMorph() !== 0) return;
        for (const [name, m] of visible) {
          const o = model.getObjectByName(name);
          if (!o.matrixWorld.equals(m)) changed.add(name);
        }
      }
      const update = (dt) => {
        exp.updatePhysics(dt);
        exp.syncVisuals(dt, {
          morphValue: host.getMorph(),
          showCurrent: false,
          showMagnet: false,
        });
      };
      let intermediate = 0;
      const step = (count, dt, draw = true) => {
        for (let i = 0; i < count; i++) {
          update(dt);
          if (draw) {
            render();
            track();
            intermediate++;
          }
        }
      };
      function reset() {
        host.setMorph(0);
        exp.setSpeed(1);
        exp.setPlaying(false);
        exp.reset();
        step(36, 1 / 60, false);
      }
      const commands = {
        reset,
        open: () => exp.toggleSwitch(),
        run: () => exp.setPlaying(true),
        pause: () => exp.setPlaying(false),
        speed: (s) => exp.setSpeed(s),
        fault: (id) => api.setFaultMode(id),
        view: (id) => host.setCameraPoseImmediate(presets[id]),
        morph: (t) => host.setMorph(t),
        ticks: step,
        phase: (draw = true) => {
          exp.triggerSingleStep();
          for (let i = 0; i < 240; i++) {
            update(1 / 60);
            if (!api.getPhysics().isStepping) return;
            if (draw) {
              render();
              track();
              intermediate++;
            }
          }
          throw Error("Single step exceeded 4 s");
        },
      };
      window.auditMotion = async ({ view, ops, save, delta }) => {
        const prior = counter();
        for (const [name, ...args] of ops) commands[name](...args);
        host.setCameraPoseImmediate(presets[view]);
        update(0);
        render();
        track();
        const regular = counter();
        const image = save
          ? renderer.domElement.toDataURL().split(",")[1]
          : null;
        read(0);
        const state = api.getPhysics();
        const pose = [host.getMorph(), ...host.camera.matrixWorld.elements];
        model.traverseVisible((o) => {
          if (o.isMesh) pose.push(...o.matrixWorld.elements);
        });
        renderer.shadowMap.needsUpdate = true;
        for (const { light } of shadows) light.shadow.needsUpdate = true;
        live()?.forceRefresh?.();
        host.setCameraPoseImmediate(presets[view]);
        render();
        read(1);
        const refreshed = delta
          ? renderer.domElement.toDataURL().split(",")[1]
          : null;
        const forced = counter();
        const {
          switchAngle,
          theta,
          stage,
          screwOffsetMm,
          faultMode,
          playing,
          simSpeed,
          bellVib,
          bellVibPhase,
          strikeCount,
        } = state;
        const sample = {
          view,
          morph: host.getMorph(),
          switchAngle,
          theta,
          stage,
          screwOffsetMm,
          faultMode,
          playing,
          simSpeed,
          bellVib,
          bellVibPhase,
          strikeCount,
          moved: moved(),
          intermediate,
          prior,
          regular,
          forced,
          color: compare(color),
          depth: compare(key.buffers),
          fillDepth: fill && compare(fill.buffers),
          pose: await digest(new Float64Array(pose)),
          first: await digest(color[0]),
          shadow: await digest(key.buffers[0]),
          fillShadow: fill && (await digest(fill.buffers[0])),
          cubes: await compareCubes(),
        };
        return { sample, image, refreshed };
      };
      window.motionObserved = () => [...changed].sort();
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        device: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        w,
        h,
        depth: key.size,
        fillDepth: fill?.size,
        cubeFaces: cubes.length
          ? Object.fromEntries(
              cubes.map(({ id, target }) => [
                id,
                [target.width, target.height, 6],
              ]),
            )
          : undefined,
        visible: visible.size,
        lightMapped: lightMapped.sort(),
        dynamic,
        audit: JSON.parse(JSON.stringify(live() ?? {})),
      };
    },
    { rig, mode },
  );
  assert.deepEqual(
    [log.start.w, log.start.h, log.start.visible],
    [width, height, 45],
  );
  assert.equal(Object.keys(log.start.dynamic).length, 11);
  async function check(id, view, ops = [], save = false, match = null) {
    const delta = refreshCases.includes(id);
    const {
      sample: s,
      image,
      refreshed,
    } = await page.evaluate((cfg) => window.auditMotion(cfg), {
      view,
      ops,
      save: save || delta,
      delta,
    });
    log.samples[id] = s;
    if (image) {
      shots[id] = Buffer.from(image, "base64");
      await fs.writeFile(
        out + "/motion-" + mode + "-" + id + ".png",
        shots[id],
      );
    }
    if (refreshed) {
      deltas[id] = await difference(
        shots[id],
        Buffer.from(refreshed, "base64"),
      );
      await fs.writeFile(
        out + "/motion-" + mode + "-" + id + "-delta.png",
        deltas[id],
      );
    }
    if (match) {
      const ref = log.samples[match];
      log.history.push({
        a: match,
        b: id,
        pose: s.pose === ref.pose,
        rgba: s.first === ref.first,
        shadow: s.shadow === ref.shadow,
        fillShadow: s.fillShadow && s.fillShadow === ref.fillShadow,
        cubes:
          s.cubes &&
          Object.keys(s.cubes).every(
            (zone) => s.cubes[zone].sha256 === ref.cubes?.[zone]?.sha256,
          ),
      });
    }
    if (s.color.pixels || s.depth.pixels || s.fillDepth?.pixels)
      console.log("refresh changed", id, s.color, s.depth, s.fillDepth);
    return s;
  }
  const reset = ["reset"],
    toggle = ["open"],
    run = ["run"],
    pause = ["pause"];
  const ticks = (n, draw = true) => ["ticks", n, 1 / 60, draw];
  const fault = (id) => ["fault", id];
  const morph = (t) => ["morph", t];
  for (const view of ["hero", "contact", "hammer", "lever"])
    await check(view + "-rest", view, [], true);
  await check("switch-lift", "lever", [toggle, ticks(3)], true);
  await check("switch-open", "lever", [ticks(33)], true);
  await check("switch-close", "lever", [toggle, ticks(36)], true, "lever-rest");
  for (const id of [
    "cell_reversed",
    "weak_battery",
    "wire_broken",
    "contact_oxidized",
    "screw_too_loose",
    "screw_too_tight",
  ]) {
    const screw = id.startsWith("screw");
    const s = await check(
      id,
      "contact",
      [reset, fault(id), run, ticks(16), pause],
      screw,
    );
    assert.equal(s.faultMode, id);
    if (screw)
      assert.equal(s.screwOffsetMm, id === "screw_too_loose" ? 1.4 : -3.2);
  }
  for (const id of ["screw_too_loose", "screw_too_tight"]) {
    await check(
      id + "-jump",
      "contact",
      [reset, fault(id), run, ticks(16, false), pause],
      false,
      id,
    );
  }
  await check("screw-reset", "contact", [reset], true, "contact-rest");
  // Both passes solve the same time steps. Replay renders only each checkpoint,
  // while the first pass renders every intermediate frame into the caches.
  for (const full of [true, false]) {
    for (const stage of [1, 2, 3, 4, 0]) {
      const ops = stage === 1 ? [reset] : [];
      ops.push(["phase", full]);
      const id = "step-" + stage;
      const s = await check(
        full ? id : "sparse-" + stage,
        stage === 1 ? "contact" : "hammer",
        ops,
        full && stage === 2,
        full ? null : id,
      );
      assert.equal(s.stage, stage);
      assert.equal(s.playing, false);
      if (stage === 2) assert.equal(s.theta, 0.044);
    }
  }
  await check("step-reset", "hammer", [reset], true, "hammer-rest");
  const before = await check("start", "brass", [reset, run]);
  const after = await check("continuous", "brass", [ticks(60), pause], true);
  assert.ok(after.strikeCount > before.strikeCount);
  await check("hold", "brass", [ticks(20)], false, "continuous");
  await check("slow", "hammer", [["speed", 0.05], run, ticks(29), pause]);
  // The over-tight contact holds the armature at full travel, isolating gong vibration.
  await check("latched", "hammer", [
    reset,
    fault("screw_too_tight"),
    run,
    ticks(4),
  ]);
  const gong = await check("vibrating-only", "hammer", [ticks(1), pause]);
  assert.deepEqual(gong.moved, ["bell_dome"]);
  await check("cutaway", "hero", [morph(0.52), run, ticks(4), pause], true);
  await check(
    "cutaway-return",
    "hero",
    [morph(1), ticks(1), morph(0.52)],
    false,
    "cutaway",
  );
  await check("schematic", "hero", [morph(1), run, ticks(4), pause], true);
  await check(
    "schematic-return",
    "hero",
    [morph(0), ticks(1), morph(1)],
    false,
    "schematic",
  );
  await check("back-real", "hero", [morph(0), run, ticks(4), pause]);
  await check("reset", "hero", [reset], true, "hero-rest");
  await check(
    "orbit-return",
    "hero",
    [["view", "battery"], ticks(1), ["view", "magnet"], ticks(1)],
    false,
    "hero-rest",
  );
  // Fully open from a clean command history and compare with the animated lift.
  await check(
    "open-jump",
    "lever",
    [toggle, ticks(36, false)],
    false,
    "switch-open",
  );
  await check(
    "close-jump",
    "lever",
    [toggle, ticks(36, false)],
    false,
    "lever-rest",
  );
  const mixed = [
    run,
    ticks(3),
    fault("screw_too_tight"),
    toggle,
    ticks(1),
    pause,
  ];
  await check("combined", "hero", [reset, ...mixed]);
  await check(
    "combined-return",
    "hero",
    [reset, morph(1), ...mixed, morph(0)],
    false,
    "combined",
  );
  // Mid-lift, the switch continues to move even when the electrical simulation
  // is paused. Replay the same number of ticks, entering each display mode late.
  await check("cutaway-lift", "lever", [reset, morph(0.52), toggle, ticks(3)]);
  await check(
    "cutaway-late",
    "lever",
    [reset, toggle, ticks(3), morph(0.52)],
    false,
    "cutaway-lift",
  );
  await check("schematic-lift", "lever", [morph(1), ticks(3)]);
  await check(
    "schematic-late",
    "lever",
    [reset, toggle, ticks(6), morph(1)],
    false,
    "schematic-lift",
  );
  if (classroom) log.profile = await page.evaluate(() => window.classroomAudit);
  log.observed = await page.evaluate(() => window.motionObserved());
  log.end = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.hybridAudit ?? {})),
  );
} finally {
  if (classroom) {
    // Chrome helpers may retain the Playwright pipe after Chrome exits.
    // Give the driver time to shut down without losing the completed reads.
    await Promise.race([
      browser.close(),
      new Promise((resolve) => setTimeout(resolve, 5000).unref()),
    ]);
  } else await browser.close();
}
const summarize = (field) =>
  Object.values(log.samples).reduce((sum, s) => sum + s[field].pixels, 0);
const affected = (field) =>
  Object.keys(log.samples).filter((id) => log.samples[id][field].pixels !== 0);
log.summary = {
  checks: Object.keys(log.samples).length,
  forcedColorPixels: summarize("color"),
  colorChanges: affected("color"),
  forcedShadowTexels: summarize("depth"),
  shadowChanges: affected("depth"),
  forcedFillTexels: log.start.fillDepth && summarize("fillDepth"),
  fillChanges: log.start.fillDepth && affected("fillDepth"),
  forcedCubeTexels:
    log.start.cubeFaces &&
    Object.values(log.samples).reduce(
      (sum, s) =>
        sum + Object.values(s.cubes ?? {}).reduce((n, c) => n + c.pixels, 0),
      0,
    ),
  historyChecks: log.history.length,
  historyFailures: log.history.filter(
    (r) =>
      !r.pose ||
      !r.rgba ||
      !r.shadow ||
      r.fillShadow === false ||
      r.cubes === false,
  ),
  changed: log.observed,
};
console.log(log.summary, log.errors);
await fs.writeFile(
  out + "/motion-" + mode + ".json",
  JSON.stringify(log, null, 2) + "\n",
);
assert.deepEqual(log.observed, Object.keys(log.start.dynamic).sort());
assert.deepEqual(log.errors, []);
async function difference(one, two) {
  const [a, b] = await Promise.all(
    [one, two].map((p) => sharp(p).removeAlpha().raw().toBuffer()),
  );
  const diff = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++)
    diff[i] = Math.min(255, 16 * Math.abs(a[i] - b[i]));
  return sharp(diff, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}
const tileW = 480,
  tileH = 300,
  gap = 4,
  header = 44;
function label(line, size = 17, alignRight = false) {
  const align = alignRight ? 'x="464" text-anchor="end"' : 'x="16"';
  const svg = `<svg width="480" height="44"><text ${align} y="29" fill="#f1f6f9" font-family="Hiragino Sans GB,sans-serif" font-size="${size}">${line}</text></svg>`;
  return Buffer.from(svg);
}
async function sheet(filename, headers, rows) {
  const tiles = headers.map((title, col) => ({
    left: col * (tileW + gap),
    top: 0,
    input: label(title),
  }));
  for (const [row, cells] of rows.entries())
    for (const [col, image] of cells.entries()) {
      tiles.push({
        left: col * (tileW + gap),
        top: header + row * (tileH + gap),
        input: await sharp(image).resize(tileW, tileH).png().toBuffer(),
      });
    }
  await sharp({
    create: {
      width: tileW * 4 + gap * 3,
      height: header + tileH * rows.length + gap * (rows.length - 1),
      channels: 3,
      background: "#243137",
    },
  })
    .composite(tiles)
    .webp({ quality: 96 })
    .toFile(out + "/" + filename + ".webp");
}
// Max-pool each 3-by-3 block so an isolated changed pixel remains visible in
// the thumbnail. Counts are computed on full-resolution, uncompressed RGBA.
async function mask(png, title, pixels) {
  const src = await sharp(png).removeAlpha().raw().toBuffer();
  const raster = Buffer.alloc(tileW * tileH * 3);
  let count = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (src[i] || src[i + 1] || src[i + 2]) {
        count++;
        const j = (Math.floor(y / 3) * tileW + Math.floor(x / 3)) * 3;
        raster[j] = 255;
        raster[j + 1] = 172;
        raster[j + 2] = 35;
      }
    }
  assert.equal(count, pixels);
  return sharp(raster, { raw: { width: tileW, height: tileH, channels: 3 } })
    .composite([
      {
        left: 0,
        top: 0,
        input: label(
          title + "   " + pixels.toLocaleString("en-US") + " 像素",
          15,
          true,
        ),
      },
    ])
    .png()
    .toBuffer();
}
if (mode === "D") {
  const history = [];
  for (const [a, m, b] of [
    ["lever-rest", "switch-open", "switch-close"],
    ["contact-rest", "screw_too_loose", "screw-reset"],
    ["hammer-rest", "step-2", "step-reset"],
    ["hero-rest", "schematic", "reset"],
  ]) {
    history.push([
      shots[a],
      shots[m],
      shots[b],
      await difference(shots[a], shots[b]),
    ]);
  }
  await sheet(
    "motion-D",
    [
      classroom
        ? classroom + "  ·  初始画面"
        : delivery
          ? delivery + "  ·  初始画面"
          : oldSun
            ? "D+ 16 点  ·  初始画面"
            : plus
              ? "D+  ·  初始画面"
              : "D 组  ·  初始画面",
      "运动或切换显示后",
      "回到相同姿态",
      "初始与回位的绝对差值 ×16",
    ],
    history,
  );
  if (
    await fs.access(out + "/motion-A-switch-close.png").then(
      () => true,
      () => false,
    )
  ) {
    const baseline = JSON.parse(
      await fs.readFile(out + "/motion-A.json", "utf8"),
    );

    const rows = [];
    for (const [i, id] of refreshCases.entries()) {
      const title = ["开关合闸", "0.05× 慢放", "仅铃罩振动"][i];
      const a = out + "/motion-A-" + id;
      rows.push([
        a + ".png",
        await mask(a + "-delta.png", title, baseline.samples[id].color.pixels),
        shots[id],
        await mask(deltas[id], title, log.samples[id].color.pixels),
      ]);
    }
    await sheet(
      "motion-refresh",
      [
        "A 组  ·  实时画面",
        "A 组  ·  强制刷新后的差异位置",
        "D 组  ·  实时画面",
        "D 组  ·  强制刷新后的差异位置",
      ],
      rows,
    );
  }
  for (const id of ["switch-open", "screw_too_tight", "step-2", "cutaway"])
    await sharp(shots[id])
      .webp({ quality: 96 })
      .toFile(out + "/motion-D-" + id + ".webp");
}
if (mode !== "A") {
  const base = await fs
    .readFile(
      plus
        ? "docs/rendering-evidence/hybrid/motion-D.json"
        : out + "/motion-A.json",
      "utf8",
    )
    .catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  if (base) {
    const baseline = JSON.parse(base);
    for (const [name, s] of Object.entries(log.samples))
      assert.equal(s.pose, baseline.samples[name].pose, name);
  }
  assert.equal(log.start.audit.mode, mode);
  // A stationary stain in an atlas would be identical on both frames. Verify
  // the observed moving meshes against the actual light maps and bake records.
  assert.deepEqual(log.start.audit.dynamicNames.slice().sort(), log.observed);
  assert.deepEqual(log.samples.combined.moved, log.observed);
  assert.deepEqual(
    log.start.audit.staticNames.slice().sort(),
    log.start.lightMapped,
  );
  assert.equal(log.start.lightMapped.length, 34);
  const manifest = async (name) =>
    JSON.parse(
      await fs.readFile(
        "docs/rendering-evidence/hybrid/" + name + ".json",
        "utf8",
      ),
    );
  const bake = await manifest("bake");
  assert.deepEqual(bake.excludedMotion.sort(), log.observed);
  for (const name of log.observed) {
    assert.ok(
      !log.start.lightMapped.includes(name),
      name + " has a static lightmap",
    );
  }
  assert.equal(log.summary.forcedColorPixels, 0);
  assert.equal(log.summary.forcedShadowTexels, 0);
  assert.deepEqual(log.summary.historyFailures, []);
  for (const field of mode === "D" && classroom !== "B"
    ? ["shadow", "fillShadow"]
    : ["shadow"]) {
    for (const id of [
      "switch-lift",
      "screw_too_loose",
      "step-2",
      "vibrating-only",
    ]) {
      const previous = id === "vibrating-only" ? "latched" : "hero-rest";
      assert.notEqual(
        log.samples[previous][field],
        log.samples[id][field],
        id + " didn't affect " + field,
      );
    }
  }
  if (mode !== "B") {
    const probes = await manifest("probes");
    assert.equal(bake.assetSHA256, probes.assetSHA256);
    assert.deepEqual(
      log.end.probes,
      probes.probes.map((p) => p.id),
    );
    for (const name of log.observed)
      for (const p of probes.probes)
        assert.ok(p.exclude.includes(name), name + " in " + p.id);
  }
}
if (mode === "D") {
  // Every enabled cache must have been explicitly refreshed, even when an
  // earlier frame's image would coincidentally have been identical.
  if (plus) {
    const extra = JSON.parse(
      await fs.readFile(series + "/probes.json", "utf8"),
    );
    assert.deepEqual(
      log.end.optics,
      extra.probes.map((p) => p.id),
    );
    for (const p of extra.probes)
      for (const n of log.observed) assert.ok(p.exclude.includes(n));
  }
  const zones = log.end.probes;
  for (const [id, s] of Object.entries(log.samples)) {
    const enabled = s.morph < 0.35;
    assert.deepEqual(Object.keys(s.cubes ?? {}), enabled ? zones : []);
    for (const zone of zones) {
      assert.equal(
        s.forced.probes[zone] - s.regular.probes[zone],
        Number(enabled),
        id + " " + zone,
      );
    }
  }
  const updated = (id) => {
    const { regular, prior } = log.samples[id];
    return zones
      .filter((name) => regular.probes[name] > prior.probes[name])
      .sort();
  };
  assert.deepEqual(updated("hold"), []);
  assert.deepEqual(updated("vibrating-only"), ["coilL", "coilR", "hammer"]);
  assert.deepEqual(updated("switch-lift"), ["battery", "switch"]);
  assert.deepEqual(updated("screw_too_loose"), ["contact"]);
  assert.deepEqual(updated("step-1"), [
    "coilL",
    "coilR",
    "contact",
    "dome",
    "hammer",
  ]);
  assert.deepEqual(updated("combined"), [...zones].sort());
  if (classroom !== "B") assert.equal(log.summary.forcedFillTexels, 0);
  assert.equal(log.summary.forcedCubeTexels, 0);
  for (const zone of zones) {
    assert.notEqual(
      log.samples["hero-rest"].cubes[zone].sha256,
      log.samples.combined.cubes[zone].sha256,
      "Frozen cube: " + zone,
    );
  }
}

if (classroom) process.exit(0);
