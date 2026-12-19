import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const src =
  "assets/experiments/electric-bell/build/rendering-spike/classroom/bench-1080p.html";
const out = "docs/rendering-evidence/classroom/";
const b = await chromium.launch({
  channel: "chrome",
  args: process.platform === "darwin" ? ["--use-angle=metal"] : [],
});
const smoke = process.argv.includes("--smoke");
const errors = [],
  network = [];
try {
  const p = await b.newPage({
    viewport: { width: 1450, height: 970 },
    offline: true,
  });
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url().slice(0, 150));
  });
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(String(e).slice(0, 320));
  });
  p.on("console", (m) => {
    if (m.type() === "error") {
      errors.push(m.text().slice(0, 340));
      console.log(errors.at(-1));
    }
  });
  await p.goto(pathToFileURL(src).href);
  await p.locator("#start").click();
  await p.waitForFunction(
    () =>
      window.result ||
      document.querySelector("#out").textContent ||
      !document.querySelector("#start").disabled,
    null,
    { timeout: 20000 },
  );
  console.log(
    await p.locator("#out").innerText(),
    await p.locator("#state").innerText(),
  );
  if (!smoke) {
    await p.waitForFunction(
      () => !document.querySelector("#start").disabled,
      null,
      { timeout: 60000 },
    );
    console.log(
      await p.locator("#out").innerText(),
      await p.locator("#state").innerText(),
    );
    assert.ok(await p.locator("#save").isEnabled());
    const pending = p.waitForEvent("download");
    await p.locator("#save").click();
    const content = await readFile(await (await pending).path(), "utf8");
    const report = JSON.parse(content);
    assert.ok(report.open.idle && report.open.newFrames === 0);
    assert.equal(report.group, "E");
    assert.equal(report.mode, "offline");
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    const html = await readFile(src);
    await writeFile(
      out + "portable.json",
      JSON.stringify(
        {
          bytes: html.length,
          sha256: createHash("sha256").update(html).digest("hex"),
          browser: b.version(),
          errors,
          network,
          report,
        },
        null,
        2,
      ) + "\n",
    );
    await p.screenshot({ path: out + "portable.png" });
  }
  assert.deepEqual(errors, []);
} finally {
  await Promise.race([
    b.close(),
    new Promise((r) => setTimeout(r, 5000).unref()),
  ]);
}
process.exit(0);
