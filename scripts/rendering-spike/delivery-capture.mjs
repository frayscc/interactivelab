// Production-bundled browser screenshots. Direct loads are the independent
// reference for a completed progressive upgrade, including two moving poses.
import { chromium } from "playwright";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
const dir = "docs/rendering-evidence/delivery/";
const json = async (name) =>
  JSON.parse(await fs.readFile(dir + name + ".json", "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const poses = {
  ...(await json("../optics/Dplus")).images,
  reverse: (await json("../optics/Dplus-reverse")).images.reverse,
};
const cams = Object.fromEntries(
  Object.entries(poses).map(([key, v]) => [key, v.camera]),
);
const views = Object.keys(cams)
  .filter((k) => !["open", "strike"].includes(k))
  .concat("strike", "open");
const snap = await json("../scene");
const base =
  "http://localhost:5178/scripts/rendering-spike/?wear=D&hybrid=D&optics=1&oldSun";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal"],
});
const reports = {};
try {
  for (const id of process.argv.length > 2
    ? process.argv.slice(2)
    : [
        "old",
        "preview",
        "compact",
        "compact-direct",
        "quality",
        "quality-direct",
      ]) {
    const direct = id.endsWith("-direct"),
      tier = id.split("-")[0];
    const url =
      base +
      (id === "old"
        ? ""
        : "&delivery=" + (id === "preview" ? "compact" : tier)) +
      (direct ? "&direct" : "");
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const log = (reports[id] = {
      url,
      browser: browser.version(),
      errors: [],
      images: {},
    });
    p.on("pageerror", (e) => log.errors.push(String(e)));
    p.on("console", (m) => {
      if (["warning", "error"].includes(m.type()))
        log.errors.push(m.text().slice(0, 500));
    });
    // Hold only the texture payload. This is the real first pass, not a second renderer.
    if (id === "preview") await p.route("**/*.patch", () => {});
    await p.goto(url);
    await p.waitForFunction(
      (wait) =>
        window.spike &&
        (!wait || window.deliveryAudit.hdMs || window.deliveryAudit.error),
      id !== "old" && id !== "preview",
    );
    const data = await p.evaluate((cams) => {
      const s = window.spike;
      Object.assign(s.views, cams);
      s.resetClosed();
      const { nodes, dims, exposure, fov, environmentIntensity, lights } =
        s.snapshot();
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
        audit: window.deliveryAudit,
      };
    }, cams);
    assert.ok(!data.audit?.error, data.audit?.error);
    assert.deepEqual(data.dims, [1440, 900]);
    assert.equal(data.fov, 34);
    assert.equal(data.nodes.length, 45);
    for (const { name, matrix, indices } of data.nodes) {
      const ref = snap.nodes.find((o) => o.name === name);
      assert.deepEqual(matrix, ref.matrix);
      assert.equal(indices, ref.indices);
    }
    log.triangles = data.nodes.reduce((n, x) => n + x.indices / 3, 0);
    log.restMatrices = sha(JSON.stringify(data.nodes));
    delete data.nodes;
    Object.assign(log, data);
    for (const view of views) {
      const matrices = await p.evaluate(async (view) => {
        const s = window.spike;
        if (view === "open") {
          await s.opened();
          s.draw("lever");
        } else if (view === "strike") s.strike();
        else
          for (let i = 0; i < 2; i++) {
            s.draw(view);
            await new Promise(requestAnimationFrame);
          }
        await new Promise(requestAnimationFrame);
        return Object.fromEntries(
          s
            .snapshot()
            .nodes.filter((n) =>
              window.hybridAudit.dynamicNames.includes(n.name),
            )
            .map((n) => [n.name, n.matrix]),
        );
      }, view);
      if (["open", "strike"].includes(view))
        assert.deepEqual(
          matrices,
          (await json("../hybrid/pose-" + view)).matrices,
        );
      assert.equal(Object.keys(matrices).length, 11);
      const file = dir + id + "-" + view;
      const bytes = await p.screenshot({ path: file + ".png" });
      assert.ok(bytes.length > 100000);
      const raw = await sharp(bytes).removeAlpha().raw().toBuffer();
      const item = (log.images[view] = {
        camera: cams[view],
        pose: sha(JSON.stringify(matrices)),
        sha256: sha(bytes),
        rgb: sha(raw),
      });
      if (direct) {
        const other = await sharp(dir + tier + "-" + view + ".png")
          .removeAlpha()
          .raw()
          .toBuffer();
        let sum = 0,
          count = 0,
          peak = 0;
        for (let i = 0; i < raw.length; i++) {
          const d = Math.abs(raw[i] - other[i]);
          sum += d;
          if (d) count++;
          peak = Math.max(peak, d);
        }
        item.delta = { peak, channels: count, mae: sum / raw.length };
      } else
        await sharp(bytes)
          .webp({ quality: 97, effort: 4 })
          .toFile(file + ".webp");
    }
    assert.deepEqual(log.errors, []);
    await fs.writeFile(dir + id + ".json", JSON.stringify(log, null, 2) + "\n");
    console.log(
      id,
      log.audit?.swaps,
      direct
        ? Object.values(log.images).map((x) => x.delta.peak)
        : Object.keys(log.images).length,
    );
    await p.close();
  }
} finally {
  await browser.close();
}
for (const [id, log] of Object.entries(reports)) {
  if (id.endsWith("-direct"))
    for (const [view, image] of Object.entries(log.images))
      assert.equal(image.delta.peak, 0, id + " " + view);
}
