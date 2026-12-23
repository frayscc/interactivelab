// Run against a production build. Exercises every registered classroom via
// its actual directory link and controls. Keep image capture out of benchmarks.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const base = process.env.LAB_URL || 'http://127.0.0.1:5173/';
const out = process.env.LAB_OUTPUT || join(tmpdir(), 'il-classroom');
await mkdir(out, {recursive:true});
const browser = await chromium.launch({channel:'chrome', args:process.platform==='darwin'?['--use-angle=metal']:[]});
const page = await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
const errors = new Set(), report = {};
let id = 'directory';
page.on('pageerror', e => errors.add(id+' '+e.stack));
page.on('console', m => {
  if (m.type()==='error' || /GL_INVALID|GL_INVALID_OPERATION|WebGL: INVALID|NOT_RENDERABLE/.test(m.text()))
    errors.add(id+' '+m.text().slice(0,1200));
});
page.on('response', r=>{ if(r.status()>=400) errors.add(id+' '+r.status()+' '+r.url()); });
page.setDefaultTimeout(7000);
async function check(key) {
  const result = await page.evaluate(() => {
    const gl = document.querySelector('canvas#webgl-canvas').getContext('webgl2');
    const d = window.__INTERACTIVE_LAB.getDiagnostics();
    const overflow = [...document.querySelectorAll('#top-bar button,#bottom-dock button,.controls-row,summary,.bar-right')].filter(el=>{
      if(!el.checkVisibility())return false;
      const r=el.getBoundingClientRect();
      return r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom>innerHeight+1;
    }).map(el=>el.id||el.className);
    return { ...d, overflow, width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
      error:gl.getError(),aa:gl.getContextAttributes().antialias };
  });
  report[id][key]=result;
  if(result.overflow.length)errors.add(id+' '+key+' overflow '+JSON.stringify(result.overflow));
  assert.equal(result.error,0);
  assert(result.aa && result.studio && result.targetFps===60 && result.frames>0);
  assert.equal(result.width,page.viewportSize().width);
  assert.equal(result.height,page.viewportSize().height);
  await page.screenshot({path:join(out,id+'-'+key+'.jpg'),quality:88});
  return result;
}
const click=async selector=>{
  if(await page.isVisible(selector) && await page.isEnabled(selector)){
    await page.click(selector);
    await page.mouse.move(1,1);
    return true;
  }
  return false;
};
try {
  await page.goto(base);
  await page.waitForSelector('.lesson');
  const cards=await page.locator('.lesson').evaluateAll(els=>els.map(el=>[el.dataset.id,el.href]));
  assert.equal(new Set(cards.map(c=>c[0])).size,38);
  await page.screenshot({path:join(out,'directory.jpg'),quality:92});
  for(const [name,href] of cards) {
    if(process.env.LAB_EXP && !process.env.LAB_EXP.split(',').includes(name))continue;
    id=name;
    report[id]={};
    try {
      await page.goto(href);
      await page.waitForFunction(name=>window.__INTERACTIVE_LAB?.experimentId===name,id);
      await page.waitForTimeout(820);
      assert.equal(await page.locator('.process-strip,#live-status-pill,#mode-cutaway,#bell-quality').count(),0);
      const first=await check('overview');
      const closed=await page.locator('#btn-switch.off').count();
      if(closed) await click('#btn-switch');
      if((await page.innerText('#btn-play')).includes('开始')) await click('#btn-play');
      await page.waitForTimeout(1220);
      const next=await check('active');
      assert(next.frames>first.frames);
      if(await click('#mode-schem')) {
        await page.waitForTimeout(970);
        await check('principle');
        await click('#mode-real');
        await page.waitForTimeout(950);
      }
      await page.mouse.move(210,600);
      await page.mouse.down();
      await page.mouse.move(365,555,{steps:5});
      await page.mouse.up();
      await page.waitForTimeout(140);
      await click('#btn-reset');
      await page.setViewportSize({width:1366,height:768});
      await page.waitForTimeout(220);
      await click('#btn-tray');
      await page.waitForTimeout(220);
      await check('tools');
      await click('#btn-tray');
      await click('#clean');
      await page.keyboard.press('Escape');
      assert(await page.isVisible('.back'));
      console.log(id,first.cache,next.cache,next.drawCalls,next.triangles,errors.size);
    } catch(e) {
      errors.add(id+' '+String(e).slice(0,520));
      console.error(id,e.message.slice(0,160));
    } finally {
      await page.setViewportSize({width:1920,height:1080});
    }
  }
} finally {
  await browser.close();
  await writeFile(join(out,'report.json'),JSON.stringify({report,errors:[...errors]},null,2));
}
assert.deepEqual([...errors],[]);
console.log('PASS classroom',Object.keys(report).length);
