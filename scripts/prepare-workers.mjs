// Wrangler runs this hook on the Vite output. Ordinary Docker builds use
// npm run build alone, so these routing rules never appear on Nginx.
import { copyFile, lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');
const rules = ['_redirects', '_headers', 'healthz'];
const maxBytes = 25 * 1024 ** 2;
const files = [];
async function scan(folder = '') {
  for (const entry of await readdir(join(output, folder), { withFileTypes: true })) {
    const name = folder + entry.name;
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name.endsWith('.map'))
      throw Error('Unexpected file in the public build: ' + name);
    if (entry.isDirectory()) {
      await scan(name + '/');
      continue;
    }
    if (rules.includes(name)) continue;
    if (!entry.isFile() || !/^(?:index\.html|(?:assets|models|env)\/.+)$/.test(name))
      throw Error('Unexpected path in the public build: ' + name);
    const { size } = await lstat(join(output, name));
    if (!size || size > maxBytes) throw Error(name + ' exceeds the Workers limit or is empty');
    if (name.endsWith('.glb') && size < 512) throw Error('Missing GLB payload: ' + name);
    files.push({ name, size });
  }
}
const html = await readFile(join(output, 'index.html'), 'utf8').catch(() => {
  throw Error('No Vite output. Run npm run build before starting Wrangler.');
});
await scan();
const required = [
  ...Array.from(html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g), ([, asset]) => asset),
  'models/electric-bell.glb',
  'models/circuit-bench.glb',
  'models/meter-movement.glb',
  'env/studio.hdr',
  'env/agx.bin',
];
for (const asset of required) {
  if (!files.some(({ name }) => name === asset)) throw Error('Missing asset: ' + asset);
}
if (files.length + rules.length > 20000) throw Error('Too many files for Workers Free');
for (const name of rules) await copyFile(join(root, 'deploy/cloudflare', name), join(output, name));
const largest = files.sort((a, b) => b.size - a.size)[0];
console.log(
  'Vite assets:',
  files.length,
  'files,',
  files.reduce((sum, f) => sum + f.size, 0),
  'bytes. Largest:',
  largest.name,
  largest.size,
  'bytes.',
);
