import * as T from 'three';

type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Entry = [string, number, number];

/** Per-corner charts and the sum of Cycles indirect + occluded sky diffuse.
 * Directional light, cast shadows, moving objects and specular stay live.
 * Delay GPU allocation until the host has checked the current mount. */
export async function loadBounce(id: string) {
  const response = await fetch('./models/' + id + '-light.bin');
  if (!response.ok) throw Error('Missing light field for ' + id);
  const data = await response.arrayBuffer();
  const size = new DataView(data).getUint32(0, true);
  const entries: Entry[] = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
  const charts = new Map<string, { uv: Uint16Array; signature: number }>();
  let at = 4 + size + (size % 2);
  for (const [name, count, signature] of entries) {
    if (charts.has(name) || !Number.isSafeInteger(count) || count <= 0)
      throw Error('Invalid chart ' + name);
    charts.set(name, { uv: new Uint16Array(data, at, count * 2), signature });
    at += count * 4;
  }
  const image = await createImageBitmap(new Blob([data.slice(at)], { type: 'image/webp' }), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  return { charts, image };
}

export function attachBounce(
  model: T.Group,
  moving: Set<Surface>,
  field: Awaited<ReturnType<typeof loadBounce>>,
) {
  const targets = new Map<Surface, Uint16Array>();
  // Reject the entire transfer on stale or mismatched GLBs. A different
  // index rotation alone would misplace the shadows even with equal counts.
  for (const [name, { uv, signature }] of field.charts) {
    const mesh = model.getObjectByName(name) as Surface | undefined;
    const index = mesh?.geometry?.index;
    if (!mesh?.isMesh || moving.has(mesh) || !index || index.count * 2 !== uv.length)
      throw Error('Unexpected static receiver ' + name);
    let check = 0;
    for (const x of index.array) check = (Math.imul(check, 31) + x) | 0;
    if (check !== signature) throw Error('Light field topology mismatch ' + name);
    targets.set(mesh, uv);
  }
  const atlas = new T.Texture(field.image);
  atlas.flipY = false;
  atlas.channel = 1;
  atlas.generateMipmaps = false;
  atlas.minFilter = atlas.magFilter = T.LinearFilter;
  atlas.needsUpdate = true;
  atlas.addEventListener('dispose', () => field.image.close());
  const old = new Set<T.BufferGeometry>();
  for (const [mesh, uv] of targets) {
    old.add(mesh.geometry);
    mesh.geometry = mesh.geometry.toNonIndexed();
    mesh.geometry.setAttribute('uv1', new T.BufferAttribute(uv, 2, true));
    mesh.material.lightMap = atlas;
    mesh.material.lightMapIntensity = Math.PI;
    mesh.material.needsUpdate = true;
  }
  model.traverse((o) => {
    if (o instanceof T.Mesh) old.delete(o.geometry);
  });
  for (const g of old) g.dispose();
  return targets.size;
}

export function bounceLighting(shader: string) {
  const maps = T.ShaderChunk.lights_fragment_maps
    .replace(
      'irradiance += lightMapIrradiance;',
      'irradiance += instrumentMix * (exp2(lightMapTexel.rgb * (255.0/32.0))-1.) * (lightMapIntensity/64.);',
    )
    .replace(
      'iblIrradiance += getIBLIrradiance( geometryNormal );',
      'iblIrradiance += (1. - instrumentMix) * getIBLIrradiance(geometryNormal);',
    );
  // The sky and bounce bakes already include the visibility term. Match the
  // bell's diffuse convention while preserving AO for local specular.
  const ao = T.ShaderChunk.aomap_fragment.replace(
    'reflectedLight.indirectDiffuse *= ambientOcclusion;',
    'reflectedLight.indirectDiffuse *= mix(ambientOcclusion,1.,instrumentMix);',
  );
  shader = shader.replace('#include <aomap_fragment>', ao);
  return 'uniform float instrumentMix;\n' + shader.replace('#include <lights_fragment_maps>', maps);
}
