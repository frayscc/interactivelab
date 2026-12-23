// LAB_URL=http://127.0.0.1:4173/ LAB_FAST=1 node scripts/check-auto-test.mjs
// Fast mode exercises transitions and CSV integrity only. It is not a benchmark.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const url = new URL('?lab=studio&bench=1', process.env.LAB_URL || 'http://127.0.0.1:4173/');
const viewport = {width:2505, height:1343}; // Classroom CSS viewport at 150% scaling
const sizes = {'1080p':[1920,1080], '1440p':[2560,1440], native:[3758,2015]};
const versions = ['C 高分缓存版','D 节能课堂版'];

function checkBatch(group, key, res, label, seconds) {
  assert(group.length>0, key+' missing');
  assert.equal(new Set(group.map(r=>r[3])).size,1,key+' duplicate batch');
  assert(+group.at(-1)[18] >= seconds,key+' short batch');
  let total = 0, hits = 0;
  for (const r of group) {
    assert.deepEqual([+r[10],+r[11]],sizes[res],key+' drawing buffer');
    assert.equal(r[19],'CD01');
    assert.equal(r[13],'classroom');
    assert(!r[9] || (+r[9]>=0 && +r[9]<=100),key+' GPU');
    const frames = +r[5];
    const sum = (start,end) => r.slice(start,end).reduce((n,value)=>n+Number(value),0);
    assert.equal(sum(21,24),frames,key+' cache counts');
    assert.equal(sum(25,30),+r[23],key+' skip reasons');
    assert.equal(sum(27,30),0,key+' unexpected cache limit, unsupported or off');
    if (label==='静止') {
      assert(frames===0 && !r[7] && !r[8] && !r[24],key+' idle must not report timing or hit rate');
      continue;
    }
    assert(frames>0 && +r[6]>0 && +r[7]>0 && +r[8]>0,key+' timing');
    assert(r[24]!=='' && Math.abs(+r[24] - 100 * +r[21]/frames) <= .051,key+' hit rate');
    total += frames;
    hits += +r[21];
  }
  if (label==='旋转') assert(hits < .1 * total,key+' reusing stale camera view');
  if (label==='运行') assert(hits >= .95 * total,key+' cache reuse '+hits+'/'+total);
}

const browser = await chromium.launch({channel:'chrome',args:process.platform==='darwin'?['--use-angle=metal']:[]});
try {
  const p = await browser.newPage({viewport,deviceScaleFactor:1.5});
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', e => { if (e.type()==='error') errors.push(e.text()); });
  p.on('framenavigated', frame => { if (frame===p.mainFrame()) console.log(frame.url()); });
  p.on('response', r => { if (r.status()>=400) errors.push(r.url()); });
  if (process.env.LAB_FAST === '1') {
    await p.addInitScript(() => {
      const native = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = fn => native(now => fn(now * 4));
    });
  }
  if (process.env.LAB_OUTPUT) await mkdir(process.env.LAB_OUTPUT, {recursive: true});
  // On Apple Silicon, sample outside the browser in a separate JSON file.
  // Never inject counters into the app or replace its Windows readings.
  const counters = [];
  if (process.env.LAB_APPLE_GPU === '1') {
    assert(process.env.LAB_OUTPUT && process.env.LAB_FAST !== '1');
    await p.exposeFunction('sampleApple', (id, version, mode, resolution) => {
      const seconds = { '静止':4, '旋转':8, '运行':10 }[mode];
      const task = promisify(execFile)('python3', ['scripts/rendering-spike/gpu-power.py',String(seconds - .4)])
        .then(({stdout})=>({id,version,mode,resolution,...JSON.parse(stdout)}))
        .catch(e=>({id,version,mode,resolution,error:String(e)}));
      counters.push(task);
    });
    await p.addInitScript(() => {
      const observer = new MutationObserver(records => {
        for (const {target} of records) {
          if (target.id==='performance' && target.classList.contains('recording')) {
            const search = new URLSearchParams(location.search);
            void window.sampleApple(search.get('exp'),search.get('perf')==='efficient'?'D':'C',
              document.querySelector('#scenario').value,search.get('res'));
          }
        }
      });
      observer.observe(document,{attributes:true,attributeFilter:['class'],subtree:true});
    });
  }
  const status = p.locator('#auto-status');
  await p.goto(url.href + '&exp=current-voltage&perf=adaptive&res=1080p&auto=fake');
  await p.waitForSelector('#performance');
  assert.equal(await status.count(),0);
  await p.goto(url.href);
  await p.click('#auto-start');
  await p.click('#auto-stop');
  await p.waitForSelector('#performance.complete');
  assert.match(await status.innerText(), /已停止/);
  await p.click('#compare-home');
  await p.fill('#machine','CD01');
  await p.click('#auto-start');
  await p.waitForSelector('#performance.complete',{timeout:900000});
  assert.match(await status.innerText(), /全部 18 轮完成/);
  await p.waitForSelector('#ab-summary[open]');
  // Preserve the nine-minute run for diagnosis even if a result check fails.
  if (process.env.LAB_OUTPUT) await p.screenshot({path:process.env.LAB_OUTPUT+'/summary.png'});
  const [file] = await Promise.all([p.waitForEvent('download'),p.click('#export-log')]);
  const csv = await readFile(await file.path(),'utf-8');
  if (process.env.LAB_OUTPUT) await file.saveAs(process.env.LAB_OUTPUT+'/auto.csv');
  if (process.env.LAB_APPLE_GPU === '1') {
    const apple = await Promise.all(counters);
    await writeFile(process.env.LAB_OUTPUT+'/gpu.json',JSON.stringify(apple,null,2));
    assert.equal(new Set(apple.map(r=>[r.id,r.version,r.resolution,r.mode].join('/'))).size,54);
    assert.equal(apple.length,54);
    assert(apple.every(item=>Number.isFinite(item.gpuBusyPct)));
  }
  assert.equal(await p.locator('#ab-summary tbody tr').count(), 27);
  const summary = await p.locator('#ab-summary').innerText();
  assert.match(summary,/1920\s*×\s*1080/);
  assert.match(summary,/2560\s*×\s*1440/);
  assert.match(summary,/3758\s*×\s*2015/);
  assert.match(summary,/命中/);
  assert.doesNotMatch(summary,/超限|不支持|关闭缓存/);
  for (const res of Object.keys(sizes)) {
    await p.click('#ab-summary [data-res="'+res+'"]');
    assert.equal(await p.locator('#ab-summary tbody tr:visible').count(),9);
    assert(await p.isVisible('#results-'+res));
    const table = await p.innerText('#results-'+res);
    for (const name of versions) assert(table.includes(name));
    if (process.env.LAB_OUTPUT) await p.screenshot({path:process.env.LAB_OUTPUT+'/summary-'+res+'.png'});
  }
  assert.match(file.suggestedFilename(),/^InteractiveLab-CD-auto-CD01-/);
  const [header,...lines] = csv.trimEnd().split('\r\n');
  assert.equal(header.split(',').length,32);
  assert.deepEqual(header.split(',').slice(20,30),[
    '分辨率档位','缓存命中帧','缓存构建帧','缓存跳过帧','缓存命中率%',
    '运动跳过帧','非活动跳过帧','超限跳过帧','不支持跳过帧','关闭跳过帧',
  ]);
  assert(header.endsWith(',WebGL设备,浏览器'));
  // The final two quoted strings can contain commas.
  const rows = lines.map(line=>line.split(',',30));
  assert.equal(new Set(rows.map(r=>r[3])).size,54);
  for (const res of Object.keys(sizes)) {
    for (const id of ['current-voltage','coil-in-magnetic-field','electric-bell']) {
      for (const version of versions) {
        for (const [label, seconds] of [['静止',4],['旋转',8],['运行',10]]) {
          const group = rows.filter(r=>r[1]===id && r[2]===version && r[17]===label && r[20]===res);
          checkBatch(group,[id,version,res,label].join(' '),res,label,seconds);
        }
      }
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS automatic C/D, 1080p + 1440p + native, 18 rounds, 54 batches,',rows.length,'rows');
} finally {
  await browser.close();
}
