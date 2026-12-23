import { studioPresentation } from './StudioPresentation';
import { fixedView } from './FixedView';
import * as T from 'three';
import type { StudioProfile } from './types';

// Motion, rest and both test arms use the same pixel grid.
export function studioPixelRatio(width: number, height: number, device: number) {
  const ceiling = Math.sqrt(1920 * 1080 / (width * height));
  return Math.min(device, Math.max(1, ceiling));
}

// A single unlit background draw. Intersect the view ray with the actual
// tabletop so the baked contact mask stays registered through orbit and PIP.
function backdrop(ground: T.Texture, efficient: boolean) {
  // Outside the 380 mm baked footprint a grazing ray can select the
  // coarsest (non-white) mip level, painting a dark band above the horizon.
  const contact = `
        vec2 p = cameraPosition.xz + ray.xz * ((-.0036 - cameraPosition.y) / min(-.0001,ray.y));
        float ao = 1. - texture2D(ground, vec2(p.x,-p.y) / .38 + .5).r;
        ao *= step(ray.y, -.0001) * (1. - smoothstep(.185,.19,max(abs(p.x),abs(p.y))));
      `;
  const material = new T.ShaderMaterial({
    depthWrite: false,
    toneMapped: false,
    uniforms: { ground: { value: ground }, strength: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 ray;
      varying float height;
      void main() {
        height = uv.y;
        vec2 xy = uv * 2. - 1. + projectionMatrix[2].xy;
        vec3 eye = vec3(xy.x / projectionMatrix[0][0], xy.y / projectionMatrix[1][1], -1.);
        ray = eye * mat3(viewMatrix);
        gl_Position = vec4(uv * 2. - 1., 1., 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 ray;
      varying float height;
      uniform sampler2D ground;
      uniform float strength;
      void main() {
        vec3 sky = mix(vec3(.91,.966,.986), vec3(.966,.991,1.), smoothstep(0.,.4,height));
        sky = mix(sky, vec3(.741,.887,.977), smoothstep(.27,1.,height));
        ${contact}
        gl_FragColor = vec4(sky - vec3(.42,.36,.32)*strength*ao, 1.);
      }`,
  });
  // Interpolate the vertical gradient per strip. Keep the original
  // ray clamp and derivatives at grazing angles for ground mask LOD.
  if (efficient) {
    material.vertexShader = `
      varying vec3 tint;
      varying vec3 ray;
      void main() {
        tint = mix(vec3(.91,.966,.986), vec3(.966,.991,1.), smoothstep(0.,.4,uv.y));
        tint = mix(tint, vec3(.741,.887,.977), smoothstep(.27,1.,uv.y));
        vec2 xy = position.xy + projectionMatrix[2].xy;
        ray = vec3(xy.x / projectionMatrix[0][0], xy.y / projectionMatrix[1][1], -1.) * mat3(viewMatrix);
        gl_Position = vec4(position.xy,1.,1.);
      }`;
    material.fragmentShader = `
      varying vec3 tint;
      varying vec3 ray;
      uniform sampler2D ground;
      uniform float strength;
      void main() {
        ${contact}
        gl_FragColor = vec4(tint - vec3(.42,.36,.32)*strength*ao, 1.);
      }`;
  }
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2, 1, efficient ? 64 : 1), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}

// Retain glTF PBR maps and emissive/opacity bindings. Only metal needs a
// prefiltered environment. Paper, wood and enamel use direct + sky light.
function finish(m: T.MeshStandardMaterial, environment: T.Texture) {
  if (m.map && /card|strip|battery_|engraved|load_value|enamel/.test(m.name)) {
    m.map.anisotropy = 4;
    m.map.needsUpdate = true;
  }
  if (m instanceof T.MeshPhysicalMaterial) m.clearcoat = 0;
  if (/brass|steel|copper|chrome|iron|nickel|bronze|silver|jumper/.test(m.name)) {
    m.envMap = environment;
    m.envMapIntensity = 1.8;
    m.envMapRotation.set(.16, .75, -.2);
  }
  if (m.name.startsWith('walnut_wood')) {
    m.color.multiply(new T.Color().setRGB(1.02, 1.08, 1.18));
    m.normalScale.multiplyScalar(.55);
  }
  // Keep dark engraved text distinct even when no light panel reflects
  // toward the observer. These finishes use a slightly more diffuse lobe.
  if (m.name.startsWith('engraved_brass')) m.metalness *= .62;
  if (m.name.startsWith('machined_brass')) m.metalness *= .84;
  if (m.name.startsWith('polished_brass')) m.envMapIntensity = 1.45;
  if (m.name.startsWith('enameled_copper')) m.color.multiplyScalar(1.5);
  // A low-opacity glass wall disappears against the light sky in the
  // absence of studio reflections. Keep the normal view transparent for
  // reading liquid levels and give the curved rims a grazing-angle tint.
  if (/^clear_polycarbonate_(jars|tubes)$|^clear_windows$/.test(m.name)) {
    m.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float rim = pow(1. - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.);
        outgoingLight = mix(outgoingLight, vec3(.075,.21,.31), .32 + .58 * rim);
        diffuseColor.a = min(.74, diffuseColor.a * (1. + rim * 8.));
        #include <opaque_fragment>
      `);
    };
  }
  m.forceSinglePass = true;
}

// The GLBs pack occlusion, roughness and metalness into one linear RGB
// image. GLTFLoader can clone a Texture for each KHR_texture_transform.
// Only share a lookup when the source, sampler and UV transforms agree.
function sharePackedSample(m: T.MeshStandardMaterial) {
  const t = m.roughnessMap;
  if (!t || !m.metalnessMap || !m.aoMap) return;
  t.updateMatrix();
  for (const other of [m.metalnessMap, m.aoMap]) {
    other.updateMatrix();
    if (t.source !== other.source || t.channel !== other.channel || !t.matrix.equals(other.matrix) ||
        t.wrapS !== other.wrapS || t.wrapT !== other.wrapT || t.colorSpace !== other.colorSpace ||
        t.magFilter !== other.magFilter || t.minFilter !== other.minFilter || t.anisotropy !== other.anisotropy) return;
  }
  const chunks = T.ShaderChunk;
  const metal = 'texture2D( metalnessMap, vMetalnessMapUv )';
  const ao = 'texture2D( aoMap, vAoMapUv )';
  if (!chunks.metalnessmap_fragment.includes(metal) || !chunks.aomap_fragment.includes(ao) ||
      !chunks.roughnessmap_fragment.includes('vec4 texelRoughness')) return;
  const previous = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + '-studio-orm';
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', chunks.metalnessmap_fragment.replace(metal, 'texelRoughness'))
      .replace('#include <aomap_fragment>', chunks.aomap_fragment.replace(ao, 'texelRoughness'));
  };
}

export function createStudioPilot(
  renderer: T.WebGLRenderer,
  id: string,
  model: T.Group,
  dynamicRoots: (T.Object3D | null)[],
  environment: T.Texture,
  refresh: () => void,
  mode: 'standard' | 'optimized' | 'adaptive' | 'efficient' = 'standard',
): StudioProfile {
  const optimized = mode !== 'standard';
  const efficient = mode === 'efficient';
  const lights = new T.Group();
  const key = new T.DirectionalLight(0xfffcf9, 2.45);
  key.position.set(-.14, .68, .12);
  key.castShadow = true;
  const { shadow } = key;
  shadow.mapSize.setScalar(1024);
  Object.assign(shadow.camera, {
    left: -.18, right: .18, top: .15, bottom: -.15, near: .4, far: 1,
  });
  shadow.camera.updateProjectionMatrix();
  shadow.normalBias = .00045;
  shadow.bias = -.00035;
  shadow.radius = 8;
  shadow.blurSamples = 12;
  // Only the fixed apparatus casts onto the board. A soft variance map is
  // generated once, independent of camera, switch, pointer and rotor motion.
  shadow.autoUpdate = false;
  shadow.needsUpdate = true;
  lights.add(key, new T.HemisphereLight(0xf5faff, 0xfff3e8, 1.75));

  const excluded = new Set<T.Object3D>();
  for (const root of dynamicRoots) root?.traverse(o => excluded.add(o));
  for (const root of model.children) {
    if (root.name.startsWith('schem')) root.traverse(o => excluded.add(o));
  }
  const seen = new Set<T.Material>();
  model.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    o.receiveShadow = o.name === 'base_board';
    // Rasterize the large wooden board behind the apparatus last.
    if (optimized && o.receiveShadow) o.renderOrder = 5;
    o.castShadow = o.castShadow && !excluded.has(o) && !o.receiveShadow;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (seen.has(m) || !(m instanceof T.MeshStandardMaterial)) continue;
      seen.add(m);
      finish(m, environment);
      if (optimized) sharePackedSample(m);
      // Only closed, opaque CAD surfaces. Preserve
      // both sides for thin panes, symbols and the original VSM depth pass.
      if (optimized && m.side === T.DoubleSide && !m.transparent && !m.name.startsWith('schematic')) {
        m.shadowSide = T.DoubleSide;
        m.side = T.FrontSide;
      }
    }
  });

  let ready = false, disposed = false;
  const file = id === 'electric-bell' ? 'electric-bell/ground-ao.png' : id + '-ground.png';
  const ground = new T.TextureLoader().load('./models/' + file, () => {
    if (disposed) return;
    ready = true;
    refresh();
  });
  const sky = backdrop(ground, efficient);
  lights.add(sky);
  // Rigid switches and the contact screw can be stationary for thousands of
  // frames. Keep them out of baked shadows, but track their pose in the cache.
  if (optimized) for (const root of dynamicRoots) {
    if (root && (root.name === 'contact_screw' || root.name === 'switch_lever')) {
      root.traverse(o => excluded.delete(o));
    }
  }
  const presentation = efficient ? studioPresentation(renderer, model, lights, key) : null;
  const cache = optimized || id === 'electric-bell'
    ? fixedView(renderer, model, excluded, lights, sky, optimized, mode === 'adaptive' || efficient, presentation) : null;
  let physical = false, moving = false;
  return {
    invalidateLayout() {
      shadow.needsUpdate = true;
      cache?.invalidate();
    },
    get cacheState() { return cache?.state ?? 'off'; },
    lights,
    background: new T.Color(0xe5f5ff),
    environmentIntensity: 0,
    toneMapping: T.LinearToneMapping,
    exposure: .88,
    shadowMapType: T.VSMShadowMap,
    // A single redraw on load, hover or pause should not allocate or rebuild
    // an MSAA snapshot. The final resting frame uses the full render path.
    applyQuality(isMoving) { moving = isMoving; },
    renderFull: cache ? (scene, camera, inset) => cache.draw(scene, camera, inset, physical && (!optimized || moving)) : undefined,
    beforeDraw(morph, _invalidate, boardVisibility = 1) {
      // Internal meter cutaways and the engine tour replace the bench.
      // A pending layout shadow must see all the new leads (layer 0)
      // before the renderer switches to the fixed-only capture layer.
      physical = ready && morph === 0 && boardVisibility === 1 && model.visible && !shadow.needsUpdate;
      sky.material.uniforms.strength.value = ready ? boardVisibility * (1 - T.MathUtils.smoothstep(morph, .08, .68)) : 0;
    },
    dispose() {
      disposed = true;
      presentation?.dispose();
      cache?.dispose();
      ground.dispose();
      sky.geometry.dispose();
      sky.material.dispose();
    },
  };
}
