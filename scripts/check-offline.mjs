// Run against a local production server or the unpacked launcher.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const base = new URL(process.env.LAB_URL || 'http://127.0.0.1:4173/');
const out = process.env.LAB_OUTPUT || join(tmpdir(), 'il-test');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({channel:'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : []});
try {
  const p = await browser.newPage({viewport:{width:1920,height:1080}, deviceScaleFactor:1});
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
  p.on('response', r => { if (r.status() >= 400) errors.push([r.url(), r.status()]); });
  await p.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin === base.origin) return r.continue();
    errors.push(url.href);
    return r.abort();
  });
  p.setDefaultTimeout(12000);
  const shot = name => p.screenshot({path:join(out,name+'.png')});
  await p.goto(new URL(process.env.LAB_DOCKER ? '/' : '?lab=studio&bench=1',base).href);
  const versions = ['C 高分缓存版', 'D 节能课堂版'];
  await p.waitForSelector('[data-version=adaptive][aria-pressed=true]');
  await p.waitForSelector('[data-res=native][aria-pressed=true]');
  await p.fill('#machine', '教室01');
  await p.waitForFunction(() => [...document.images].every(el=>el.naturalWidth));
  await shot('compare');
  await p.click('[data-version=efficient]');
  assert.equal(new URL(p.url()).searchParams.get('perf'), 'efficient');
  await p.click('[data-res="1080p"]');
  assert.equal(new URL(p.url()).searchParams.get('res'), '1080p');
  await p.click('[data-version=adaptive]');
  // Native and 1080p coincide at this viewport. Both labels must survive
  // export while the fixed 1440p buffer must exceed the viewport.
  const cases = {'current-voltage':'1080p','coil-in-magnetic-field':'1440p','electric-bell':'native'};
  for (const [id,res] of Object.entries(cases)) {
    await p.click('[data-res="'+res+'"]');
    await p.click('[data-id="'+id+'"]');
    for (const version of versions) {
      await p.waitForSelector('#performance');
      const params = new URL(p.url()).searchParams;
      assert.equal(params.get('lab'), 'studio');
      assert.equal(params.get('perf'), version === versions[0] ? 'adaptive' : 'efficient');
      assert.equal(params.get('res'),res);
      assert.equal(await p.textContent('#machine-label'), '教室01');
      assert.equal(await p.textContent('#performance summary b'), version);
      assert.equal(await p.locator('#mode-cutaway, .quality select').count(),0);
      assert.equal(await p.evaluate(()=>window.__INTERACTIVE_LAB.experimentId),id);
      await p.keyboard.press('F8');
      assert(!await p.isVisible('#mean-time'));
      await p.keyboard.press('F8');
      if (id==='electric-bell') {
        await p.selectOption('#scenario', '运行');
        await p.click('#start-log');
        assert(await p.isDisabled('#scenario'));
        await p.waitForTimeout(2500);
        await shot(id+version[0]);
        await p.click('#start-log');
      } else {
        await p.waitForFunction(()=>document.querySelector('#performance strong').textContent.includes('静止'));
        await p.selectOption('#scenario', '静止');
        await p.click('#start-log');
        await p.waitForFunction(()=>document.querySelector('#duration').textContent!=='0 s');
        await p.click('#start-log');
        await p.selectOption('#scenario', '运行');
        await p.click('#btn-switch');
        await p.click('#start-log');
        await p.waitForTimeout(1600);
        await shot(id+version[0]);
        await p.click('#start-log');
      }
      assert(await p.isEnabled('#scenario'));
      assert.notEqual(await p.textContent('#duration'), '0 s');
      if (version===versions[0]) await p.click('#compare-switch');
    }
    if (id!=='electric-bell') {
      await p.click('#compare-home');
      await p.waitForSelector('[data-version=efficient][aria-pressed=true]');
      await p.waitForSelector('[data-res="'+res+'"][aria-pressed=true]');
      await p.click('[data-version=adaptive]');
    }
  }
  const [file] = await Promise.all([p.waitForEvent('download'),p.click('#export-log')]);
  const csv = await readFile(await file.path(),'utf-8');
  const samples = csv.trimEnd().split('\r\n').slice(1).map(line=>line.split(',',30));
  await file.saveAs(join(out,'manual.csv'));
  assert(file.suggestedFilename().includes('教室01'));
  for (const version of versions) {
    const rows = samples.filter(row=>row[2]===version);
    assert.equal(new Set(rows.map(row=>row[1])).size,3);
    assert(rows.every(row=>row[20]===cases[row[1]]));
    assert(rows.every(row=>row[20]==='1440p' ? row[10]==='2560' && row[11]==='1440' : row[10]==='1920' && row[11]==='1080'));
    assert(rows.every(row=>Number(row[21])+Number(row[22])+Number(row[23])===Number(row[5])));
    assert(rows.some(row=>row[1]==='electric-bell' && +row[21]>0 && +row[24]>0));
    assert(rows.every(row=>row[13]==='classroom' && +row[18]>=1 && row[19]==='教室01'));
    assert(rows.some(row=>row[17]==='静止' && row[5]==='0' && !row[7] && !row[8]));
    assert(rows.some(row=>row[17]==='运行' && +row[6]>5 && +row[7]>0 && +row[8]>0));
    assert(rows.every(row=>!row[9] || (+row[9]>=0 && +row[9]<=100)));
  }
  console.log('CSV',samples.length,'samples',samples.slice(-2).map(row=>row.slice(1,13)));
  // Controlled fixtures only for validating zero versus absence.
  let busyPct = 0;
  await p.route('**/__il/gpu',route=>route.fulfill({json:{busyPct,source:'test'}}));
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('#gpu-load')?.textContent==='0.0%');
  busyPct = 47.3;
  await p.waitForFunction(()=>document.querySelector('#gpu-load')?.textContent==='47.3%');
  busyPct = null;
  await p.waitForFunction(()=>document.querySelector('#gpu-load')?.textContent==='—');
  assert.deepEqual(errors,[]);
  console.log('PASS offline, no external requests, C/D, three resolutions, GPU fixtures, CSV and idle checks');
} finally {
  await browser.close();
}
