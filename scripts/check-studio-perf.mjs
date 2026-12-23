// Pixel regression, NOT a timer. Run separately from benchmark-studio.mjs.
// LAB_URL=http://127.0.0.1:5173 LAB_OUTPUT=/tmp/il-cd node scripts/check-studio-perf.mjs
// Set LAB_HD=1 for the 2505 × 1343 classroom viewport. LAB_EXP selects one pilot.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { chromium } from 'playwright';

const base = process.env.LAB_URL || 'http://127.0.0.1:5173/';
const out = process.env.LAB_OUTPUT || join(tmpdir(), 'il-cd');
const viewport = process.env.LAB_UHD ? {width:3758,height:2015} : process.env.LAB_QHD ? {width:2560,height:1440} : process.env.LAB_HD ? { width: 2505, height: 1343 } : { width: 1920, height: 1080 };
const cases = {
  'current-voltage': ['meters', [-.006, .043, -.041]],
  'coil-in-magnetic-field': ['coil-magnet', [.0692, .03, -.036]],
  'electric-bell': ['contact', [.078, .028, -.006]],
};
const ids = process.env.LAB_EXP ? [process.env.LAB_EXP] : Object.keys(cases);
assert(ids.every(id => Object.hasOwn(cases, id)));
await mkdir(out, {recursive:true});

// Drive the normal simulation callbacks with identical time deltas on both
// sides. Do not touch the WebGL context, material state or integrator.
function installClock() {
  let time = 1000, serial = 0;
  const pending = new Map();
  performance.now = () => time;
  window.requestAnimationFrame = fn => { pending.set(++serial, fn); return serial; };
  window.cancelAnimationFrame = id => pending.delete(id);
  window.tick = frames => {
    for (let i = 0; i < frames; i++) {
      time += 1000 / 30;
      for (const [id, fn] of [...pending]) if (pending.delete(id)) fn(time);
    }
  };
}

async function compare(fileA, fileB, diffFile) {
  const rgb = path => sharp(path).removeAlpha().raw().toBuffer();
  const [a,b] = await Promise.all([rgb(fileA),rgb(fileB)]);
  const diff = Buffer.alloc(a.length);
  const n = viewport.width * viewport.height;
  assert.equal(a.length, n * 3);
  assert.equal(b.length, n * 3);
  let sum = 0, max = 0, changed = 0, over8 = 0, over32 = 0;
  for (let i = 0; i < a.length; i+=3) {
    let d = 0;
    for (let c=0; c<3; c++) {
      const v = Math.abs(a[i+c]-b[i+c]);
      d = Math.max(d,v);
      sum += v;
      diff[i+c] = Math.min(255, v * 8);
    }
    max = Math.max(max,d);
    if (d) changed++;
    if (d>8) over8++;
    if (d>32) over32++;
  }
  await sharp(diff,{raw:{...viewport,channels:3}}).png({compressionLevel:2}).toFile(diffFile);
  return {mae:sum/(3*n), max, changed, over8, over32, pctOver8:100*over8/n};
}

async function capture(page, id, variant) {
  const [camera, target] = cases[id];
  const url = new URL(base);
  url.searchParams.set('lab','studio');
  url.searchParams.set('exp',id);
  url.searchParams.set('perf',variant === 'C' ? 'adaptive' : 'efficient');
  await page.goto(url.href);
  await page.waitForFunction(id => window.__INTERACTIVE_LAB?.experimentId === id &&
    document.body.classList.contains('studio') &&
    performance.getEntriesByType('resource').some(r => /ground(?:-ao)?\.png/.test(r.name)),
    id, {polling:50, timeout:15000});
  // A change in bell caption height can otherwise reframe the scene
  // asynchronously between the last simulated tick and Chrome's screenshot.
  await page.addStyleTag({content:`
    *,*::before,*::after{transition:none!important;animation:none!important}
    body.studio #top-bar{height:68px!important}
    body.studio #bottom-dock{height:190px!important;justify-content:flex-end!important}
  `});
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.dispatchEvent(new Event('resize'));
  });
  const tick = frames => page.evaluate(n=>window.tick(n),frames);
  const click = selector => page.evaluate(s=>document.querySelector(s).click(),selector);
  const results = {};
  const shot = async (name,frames) => {
    await tick(frames);
    const state = await page.evaluate(() => {
      const api = window.__INTERACTIVE_LAB;
      const canvas = document.querySelector('#webgl-canvas');
      const p = api.getPhysics?.() ?? api.getState?.() ?? api.physics;
      const physics = {};
      for (const k of ['theta','omega','switchClosed','switchAnim','currentNorm','currentLevel','magnetism',
        'switchAngle','stage','stageIndex','playing','angleA','angleV','rheostat','current','voltage','bellVib'])
        if (k in p) physics[k] = p[k];
      return {
        physics, buffer:[canvas.width,canvas.height], cursor:canvas.parentElement.style.cursor,
        projection:[[0,0,0],[.12,0,0],[0,0,.06],[-.11,.05,.04]].map(v=>api.project(...v)),
        diagnostics:api.getDiagnostics(),
      };
    });
    assert.deepEqual(state.buffer,[viewport.width,viewport.height]);
    assert.equal(state.diagnostics.pipEnabled,name==='pip' || name==='active-pip');
    assert(state.diagnostics.frames>0);
    const file = join(out,id+'-'+name+'-'+variant+'.png');
    await page.screenshot({path:file});
    results[name] = {file,...state};
  };
  await shot('overview',32);
  const hover = await page.evaluate(xyz=>window.__INTERACTIVE_LAB.project(...xyz),target);
  await page.mouse.move(hover.x,hover.y);
  await shot('hover',3);
  assert.equal(results.hover.cursor,'pointer',id+' hover missed its target');
  await page.mouse.move(2,2);
  await tick(3);
  await click('#btn-switch');
  await shot('switch',3);
  await tick(18);
  if (id==='electric-bell') await click('#btn-switch');
  if (id==='current-voltage') await page.evaluate(()=>window.__INTERACTIVE_LAB.physics.setRheostat(5));
  await shot('motion',id==='electric-bell'?7:4);
  await shot('active',11);
  await click('#toggle-pip');
  await shot('active-pip',5);
  await click('#toggle-pip');
  await click('#btn-play');
  await shot('paused',10);
  await click('#toggle-pip');
  await shot('pip',5);
  await click('#toggle-pip');
  await page.evaluate(cam=>window.__INTERACTIVE_LAB.flyTo(cam),camera);
  await shot('close',25);
  await page.evaluate(()=>window.__INTERACTIVE_LAB.flyTo('overview'));
  await tick(25);
  if (await page.isVisible('#mode-schem')) {
    await click('#mode-schem');
    await shot('schematic',32);
    await click('#mode-real');
  }
  await shot('return',32);
  await page.mouse.move(90,520);
  await page.mouse.down();
  await page.mouse.move(245,520);
  await shot('turn',5);
  await page.mouse.up();
  await tick(200);
  await page.evaluate(()=>window.__INTERACTIVE_LAB.flyTo('overview'));
  await tick(32);
  // Real pointer drags reach both polar limits, from just above the
  // tabletop to directly overhead. Verify the winding of the projected
  // tabletop and force fresh draws after damping has completely decayed.
  for (const [name,dx,dy] of [['low',205,-250], ['high',110,325]]) {
    await page.mouse.move(90,520);
    await page.mouse.down();
    await page.mouse.move(90+dx,520+dy);
    await page.mouse.up();
    await shot('orbit-'+name,4);
    await tick(216);
    await page.mouse.move(2,2);
    await click('#toggle-pip');
    await tick(2);
    await click('#toggle-pip');
    await shot(name,6);
    const [o,x,z] = results[name].projection;
    assert((x.x-o.x)*(z.y-o.y) - (x.y-o.y)*(z.x-o.x) > 0, id+' camera below table');
    assert.notDeepEqual(results[name].projection,results.return.projection,id+' drag failed');
  }
  return results;
}

const browser = await chromium.launch({channel:'chrome',args:process.platform==='darwin'?['--use-angle=metal']:[]});
const report = {base,viewport,chrome:browser.version(),results:{},errors:[]};
try {
  const page = await browser.newPage({viewport,deviceScaleFactor:1});
  await page.addInitScript(installClock);
  page.on('pageerror',e=>report.errors.push(String(e)));
  page.on('console',m=>{if(m.type()==='error') report.errors.push(m.text());});
  page.on('response',r=>{if(r.status()>=400) report.errors.push([r.url(),r.status()]);});
  for (const id of ids) {
    const C = await capture(page,id,'C');
    const D = await capture(page,id,'D');
    const metrics = {};
    report.results[id] = {C,D,metrics};
    assert.deepEqual(Object.keys(C),Object.keys(D));
    for (const name of Object.keys(C)) {
      const a = C[name], b = D[name];
      assert.deepEqual(a.physics,b.physics,id+' '+name+' physics mismatch');
      assert.deepEqual(a.projection,b.projection,id+' '+name+' camera mismatch');
      metrics[name] = await compare(a.file,b.file,join(out,id+'-'+name+'-diff8.png'));
    }
    console.log(id,C.hover.cursor,C.active.diagnostics,D.active.diagnostics);
    console.table(metrics);
    assert.equal(D.active.diagnostics.cache,'hit');
    assert.equal(C.active.diagnostics.cache,'hit');
    assert.equal(D['active-pip'].diagnostics.cache,'hit');
    for (const [name,result] of Object.entries(metrics)) {
      const rotating = name === 'turn' || name.startsWith('orbit-');
      const maxMae = rotating ? .6 : .1;
      const maxChangedPercent = rotating ? .65 : .1;
      assert(result.mae < maxMae && result.pctOver8 < maxChangedPercent, id+' '+name+' pixel regression');
    }
  }
  assert.deepEqual(report.errors,[]);
} finally {
  await browser.close();
  await writeFile(join(out,'comparison.json'),JSON.stringify(report,null,2)+'\n');
}
