// Inverse of delivery-fields.mjs, using the same row order as EXRLoader r170.
// No image-space mipmaps. PMREM is generated from linear radiance at runtime.
import * as T from "three";

type Tier = "quality" | "compact";
const base =
  "/assets/experiments/electric-bell/build/rendering-spike/delivery/";
const fields = new Map<string, Promise<T.DataTexture>>();
// Re-entry needs only the small WebPs after PMREM has consumed a probe.
const compressed = new Map<string, Blob>();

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

async function unpack(url: string, high: boolean, probe: boolean) {
  let blob = compressed.get(url);
  if (!blob) {
    const response = await fetch(url);
    if (!response.ok) throw Error("Missing field " + url);
    blob = await response.blob();
  }
  const image = await createImageBitmap(blob, {
    imageOrientation: "none",
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const { width, height } = image;
  const surface = document.createElement("canvas");
  let channels: Uint8ClampedArray;
  try {
    if (width !== (probe ? 1024 : 2048) || height !== (probe ? 512 : 2048))
      throw Error("Wrong field dimensions " + url);
    surface.width = width;
    surface.height = height;
    const ctx = surface.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error("Cannot read lighting data");
    ctx.drawImage(image, 0, 0);
    channels = ctx.getImageData(0, 0, width, height).data;
  } finally {
    image.close();
    surface.width = surface.height = 0;
  }
  const lut = probe ? reflection : diffuse;
  const pixels = new Uint16Array(channels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    if (high) {
      // Y=(R+2G+B)/4. WebP losslessly transports the three integer codes.
      const cr = channels[i] - 128,
        cb = channels[i + 2] - 128;
      const y = 768 + 4 * channels[i + 1];
      pixels[i] = lut[y + 6 * cr];
      pixels[i + 1] = lut[y - 3 * (cr + cb)];
      pixels[i + 2] = lut[y + 6 * cb];
    } else {
      pixels[i] = lut[768 + 4 * channels[i]];
      pixels[i + 1] = lut[768 + 4 * channels[i + 1]];
      pixels[i + 2] = lut[768 + 4 * channels[i + 2]];
    }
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
  compressed.set(url, blob);
  function release() {
    map.removeEventListener("dispose", release);
    fields.delete(url);
  }
  map.addEventListener("dispose", release);
  return map;
}

export async function loadField(
  tier: Tier,
  name: string,
): Promise<T.DataTexture> {
  if (!/^(indirect|sky|probe-[a-zA-Z0-9]+)$/.test(name))
    throw Error("Unknown lighting field " + name);
  const url = base + tier + "/" + name + ".webp";
  let pending = fields.get(url);
  if (!pending) {
    pending = unpack(url, tier === "quality", name.startsWith("probe-"));
    fields.set(url, pending);
    pending.catch(() => fields.delete(url));
  }
  return pending;
}
