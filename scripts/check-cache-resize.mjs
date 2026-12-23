// Run separately from timing tests. Exercise Windows-style display scaling,
// cross the 1080p boundary in both directions and check D after releasing its strips.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.LAB_URL || 'http://127.0.0.1:4173/';
const out = process.env.LAB_OUTPUT;
if (out) await mkdir(out, {recursive:true});
const browser = await chromium.launch({ channel:'chrome', args:process.platform==='darwin'?['--use-angle=metal']:[] });
try {
  const p = await browser.newPage({viewport:{width:1536,height:864},deviceScaleFactor:1.25});
  const errors = [];
  p.on('pageerror', err=>errors.push(String(err)));
  p.on('console', msg=>{ if (msg.type()==='error') errors.push(msg.text()); });
  const open = async (perf,res) => {
    await p.goto(new URL('?lab=studio&bench=1&exp=electric-bell&res='+res+'&perf='+perf,base).href);
    await p.waitForSelector('#performance');
  };
  const check = async (width,height,cache,fixed) => {
    const before = await p.evaluate(()=>window.__INTERACTIVE_LAB.getDiagnostics().frames);
    await p.setViewportSize({width,height});
    const expected = fixed ?? [Math.round(width*1.25),Math.round(height*1.25)];
    await p.waitForFunction(({before,expected,cache})=>{
      const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
      const d = window.__INTERACTIVE_LAB.getDiagnostics();
      return d.frames > before + 10 && d.cache === cache &&
        gl.drawingBufferWidth===expected[0] && gl.drawingBufferHeight===expected[1];
    },{before,expected,cache},{timeout:15000});
    const result = await p.evaluate(()=>{
      const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
      const d = window.__INTERACTIVE_LAB.getDiagnostics();
      return { cache:d.cache, calls:d.drawCalls, textures:d.textures, glError:gl.getError(),
        aa:gl.getContextAttributes().antialias, playing:window.__INTERACTIVE_LAB.getPhysics().playing };
    });
    console.log(expected,result);
    assert.equal(result.glError,0);
    assert(result.aa && result.playing);
    assert.equal(result.cache,cache);
    return result;
  };
  await open('adaptive','native');
  await check(1536,864,'hit');
  await check(1600,900,'hit');
  await check(1536,864,'hit');
  await open('efficient','native');
  await check(1536,864,'hit');
  // Force one orbit before counting textures. The board lightmap is
  // allocated lazily on the first moving frame after shadow setup.
  await p.mouse.move(110,415);
  await p.mouse.down();
  await p.mouse.move(210,415,{steps:10});
  await p.mouse.up();
  await check(1536,864,'hit');
  await check(2048,1152,'hit');
  await check(3072,1728,'hit');
  if (out) await p.screenshot({path:out+'/bell-4k.png'});
  await check(3440,2000,'limit');
  await check(2048,1152,'hit');
  const small = await check(1536,864,'hit');
  await check(2004,1074,'hit');
  assert.equal((await check(1536,864,'hit')).textures,small.textures);
  await open('efficient','1440p');
  await check(1750,980,'hit',[2560,1440]);
  await open('efficient','1080p');
  await check(2004,1074,'hit',[1920,1080]);
  await p.evaluate(()=>document.querySelector('#toggle-pip').click());
  await p.waitForFunction(()=>window.__INTERACTIVE_LAB.getDiagnostics().pipEnabled);
  await check(1750,980,'hit',[1920,1080]);
  if (out) await p.screenshot({path:out+'/bell-pip.png'});
  await p.goto(new URL('?lab=studio&bench=1',base).href);
  await p.click('#auto-start');
  await p.waitForSelector('#auto-stop');
  await p.setViewportSize({width:1366,height:768});
  await p.waitForSelector('#performance.complete');
  assert.match(await p.innerText('#auto-status'),/窗口尺寸已变/);
  assert.deepEqual(errors,[]);
  console.log('PASS scaled desktop, viewport resize, 4K, budget, PIP and automatic-run interruption');
} finally {
  await browser.close();
}
