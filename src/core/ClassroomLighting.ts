import * as T from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

// One immutable copy per page. An unsuccessful request can be retried when
// the next experiment mounts. Never dispose these through a model material.
function shared<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    }));
}

export const loadSky = shared(async () => {
  const sky = await new RGBELoader().loadAsync('./env/studio.hdr');
  sky.mapping = T.EquirectangularReflectionMapping;
  return sky;
});

export const loadPaper = shared(async () => {
  const paper = await new T.TextureLoader().loadAsync('./env/paper.webp');
  paper.colorSpace = T.SRGBColorSpace;
  paper.repeat.setScalar(1.8 / 0.66);
  paper.offset.setScalar((1 - paper.repeat.x) / 2);
  return paper;
});

export const loadAgx = shared(async () => {
  const response = await fetch('./env/agx.bin');
  if (!response.ok) throw Error('Missing AgX lookup table');
  const encoded = new Uint8Array(await response.arrayBuffer());
  const half = new Uint16Array(65 ** 3 * 4);
  if (encoded.length !== 2 * half.length) throw Error('AgX table length mismatch');
  // The distribution format separates the high and low bytes of RGBA deltas.
  for (let i = 0; i < half.length; i++)
    half[i] = encoded[i] + (encoded[i + half.length] << 8) + (i < 4 ? 0 : half[i - 4]);
  const lut = new T.Data3DTexture(half, 65, 65, 65);
  lut.type = T.HalfFloatType;
  lut.format = T.RGBAFormat;
  lut.minFilter = lut.magFilter = T.LinearFilter;
  lut.needsUpdate = true;
  return lut;
});

export function matchColor(m: T.Material, lut: T.Data3DTexture) {
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  const plate = m.name.startsWith('engraved_brass');
  m.customProgramCacheKey = () => key + '-blender-agx' + (plate ? '-satin' : '');
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.displayTransform = { value: lut };
    if (plate) {
      // Follow the satin brushing on all four plaques. Smooth the high
      // frequencies away at a distance and leave the etched text intact.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        `
        #include <metalnessmap_fragment>
        #ifdef USE_MAP
          vec2 p=vMapUv*vec2(55.,15.);
          float y=p.y*17.;
          float grain=sin(y+.42*sin(p.x*.33))*.45+sin(y*2.79+.22*p.x)*.23;
          grain*=1.-smoothstep(.38,2.6,fwidth(y));
          float patina=sin(.86*p.x+sin(p.y*1.3))*sin(p.y*.94+p.x*.29);
          float exposed=smoothstep(.5,.85,metalnessFactor);
          roughnessFactor=clamp(roughnessFactor+exposed*(.041+.029*patina+.063*grain),.12,1.);
          diffuseColor.rgb*=1.-exposed*(.046+.033*patina+.054*grain);
        #endif
      `,
      );
    }
    s.fragmentShader =
      'uniform highp sampler3D displayTransform;\n' +
      s.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        `
      #ifdef TONE_MAPPING
        vec3 c=clamp(log2(1.+4096.*max(vec3(0.),gl_FragColor.rgb*toneMappingExposure))/20.,0.,1.);
        gl_FragColor.rgb=sRGBTransferEOTF(texture(displayTransform,(64.*c+.5)/65.)).rgb;
      #endif
    `,
      );
  };
  m.needsUpdate = true;
}
// Sample the two finite suns with a deterministic equal-area spiral on the
// spherical cap. This changes the lighting integral, never the material maps.
export function diskLights(shader: string, samples: 16 | 96 = 16, motion?: number, single = false) {
  const physical = T.ShaderChunk.lights_physical_pars_fragment;
  const start = physical.indexOf('float dotNL =', physical.indexOf('void RE_Direct_Physical('));
  const end = physical.indexOf('\n}', start);
  if (start < 0 || end <= start) throw Error('Check r170 direct lighting');
  const integral = (samples: number) => `
    vec3 front=directLight.direction;
    vec3 side=normalize(cross(front,abs(front.z)<.96?vec3(0.,0.,1.):vec3(0.,1.,0.)));
    vec3 top=cross(front,side);
    vec2 ray=vec2(1.,0.);
    const int count=${samples};
    float chord=1.-inversesqrt(1.+.19*.19);
    vec3 flux=directLight.color/(float(count)*(1.-.5*chord));
    for(int stepIndex=0;stepIndex<count;stepIndex++){
      float z=1.-chord*((float(stepIndex)+.5)/float(count));
      vec3 wi=front*z+sqrt(1.-z*z)*(side*ray.x+top*ray.y);
      ray=mat2(-.7373689,.6754903,-.6754903,-.7373689)*ray;
      vec3 power=flux*saturate(dot(geometryNormal,wi));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect+=flux*saturate(dot(geometryClearcoatNormal,wi))*BRDF_GGX_Clearcoat(wi,geometryViewDir,geometryClearcoatNormal,material);
      #endif
      reflectedLight.directSpecular+=power*BRDF_GGX(wi,geometryViewDir,geometryNormal,material);
      reflectedLight.directDiffuse+=power*BRDF_Lambert(material.diffuseColor);
    }`;
  const sun =
    physical.slice(0, start) +
    (motion == null
      ? integral(samples)
      : 'if(bellSunSteps==16){' +
        integral(16) +
        (single ? '}else if(bellSunSteps==1){' + physical.slice(start, end) : '') +
        '}else if(bellSunSteps==3){' +
        (motion === 1 ? physical.slice(start, end) : integral(3)) +
        '}else{' +
        (motion === 1 ? physical.slice(start, end) : integral(motion)) +
        '}') +
    physical.slice(end);
  return shader.replace('#include <lights_physical_pars_fragment>', sun);
}

// Only the broad, nearly horizontal receivers use the contact-hardening filter.
// Three r170 stores orthographic shadow depth in packed RGBA. Compute the depth
// gradient on the receiver to avoid self-shadowing from the wide sample footprint.
const filter = (adaptive: boolean) => /* glsl */ `
  ${adaptive ? 'int searchCount = bellShadowSteps;' : 'const int searchCount = 16;'}
  ${adaptive ? 'int' : 'const int'} filterCount = 3 * searchCount;
  vec2 dx = dFdx(shadowCoord.xy), dy = dFdy(shadowCoord.xy);
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 grad = vec2(0.);
  if (abs(det) > 1.e-14) {
    grad = (vec2(dy.y, -dy.x) * dFdx(shadowCoord.z)
          + vec2(-dx.y, dx.x) * dFdy(shadowCoord.z)) / det;
  }
  // Same dimensions as the directional light's orthographic camera, in metres.
  const vec2 invSpan = vec2(1. / .34, 1. / .32);
  const float depthRange = .85;
  float angle = 6.283185 * fract(52.982 * fract(dot(floor(shadowCoord.xy * shadowMapSize),
                                                     vec2(.06711056, .00583715))));
  vec2 ray = vec2(cos(angle), sin(angle));
  const mat2 turn = mat2(-.7373689, .6754903, -.6754903, -.7373689);
  float blockerSum = 0.;
  float blockers = 0.;
  for (int i = 0; i < searchCount; i++) {
    vec2 offset = invSpan * .006 * sqrt(float(i) / float(searchCount)) * ray;
    float z = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + offset));
    float dz = (shadowCoord.z + dot(grad, offset) - z) * depthRange;
    if (dz > .00005) { blockerSum += dz; blockers += 1.; }
    ray = turn * ray;
  }
  if (blockers > 0.) {
    float radius = clamp(.19 * blockerSum / blockers, .00032, .008);
    float lit = 0.;
    for (int j = 0; j < filterCount; j++) {
      vec2 offset = invSpan * radius * sqrt((float(j) + .5) / float(filterCount)) * ray;
      lit += texture2DCompare(shadowMap, shadowCoord.xy + offset,
                              shadowCoord.z + dot(grad, offset));
      ray = turn * ray;
    }
    shadow = lit / float(filterCount);
  }
`;

export function softenReceiver(material: T.Material, steps?: T.IUniform<number>) {
  const chunk = T.ShaderChunk.shadowmap_pars_fragment;
  const a = chunk.indexOf('#if defined( SHADOWMAP_TYPE_PCF )', chunk.indexOf('float getShadow('));
  const b = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', a);
  if (a < 0 || b < 0) throw new Error('Unsupported directional shadow shader');
  const soft = chunk.slice(0, a) + '#if defined( SHADOWMAP_TYPE_PCF )\n' + filter(!!steps) + chunk.slice(b);
  // A kit may already have installed a surface effect (e.g. the beaker rim).
  // Compose the shadow filter with it and keep that shader variant distinct.
  const previous = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    if (steps) {
      shader.uniforms.bellShadowSteps = steps;
      shader.fragmentShader = 'uniform int bellShadowSteps;\n' + shader.fragmentShader;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', soft);
  };
  material.customProgramCacheKey = () => key + '-classroom-orthographic-pcss-r170' + (steps ? '-adaptive' : '');
  material.needsUpdate = true;
}

// One surface response for the same pieces in all four experiments.
export function tuneMaterials(model: T.Group) {
  const done = new Set<T.Material>();
  model.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    const m = o.material as T.MeshPhysicalMaterial;
    if (done.has(m)) return;
    done.add(m);
    if (m.map && /battery_|engraved_brass|walnut_wood|pole_.*_enamel/.test(m.name)) {
      m.map.anisotropy = 8;
      m.map.needsUpdate = true;
    }
    switch (m.name.split('.')[0]) {
      case 'polished_brass':
        m.anisotropy = 0.045;
        m.roughness = 0.94;
        break;
      case 'enameled_copper':
        m.clearcoatRoughnessMap = m.roughnessMap;
        m.clearcoatRoughness = 0.8;
        m.clearcoat = 0.48;
        break;
      case 'walnut_wood':
        m.aoMapIntensity = 1.23;
        m.clearcoat = 0.14;
        m.clearcoatRoughness = 0.42;
        break;
    }
  });
}
