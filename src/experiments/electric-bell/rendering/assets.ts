import * as T from 'three';
import { loadAgx, loadSky, loadPaper } from '../../../core/ClassroomLighting';
import { packFaces } from './optics';

const directory = './models/electric-bell/';
type Probe = {
  id: string;
  position: T.Vector3Tuple;
  receivers: string[];
  exclude: string[];
};
type Layout = {
  revision: string;
  prior: { probes: Probe[] };
  extra: { probes: Probe[] };
  tiles: Record<string, [number, number, number, number]>;
  lengths: [string, number][];
};

async function response(file: string, signal: AbortSignal, revision?: string) {
  const result = await fetch(directory + file + (revision ? '?v=' + revision : ''), { signal });
  if (!result.ok) throw Error(file + ' HTTP ' + result.status);
  return result;
}

export type BellAssets = Awaited<ReturnType<typeof loadLighting>>;
export async function loadLighting(signal: AbortSignal) {
  const layout = await response('layout.json', signal).then((r) => r.json() as Promise<Layout>);
  const asset = (file: string) => response(file, signal, layout.revision);
  const [data, lut, paper, environment, ground, preview] = await Promise.all([
    asset('uv.bin').then((r) => r.arrayBuffer()),
    loadAgx(),
    loadPaper(),
    loadSky(),
    new T.ImageLoader().loadAsync(directory + 'ground-ao.png?v=' + layout.revision),
    asset('first.webp').then((r) => r.blob()),
  ]);
  signal.throwIfAborted();
  const source: Record<string, Float32Array> = {};
  let start = 0;
  for (const [name, count] of layout.lengths) {
    source[name] = new Float32Array(data, start, count);
    start += 4 * count;
  }
  if (start !== data.byteLength) throw Error('UV table length mismatch');

  const first = await createImageBitmap(preview, { colorSpaceConversion: 'none' });
  const fields = new Map<string, T.DataTexture>();
  try {
    const names = Object.keys(layout.tiles);
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const table = Uint16Array.from({ length: 256 }, (_, i) =>
      T.DataUtils.toHalfFloat((2 ** (i / 15) - 1) / 128),
    );
    for (const name of names) {
      const [x, y, w, h] = layout.tiles[name];
      const width = name.startsWith('probe-') ? 1024 : 512;
      ctx.drawImage(first, x, y, w, h, 0, 0, width, 512);
      const pixels = ctx.getImageData(0, 0, width, 512).data;
      const buffer = new Uint16Array(pixels.length);
      for (let j = 0; j < buffer.length; j += 4) {
        buffer[j] = table[pixels[j]];
        buffer[j + 1] = table[pixels[j + 1]];
        buffer[j + 2] = table[pixels[j + 2]];
        buffer[j + 3] = 0x3c00;
      }
      const map = new T.DataTexture(buffer, width, 512, T.RGBAFormat, T.HalfFloatType);
      map.colorSpace = T.LinearSRGBColorSpace;
      map.minFilter = map.magFilter = T.LinearFilter;
      map.needsUpdate = true;
      fields.set(name, map);
    }
  } finally {
    first.close();
  }
  return { layout, fields, source, lut, paper, environment, ground };
}

type Asset = (file: string) => Promise<Response>;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
// Inverse companding on a quarter-code grid. Signed differences can reach
// ±768 beyond the nominal 0..1020 range. Pad the ends to clamp to the gamut.
function table(probe: boolean) {
  const lut = new Uint16Array(1021 + 2 * 768);
  for (let i = 0; i < lut.length; i++) {
    const t = Math.max(0, Math.min(1, (i - 768) / 1020));
    lut[i] = T.DataUtils.toHalfFloat(probe ? (2 ** (14 * t) - 1) / 64 : t * t);
  }
  return lut;
}
const reflection = table(true),
  diffuse = table(false);

async function loadField(asset: Asset, name: string) {
  const url = name + '.webp';
  const probe = name.startsWith('probe-');
  const blob = await (await asset(url)).blob();
  const image = await createImageBitmap(blob, {
    imageOrientation: 'none',
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const { width, height } = image;
  const surface = document.createElement('canvas');
  let channels: Uint8ClampedArray;
  try {
    if (width !== (probe ? 1024 : 2048) || height !== (probe ? 512 : 2048))
      throw Error('Wrong field dimensions ' + url);
    surface.width = width;
    surface.height = height;
    const ctx = surface.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('Cannot read lighting data');
    ctx.drawImage(image, 0, 0);
    channels = ctx.getImageData(0, 0, width, height).data;
  } finally {
    image.close();
    surface.width = surface.height = 0;
  }
  const lut = probe ? reflection : diffuse;
  const pixels = new Uint16Array(channels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = lut[768 + 4 * channels[i]];
    pixels[i + 1] = lut[768 + 4 * channels[i + 1]];
    pixels[i + 2] = lut[768 + 4 * channels[i + 2]];
    pixels[i + 3] = 0x3c00;
  }
  const map = new T.DataTexture(
    pixels,
    width,
    height,
    T.RGBAFormat,
    T.HalfFloatType,
    probe ? T.EquirectangularReflectionMapping : T.UVMapping,
  );
  map.colorSpace = T.LinearSRGBColorSpace;
  map.minFilter = map.magFilter = T.LinearFilter;
  map.flipY = false;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return map;
}

async function patchImages(asset: Asset) {
  const buffer = await (await asset('materials.bin')).arrayBuffer();
  const size = new DataView(buffer).getUint32(0, true);
  if (4 + size > buffer.byteLength) throw Error('Invalid material directory');
  const records: [number, string, number][] = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, size)),
  );
  let at = 4 + size;
  for (const [idx, type, n] of records) {
    if (!Number.isSafeInteger(idx) || type !== 'image/webp' || !Number.isSafeInteger(n) || n <= 0)
      throw Error('Malformed texture entry');
    at += n;
  }
  if (at !== buffer.byteLength || new Set(records.map(([i]) => i)).size !== records.length)
    throw Error('Malformed texture patch');
  at = 4 + size;
  const pending = records.map(async ([idx, type, n]) => {
    const blob = new Blob([new Uint8Array(buffer, at, n)], { type });
    at += n;
    return [
      'delivery-' + idx,
      await createImageBitmap(blob, {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      }),
    ] as const;
  });
  return new Map(await Promise.all(pending));
}
// Prime the GPU without touching the live preview. In r170, textures whose
// Source and sampler match share one GPU allocation. Retain each temporary
// reference until all live owners have attached to the new Source.
function prepareUploads(
  textures: Set<T.Texture>,
  images: Map<string, ImageBitmap>,
  atlas: T.DataTexture,
  sky: T.DataTexture,
  gi: T.DataTexture,
  light: T.DataTexture,
  frames: number,
) {
  const groups = new Map<string, { staged: T.Texture; owners: T.Texture[] }>();
  for (const t of textures) {
    const group = groups.get(t.name);
    if (group) group.owners.push(t);
    else {
      const staged = t.clone();
      staged.source = new T.Source(images.get(t.name)!);
      groups.set(t.name, { staged, owners: [t] });
    }
  }
  for (const [key, dst, src] of [
    ['gi', atlas, gi],
    ['sky', sky, light],
  ] as const) {
    const staged = dst.clone();
    staged.source = src.source;
    groups.set(key, { staged, owners: [dst] });
  }
  const pixels = (t: T.Texture) => t.image.width * t.image.height;
  const batches = Array.from({ length: frames }, () => ({
    pixels: 0,
    items: [] as T.Texture[],
  }));
  for (const { staged } of [...groups.values()].sort((a, b) => pixels(b.staged) - pixels(a.staged))) {
    const bin = batches.reduce((a, b) => (a.pixels <= b.pixels ? a : b));
    bin.items.push(staged);
    bin.pixels += pixels(staged);
  }
  return { groups, batches };
}
// GPU-to-GPU texel copy. Keep the original WebGLRenderTargets referenced
// by the reflection scenes and all previously compiled material uniforms.
function uploadReflections(
  r: T.WebGLRenderer,
  targets: Map<string, T.WebGLRenderTarget>,
  staged: Map<string, T.WebGLRenderTarget>,
) {
  const shader = new T.ShaderMaterial({
    uniforms: { src: { value: null } },
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:
      'uniform sampler2D src;void main(){gl_FragColor=texelFetch(src,ivec2(gl_FragCoord.xy),0);}',
  });
  const screen = new T.Mesh(new T.PlaneGeometry(2, 2), shader);
  screen.frustumCulled = false;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prior = r.getRenderTarget();
  try {
    for (const [id, rt] of staged) {
      shader.uniforms.src.value = rt.texture;
      shader.uniformsNeedUpdate = true;
      const dst = targets.get(id)!;
      dst.viewport.set(0, 0, dst.width, dst.height);
      r.setRenderTarget(dst);
      r.render(screen, camera);
    }
  } finally {
    r.setRenderTarget(prior);
    shader.dispose();
    screen.geometry.dispose();
  }
}

// Commit lighting, material and live reflection changes at a single frame
// boundary. The GLB instance, joints and highlight state are never replaced.
export async function upgrade(
  renderer: T.WebGLRenderer,
  model: T.Group,
  art: Map<string, T.WebGLRenderTarget>,
  atlas: T.DataTexture,
  sky: T.DataTexture,
  signal: AbortSignal,
  revision: string,
) {
  await nextFrame();
  await nextFrame();
  signal.throwIfAborted();
  const asset = (file: string) => response(file, signal, revision);
  const stage = new Map<string, T.WebGLRenderTarget>();
  const ids = Array.from(art.keys()).filter((id) => id !== 'faces');
  let uploads: ReturnType<typeof prepareUploads> | undefined;
  const [images, gi, light, fields] = await Promise.all([
    patchImages(asset),
    loadField(asset, 'indirect'),
    loadField(asset, 'sky'),
    Promise.all(ids.map((id) => loadField(asset, 'probe-' + id))),
  ]);
  if (signal.aborted) {
    images.forEach((image) => image.close());
    return;
  }
  const generator = new T.PMREMGenerator(renderer);
  let committed = false;
  try {
    const textures = new Set<T.Texture>();
    model.traverse((o) => {
      if (o instanceof T.Mesh)
        for (const t of Object.values(o.material))
          if (t instanceof T.Texture && t.name.startsWith('delivery-')) textures.add(t);
    });
    const matched = new Set([...textures].map((t) => t.name));
    if (matched.size !== images.size || [...matched].some((name) => !images.has(name)))
      throw Error(
        'Unbound texture patch: ' + [...images.keys()].filter((name) => !matched.has(name)).join(','),
      );
    uploads = prepareUploads(textures, images, atlas, sky, gi, light, ids.length);
    // Prepare filtered reflections outside the live targets. No partially
    // updated field can be sampled by a moving part during this phase.
    for (const [i, id] of ids.entries()) {
      await nextFrame();
      signal.throwIfAborted();

      for (const t of uploads.batches[i].items) renderer.initTexture(t);
      const field = fields[i];
      field.mapping = T.EquirectangularReflectionMapping;
      const target = generator.fromEquirectangular(field);
      field.dispose();
      stage.set(id, target);
    }
    packFaces(renderer, stage);
    for (const [id, a] of stage) {
      const b = art.get(id);
      if (!b || b.width !== a.width || b.height !== a.height)
        throw Error('Incompatible reflection field ' + id);
    }
    await nextFrame();
    signal.throwIfAborted();

    // The shadow render, primary materials and all reflection-scene clones
    // reference the same texture objects. Never recreate the physics/model.
    uploadReflections(renderer, art, stage);
    for (const { staged, owners } of uploads.groups.values()) {
      for (const t of owners) {
        t.dispose();
        t.source = staged.source;
        // Reattach immediately. needsUpdate would invalidate the upload.
        if (!t.version) t.needsUpdate = true;
        renderer.initTexture(t);
      }
    }

    committed = true;
  } finally {
    if (!committed) images.forEach((b) => b.close());
    uploads?.groups.forEach(({ staged }) => staged.dispose());
    generator.dispose();
    stage.forEach((t) => t.dispose());
  }
}
