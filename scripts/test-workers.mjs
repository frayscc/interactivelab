// No account needed. Run Wrangler only on loopback and exercise the actual static asset handler.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

const socket = createServer();
socket.listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const base = 'http://127.0.0.1:' + port;
const server = spawn(
  process.execPath,
  ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--port', String(port), '--ip', '127.0.0.1'],
  { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
);
const done = once(server, 'exit');
let log = '';
for (const stream of [server.stdout, server.stderr])
  stream.on('data', (chunk) => {
    log = (log + chunk).slice(-3600);
  });
async function get(path, status = 200, headers = {}) {
  const r = await fetch(base + path, { redirect: 'manual', headers, signal: AbortSignal.timeout(12000) });
  assert.equal(r.status, status, path + ' HTTP ' + r.status);
  return r;
}
try {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw Error('Wrangler stopped before startup');
    if (log.includes('Ready on')) break;
    await wait(250);
  }
  assert.equal((await (await get('/healthz')).text()).trim(), 'ok');
  const index = await get('/?exp=ammeter');
  assert.match(index.headers.get('content-type'), /text\/html/);
  assert.match(index.headers.get('cache-control'), /must-revalidate/);
  assert.equal(await index.text(), await readFile('dist/index.html', 'utf8'));
  for (const path of ['/exp/ammeter', '/exp/ammeter/', '/exp/lamp-power']) {
    const target = new URL((await get(path, 302)).headers.get('location'), base);
    assert.equal(target.href, base + '/?exp=' + path.split('/')[2]);
  }
  for (const path of [
    '/models/not-an-instrument.glb',
    '/models/missing-light.bin',
    '/env/missing.hdr',
    '/_headers',
    '/_redirects',
    '/package.json',
  ])
    await get(path, 404);
  const glb = await get('/models/circuit-bench.glb');
  assert.match(glb.headers.get('content-type'), /model\/gltf-binary/);
  assert.ok(glb.headers.get('etag'));
  await glb.arrayBuffer();
  await get('/models/circuit-bench.glb', 304, { 'if-none-match': glb.headers.get('etag') });
  let count = 0,
    bytes = 0;
  for (const dir of ['models', 'env', 'assets']) {
    const entries = await readdir('dist/' + dir, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = entry.parentPath + '/' + entry.name;
      const url = file.replaceAll('\\', '/').slice(4);
      const response = await get(url);
      assert.match(
        response.headers.get('cache-control'),
        dir === 'assets' ? /immutable/ : /must-revalidate/,
        url,
      );
      const data = Buffer.from(await response.arrayBuffer());
      assert.ok(data.equals(await readFile(file)), url + ' payload mismatch');
      count++;
      bytes += data.length;
    }
  }
  assert.ok(count > 0);
  console.log(
    'Workers local PASS:',
    count,
    'byte-identical files (' + bytes + ' bytes), HTML, health, links, ETag, cache and 404',
  );
} catch (e) {
  console.error(log);
  throw e;
} finally {
  if (server.exitCode === null) server.kill('SIGTERM');
  await done;
}
