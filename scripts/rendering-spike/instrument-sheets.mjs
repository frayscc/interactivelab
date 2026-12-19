import sharp from 'sharp';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dir = 'docs/instruments/';
const [before, after] = await Promise.all(
  ['before', 'after'].map(async (k) => JSON.parse(await readFile(dir + k + '.json'))),
);
assert.deepEqual(before.views, after.views);
assert.deepEqual(before.vector, after.vector);
const [bell, relay, rod, coil] = Object.keys(after.views);
const photo = (id, k, tag = 'after') => dir + id + '-' + tag + '-' + k + '.webp';
async function sheet(name, files, w = 680, cut = 0) {
  const h = (w * 9) / 16 - 2 * cut;
  const layers = await Promise.all(
    files.map(async (f, i) => {
      const input = await sharp(f)
        .resize(w)
        .extract({ left: 0, top: cut, width: w, height: h })
        .png()
        .toBuffer();
      return { left: (i % 2) * (w + 4), top: Math.floor(i / 2) * (h + 4), input };
    }),
  );
  const create = {
    width: w * 2 + 4,
    height: (files.length / 2) * (h + 4) - 4,
    channels: 3,
    background: '#fff',
  };
  await sharp({ create })
    .composite(layers)
    .webp({ quality: 94 })
    .toFile(dir + name + '.webp');
}
const ids = [bell, relay, rod, coil];
await sheet(
  'batteries',
  ids.map((i) => photo(i, i === rod || i === coil ? 'terminals' : 'battery')),
  720,
);
await sheet(
  'plates',
  ids.map((i) => photo(i, 'plate')),
  672,
  76,
);
await sheet(
  'overview',
  ids.map((i) => photo(i, 'overview')),
  768,
);
await sheet(
  'details',
  [
    [coil, 'joint'],
    [rod, 'battery'],
    [coil, 'magnet'],
    [relay, 'relay'],
  ].flatMap(([id, view]) => ['before', 'after'].map((k) => photo(id, view, k))),
  704,
);

const [oldView, newView] = await Promise.all(
  ['before', 'after'].map(async (k) => JSON.parse(await readFile(dir + 'connections-' + k + '.json'))),
);
assert.deepEqual(oldView.views, newView.views);
assert.deepEqual(oldView.vector, newView.vector);
assert.deepEqual(oldView.flow, newView.flow);
const compare = (id, key) => [photo(id, key, 'before'), photo(id, key)];
await sheet('terminals', [...compare(rod, 'terminals'), ...compare(coil, 'terminals')], 736);
await sheet('clear-coil', [...compare(coil, 'flow'), ...compare(coil, 'bore')], 736);
