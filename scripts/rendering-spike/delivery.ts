// Electric-bell delivery experiment, active only on the D+ 16-sample rig.
import * as T from "three";
import { loadField } from "./delivery-field-loader";
type Tier = "quality" | "compact";
type Probe = {
  id: string;
  file: string;
  position: T.Vector3Tuple;
  receivers: string[];
  exclude: string[];
};
type Layout = {
  prior: { probes: Probe[] };
  extra: { probes: Probe[] };
  tiles: Record<string, [number, number, number, number]>;
  lengths: [string, number][];
};
const query = new URLSearchParams(location.search);
const selected = query.get("delivery");
export const delivery: Tier | null =
  (selected === "quality" || selected === "compact") &&
  query.get("wear") === "D" &&
  query.get("hybrid") === "D" &&
  query.get("optics") === "1" &&
  query.has("oldSun")
    ? selected
    : null;
export const direct = query.has("direct");
export const directory =
  "/assets/experiments/electric-bell/build/rendering-spike/delivery/";
export const deliveryModel =
  directory + (direct ? delivery : "preview") + ".glb";
const audit = {
  tier: delivery,
  direct,
  readyMs: 0,
  hdMs: 0,
  error: "",
  downloadStart: 0,
  assetsMs: 0,
  commitMs: 0,
  commitCPU: 0,
  upgraded: 0,
  previewFrames: 0,
  swaps: 0,
};
if (delivery) Object.assign(window, { deliveryAudit: audit });
async function response(file: string) {
  const res = await fetch(directory + file);
  if (!res.ok) throw Error(file + " HTTP " + res.status);
  return res;
}
const binary = async (file: string) => (await response(file)).arrayBuffer();
// Start the geometry at the same time as the environment and light data.
export const pendingModel = delivery
  ? fetch(deliveryModel).then((r) => {
      if (!r.ok) throw Error("Missing GLB");
      return r.arrayBuffer();
    })
  : null;
const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function initial() {
  const [layout, data, planes, first] = await Promise.all([
    response("layout.json").then((r) => r.json() as Promise<Layout>),
    binary("uv.f32"),
    binary("color.bin"),
    !direct
      ? response("first.webp")
          .then((r) => r.blob())
          .then((b) => createImageBitmap(b, { colorSpaceConversion: "none" }))
      : null,
  ]);
  const source: Record<string, Float32Array> = {};
  let start = 0;
  for (const [name, count] of layout.lengths) {
    source[name] = new Float32Array(data, start, count);
    start += 4 * count;
  }
  if (start !== data.byteLength) throw Error("UV table length mismatch");
  const encoded = new Uint8Array(planes),
    half = new Uint16Array(planes.byteLength / 2);
  if (half.length !== 65 ** 3 * 4) throw Error("AgX LUT length mismatch");
  for (let i = 0; i < half.length; i++)
    half[i] =
      encoded[i] + (encoded[i + half.length] << 8) + (i < 4 ? 0 : half[i - 4]);
  const lut = new T.Data3DTexture(half, 65, 65, 65);
  lut.type = T.HalfFloatType;
  lut.format = T.RGBAFormat;
  lut.minFilter = lut.magFilter = T.LinearFilter;
  lut.needsUpdate = true;
  const fields = new Map<string, T.DataTexture>();
  const names = Object.keys(layout.tiles);
  if (!first) {
    await Promise.all(
      names.map(async (name) =>
        fields.set(name, await loadField(delivery!, name)),
      ),
    );
  } else {
    const canvas = new OffscreenCanvas(1024, 512);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const table = Uint16Array.from({ length: 256 }, (_, i) =>
      T.DataUtils.toHalfFloat((2 ** (i / 15) - 1) / 128),
    );
    for (const name of names) {
      const [x, y, w, h] = layout.tiles[name];
      const width = name.startsWith("probe-") ? 1024 : 512;
      ctx.drawImage(first, x, y, w, h, 0, 0, width, 512);
      const pixels = ctx.getImageData(0, 0, width, 512).data;
      const buffer = new Uint16Array(pixels.length);
      for (let j = 0; j < buffer.length; j += 4) {
        buffer[j] = table[pixels[j]];
        buffer[j + 1] = table[pixels[j + 1]];
        buffer[j + 2] = table[pixels[j + 2]];
        buffer[j + 3] = 0x3c00;
      }
      const map = new T.DataTexture(
        buffer,
        width,
        512,
        T.RGBAFormat,
        T.HalfFloatType,
      );
      map.colorSpace = T.LinearSRGBColorSpace;
      map.minFilter = map.magFilter = T.LinearFilter;
      map.needsUpdate = true;
      fields.set(name, map);
    }
    first.close();
  }
  return { layout, fields, source, lut };
}
export const pendingResources = delivery ? initial() : null;
async function patchImages(tier: Tier) {
  const buffer = await binary(tier + ".patch");
  const size = new DataView(buffer).getUint32(0, true);
  const records: [number, string, number][] = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, size)),
  );
  let at = 4 + size;
  const pending = records.map(async ([idx, type, n]) => {
    const blob = new Blob([new Uint8Array(buffer, at, n)], { type });
    at += n;
    return [
      "delivery-" + idx,
      await createImageBitmap(blob, {
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      }),
    ] as const;
  });
  if (
    at !== buffer.byteLength ||
    new Set(records.map(([i]) => i)).size !== records.length
  )
    throw Error("Malformed texture patch");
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
    ["gi", atlas, gi],
    ["sky", sky, light],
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
  for (const { staged } of [...groups.values()].sort(
    (a, b) => pixels(b.staged) - pixels(a.staged),
  )) {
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
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader:
      "uniform sampler2D src;void main(){gl_FragColor=texelFetch(src,ivec2(gl_FragCoord.xy),0);}",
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
export function trackDelivery(
  renderer: T.WebGLRenderer,
  model: T.Group,
  table: T.Material,
  art: Map<string, T.WebGLRenderTarget>,
  atlas: T.DataTexture,
  sky: T.DataTexture,
  force: () => void,
  pack: (r: T.WebGLRenderer, map: Map<string, T.WebGLRenderTarget>) => void,
) {
  if (!delivery) return;
  const tier = delivery;
  Object.assign(audit, {
    readyMs: 0,
    hdMs: 0,
    error: "",
    downloadStart: 0,
    assetsMs: 0,
    commitMs: 0,
    commitCPU: 0,
    upgraded: 0,
    previewFrames: 0,
    swaps: 0,
  });
  let disposed = false,
    hd = direct;
  const stage = new Map<string, T.WebGLRenderTarget>();
  table.addEventListener("dispose", () => {
    disposed = true;
  });
  const onAdded = () => {
    const scene = model.parent as T.Scene;
    const prev = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      prev.apply(scene, args);
      if (disposed || renderer.getRenderTarget() !== null) return;
      if (!audit.readyMs) {
        audit.readyMs = performance.now();
        if (!direct)
          void upgrade().catch((e) => {
            if (!disposed) audit.error = String(e);
          });
      }
      if (!hd) audit.previewFrames++;
      if (hd && !audit.hdMs) audit.hdMs = performance.now();
    };
    model.addEventListener("removed", () => {
      disposed = true;
      scene.onAfterRender = prev;
    });
  };
  model.addEventListener("added", onAdded);
  async function upgrade() {
    // Let the first real frame reach the compositor even on a warm cache.
    await nextFrame();
    await nextFrame();
    if (disposed) return;
    audit.downloadStart = performance.now();
    const ids = Array.from(art.keys()).filter((id) => id !== "faces");
    const generator = new T.PMREMGenerator(renderer);
    let bitmaps: Map<string, ImageBitmap> | undefined;
    let uploads: ReturnType<typeof prepareUploads> | undefined;
    try {
      const [images, gi, light, fields] = await Promise.all([
        patchImages(tier),
        loadField(tier, "indirect"),
        loadField(tier, "sky"),
        Promise.all(ids.map((id) => loadField(tier, "probe-" + id))),
      ]);
      bitmaps = images;
      audit.assetsMs = performance.now();
      const textures = new Set<T.Texture>();
      model.traverse((o) => {
        if (o instanceof T.Mesh)
          for (const t of Object.values(o.material))
            if (t instanceof T.Texture && t.name.startsWith("delivery-"))
              textures.add(t);
      });
      const matched = new Set([...textures].map((t) => t.name));
      if (
        matched.size !== images.size ||
        [...matched].some((name) => !images.has(name))
      )
        throw Error(
          "Unbound texture patch: " +
            [...images.keys()].filter((name) => !matched.has(name)).join(","),
        );
      uploads = prepareUploads(
        textures,
        images,
        atlas,
        sky,
        gi,
        light,
        ids.length,
      );
      // Prepare filtered reflections outside the live targets. No partially
      // updated field can be sampled by a moving part during this phase.
      for (const [i, id] of ids.entries()) {
        await nextFrame();
        if (disposed) return;
        if (!query.has("burst"))
          for (const t of uploads.batches[i].items) renderer.initTexture(t);
        const field = fields[i];
        field.mapping = T.EquirectangularReflectionMapping;
        const target = generator.fromEquirectangular(field);
        field.dispose();
        stage.set(id, target);
      }
      pack(renderer, stage);
      for (const [id, a] of stage) {
        const b = art.get(id);
        if (!b || b.width !== a.width || b.height !== a.height)
          throw Error("Incompatible reflection field " + id);
      }
      await nextFrame();
      if (disposed) return;
      audit.commitMs = performance.now();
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
      audit.upgraded = textures.size;
      audit.swaps++;
      hd = true;
      force();
      renderer.shadowMap.needsUpdate = true;
      model.dispatchEvent({ type: "deliverychange" } as never);
      audit.commitCPU = performance.now() - audit.commitMs;
    } finally {
      if (!hd) bitmaps?.forEach((b) => b.close());
      uploads?.groups.forEach(({ staged }) => staged.dispose());
      generator.dispose();
      stage.forEach((t) => t.dispose());
      stage.clear();
    }
  }
}
