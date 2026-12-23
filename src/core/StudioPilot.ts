import { fixedView } from './FixedView';
import * as T from 'three';
import type { StudioProfile } from './types';

export type StudioQuality = 'classroom' | 'detail';

// At 1920×1080, motion and rest have the same pixel grid. On a Retina display
// the default uses spare pixels up to the classroom budget. The detail preset
// also allows supersampling on 1× displays, up to a 1440p budget.
export function studioPixelRatio(width: number, height: number, device: number, quality: StudioQuality) {
  const detail = quality === 'detail';
  const lines = detail ? 1440 : 1080;
  const ceiling = Math.sqrt(lines * lines * 16 / 9 / (width * height));
  return Math.min(detail ? Math.max(device, 4 / 3) : device, Math.max(1, ceiling));
}

// A single unlit background draw. Intersect the view ray with the actual
// tabletop so the baked contact mask stays registered through orbit and PIP.
function backdrop(ground: T.Texture) {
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
        vec2 p = cameraPosition.xz + ray.xz * ((-.0036 - cameraPosition.y) / min(-.0001,ray.y));
        float ao = 1. - texture2D(ground, vec2(p.x,-p.y) / .38 + .5).r;
        gl_FragColor = vec4(sky - vec3(.42,.36,.32)*strength*ao, 1.);
      }`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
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
  m.forceSinglePass = true;
}

export function createStudioPilot(
  renderer: T.WebGLRenderer,
  id: string,
  model: T.Group,
  dynamicRoots: (T.Object3D | null)[],
  environment: T.Texture,
  refresh: () => void,
): StudioProfile {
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
    o.castShadow = o.castShadow && !excluded.has(o) && !o.receiveShadow;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (seen.has(m) || !(m instanceof T.MeshStandardMaterial)) continue;
      seen.add(m);
      finish(m, environment);
    }
  });

  let ready = false, disposed = false;
  const file = id === 'electric-bell' ? 'electric-bell/ground-ao.png' : id + '-ground.png';
  const ground = new T.TextureLoader().load('./models/' + file, () => {
    if (disposed) return;
    ready = true;
    refresh();
  });
  const sky = backdrop(ground);
  lights.add(sky);
  const cache = id === 'electric-bell' ? fixedView(renderer, model, excluded, lights, sky) : null;
  let physical = false;
  return {
    lights,
    background: new T.Color(0xe5f5ff),
    environmentIntensity: 0,
    toneMapping: T.LinearToneMapping,
    exposure: .88,
    shadowMapType: T.VSMShadowMap,
    renderFull: cache ? (scene, camera, inset) => cache.draw(scene, camera, inset, physical) : undefined,
    beforeDraw(morph) {
      physical = ready && morph === 0;
      sky.material.uniforms.strength.value = ready ? 1 - T.MathUtils.smoothstep(morph, .08, .68) : 0;
    },
    dispose() {
      disposed = true;
      cache?.dispose();
      ground.dispose();
      sky.geometry.dispose();
      sky.material.dispose();
    },
  };
}
