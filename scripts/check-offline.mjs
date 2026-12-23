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
  await p.waitForSelector('[data-version=studio][aria-pressed=true]');
  await p.waitForFunction(() => [...document.images].every(el=>el.naturalWidth));
  await shot('compare');
  await p.click('[data-version=original]');
  for (const id of ['current-voltage','coil-in-magnetic-field','electric-bell']) {
    await p.click('[data-id="'+id+'"]');
    for (const version of ['原版','课堂版']) {
      await p.waitForSelector('#performance');
      assert.equal(await p.textContent('#performance summary b'), version);
      assert.equal(await p.locator('#mode-cutaway').count(),0);
      assert.equal(await p.evaluate(()=>window.__INTERACTIVE_LAB.experimentId),id);
      await p.keyboard.press('F8');
      assert(!await p.isVisible('#mean-time'));
      await p.keyboard.press('F8');
      if (id==='electric-bell') {
        await p.click('#start-log');
        await p.waitForTimeout(2500);
        await shot(id+version);
        await p.click('#start-log');
      } else {
        await p.waitForFunction(()=>document.querySelector('#performance strong').textContent.includes('静止'));
        await p.click('#start-log');
        await p.waitForTimeout(1200);
        await p.click('#btn-switch');
        await p.waitForTimeout(1600);
        await shot(id+version);
        await p.click('#start-log');
      }
      if (version==='原版') await p.click('#compare-switch');
    }
    if (id!=='electric-bell') {
      await p.click('#compare-home');
      await p.click('[data-version=original]');
    }
  }
  const [file] = await Promise.all([p.waitForEvent('download'),p.click('#export-log')]);
  const csv = await readFile(await file.path(),'utf-8');
  const samples = csv.split('\r\n').slice(1).map(line=>line.split(','));
  for (const version of ['原版','课堂版']) {
    const rows = samples.filter(row=>row[2]===version);
    assert.equal(new Set(rows.map(row=>row[1])).size,3);
    assert(rows.some(row=>row[5]==='0' && !row[7] && !row[8]));
    assert(rows.some(row=>+row[6]>5 && +row[7]>0 && +row[8]>0));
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
  console.log('PASS offline, no external requests, both versions, GPU fixtures, CSV and idle checks');
} finally {
  await browser.close();
}
