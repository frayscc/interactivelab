import { chromium } from "playwright";
import assert from "node:assert/strict";
import sharp from "sharp";
const b = await chromium.launch({
  channel: "chrome",
  args: process.platform === "darwin" ? ["--use-angle=metal"] : [],
});
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
p.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
p.on("pageerror", (e) => errors.push(e.message));
const take = async (id) => {
  await p.mouse.move(1, 1);
  await p.waitForTimeout(400);
  await sharp(await p.screenshot())
    .webp({ quality: 91 })
    .toFile("docs/rendering-evidence/classroom/ui-E-" + id + ".webp");
};
try {
  await p.goto(
    "http://localhost:5180/?exp=electric-bell&wear=D&hybrid=D&optics=1&oldSun&delivery=compact&classroom=E",
  );
  await p.waitForFunction(
    () =>
      window.deliveryAudit?.hdMs &&
      window.__INTERACTIVE_LAB.getPhysics().strikeCount > 8,
  );
  await take("playing");
  await p.click("#btn-switch");
  await p.waitForFunction(
    () =>
      window.__INTERACTIVE_LAB.getDiagnostics().isIdle &&
      !window.__INTERACTIVE_LAB.getPhysics().switchClosed,
  );
  await take("open");
  await p.click("#btn-tray");
  await take("controls");
  await p.click("#btn-tray");
  await p.click("#mode-schem");
  await p.waitForTimeout(1900);
  await take("schematic");
  await p.click("#mode-real");
  await p.waitForTimeout(1900);
  const count = await p.evaluate(
    () => window.__INTERACTIVE_LAB.getPhysics().strikeCount,
  );
  await p.click("#btn-switch");
  await p.waitForFunction(
    (n) => window.__INTERACTIVE_LAB.getPhysics().strikeCount > n + 3,
    count,
  );
  assert.deepEqual(
    await p.evaluate(() => ({
      closed: window.__INTERACTIVE_LAB.getPhysics().switchClosed,
      group: window.classroomAudit.group,
      phase: window.classroomAudit.phase,
    })),
    { closed: true, group: "E", phase: "motion" },
  );
  assert.deepEqual(errors, []);
  console.log(
    "Classroom E overview, switch, controls, schematic, reclose passed",
  );
} finally {
  await Promise.race([
    b.close(),
    new Promise((r) => setTimeout(r, 1500).unref()),
  ]);
}
process.exit(0);
