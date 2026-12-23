import * as T from 'three';
import { diskLights, matchColor, softenReceiver } from '../../../core/ClassroomLighting';
import { type BellAssets, upgrade } from './assets';
import { orientBrass, diskOcclusion } from './brass';
import { liveReflections, type LiveSet } from './live';
import { rig } from '../../../core/ClassroomRig';
import { traced, opticalShader, windingRay, windingVisibility, flangeEnvironment, packFaces } from './optics';
type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Parameters = {
  sky: T.DataTexture;
  lut: T.Data3DTexture;
  fastMotion: T.IUniform<boolean>;
  directSteps: T.IUniform<number>;
  reflectionSteps: T.IUniform<number>;
};

const dynamicNames = [
  'bell_dome',
  'contact_screw001',
  'armature_bar',
  'armature_rivets',
  'contact_leaf_strip',
  'contact_pad',
  'hammer_ball',
  'hammer_rod',
  'spring_strip',
  'switch_blade',
  'switch_handle',
];

export function installLighting(
  renderer: T.WebGLRenderer,
  model: T.Group,
  lights: T.Group,
  table: T.MeshStandardMaterial,
  environment: T.Texture,
  assets: BellAssets,
  signal: AbortSignal,
  onComplete: (ready: boolean) => void,
) {
  const { source, layout, fields, lut } = assets;
  const sky = fields.get('sky')!;
  const shadowSteps = { value: 16 };
  const opts: Parameters = {
    sky, lut, fastMotion: { value: false },
    directSteps: { value: 16 }, reflectionSteps: { value: 96 },
  };
  const names = Object.keys(source);
  const allFields = [
    ...layout.extra.probes,
    ...layout.prior.probes.filter((p) => !layout.extra.probes.some((f) => f.id === p.id)),
  ];
  const probeFor = (name: string) => allFields.find((c) => c.receivers.includes(name))?.id;
  if (names.length !== 34 || dynamicNames.some((n) => n in source))
    throw Error('Static light atlas contains a moving part or is incomplete');
  const atlas = fields.get('indirect')!;
  atlas.channel = 1;
  atlas.generateMipmaps = false;
  atlas.needsUpdate = true;
  const probes = new Map<string, T.WebGLRenderTarget>();
  const generator = new T.PMREMGenerator(renderer);
  try {
    for (const p of allFields) {
      if (dynamicNames.some((n) => !p.exclude.includes(n))) throw Error('Moving part in ' + p.id);
      const field = fields.get('probe-' + p.id)!;
      field.mapping = T.EquirectangularReflectionMapping;
      probes.set(p.id, generator.fromEquirectangular(field));
      field.dispose();
    }
    packFaces(renderer, probes);
  } finally {
    generator.dispose();
    fields.clear();
  }
  const byName = new Map<string, Mesh>();
  const fade = { value: 1 };

  for (const name of [...names, ...dynamicNames]) {
    const mesh = model.getObjectByName(name) as Mesh;
    if (!mesh?.isMesh) throw new Error('Missing mesh ' + name);
    byName.set(name, mesh);
    // Register distinct materials BEFORE StageHost creates its fade buckets.
    const mat = (mesh.material = mesh.material.clone());
    if (source[name]) {
      const original = mesh.geometry;
      if (source[name].length !== original.index!.count * 2) throw Error('UV count ' + name);
      const unrolled = original.toNonIndexed();
      unrolled.setAttribute('uv1', new T.Float32BufferAttribute(source[name], 2));
      const count = unrolled.getAttribute('position').count;
      unrolled.setIndex(
        new T.BufferAttribute(
          Uint32Array.from({ length: count }, (_, i) => i),
          1,
        ),
      );
      mesh.geometry = unrolled;
      original.dispose();
      mat.lightMap = atlas;
      mat.lightMapIntensity = Math.PI;
    }
    const id = probeFor(name);
    if (id) {
      mat.envMap = probes.get(id)!.texture;
      mat.envMapIntensity = 1;
    }

    // StageHost and the component picker clone materials before the first
    // draw. Install shader customizations on the final instances once.
    const before = mesh.onBeforeRender;
    mesh.onBeforeRender = function (...args) {
      mesh.onBeforeRender = before;
      before.apply(mesh, args);
      const final = mesh.material;
      if (name === 'bell_dome') {
        final.aoMapIntensity = 1;
        orientBrass(mesh);
      } else {
        softenReceiver(final, shadowSteps);
        if (name === 'base_board') diskOcclusion(mesh, byName.get('bell_dome')!, 0.16);
      }
      patch(final, name, id, environment, probes, fade, overlays, model, opts);
    };
  }
  softenReceiver(table, shadowSteps);
  matchColor(table, lut);
  const overlays = liveReflections(model, lights, byName, layout.prior.probes, dynamicNames, fade, opts.fastMotion);
  void upgrade(renderer, model, probes, atlas, sky, signal, layout.revision)
    .then(() => {
      if (signal.aborted) return;
      overlays.forceRefresh();
      renderer.shadowMap.needsUpdate = true;
      onComplete(true);
    })
    .catch((e) => {
      if (!signal.aborted) {
        console.warn('Bell: keeping first-frame textures', e);
        onComplete(false);
      }
    });
  return {
    applyQuality(moving: boolean, level: number, smooth: boolean) {
      const fast = smooth && moving;
      opts.fastMotion.value = fast;
      const board = byName.get('base_board')!;
      board.renderOrder = fast && !board.material.transparent ? 1 : 0;
      shadowSteps.value = fast ? (level >= 2 ? 2 : 4) : 16;
      if (fast) {
        opts.directSteps.value = level >= 3 ? 1 : 3;
        opts.reflectionSteps.value = level >= 2 ? 2 : 4;
        return;
      }
      opts.directSteps.value = moving ? (level >= 2 ? 3 : 5) : 16;
      opts.reflectionSteps.value = moving ? (level >= 2 ? 8 : 16) : 96;
    },
    dispose() {
      overlays.dispose();
      probes.forEach((p) => p.dispose());
      sky.dispose();
    },
  };
}

// Two PMREM footprints approximate a sharp central lobe and the broader
// GGX tail without the rotating speckle of sparse point sampling.
export const glossyIntegral = `
  vec3 diffuseTail=textureCubeUV(envMap,ray,min(1.,roughness*1.73)).rgb;
  localColor=mix(localColor,diffuseTail,.4);
`;
export const nearField = `
 vec3 coilRay(vec3 point,vec3 ray){
   float t=(point.x-.024)/max(.0001,-ray.x);
   vec3 hit=point+t*ray;
   float footprint=max(abs(hit.y-.027)/.012,abs(hit.z-.0125)/.019);
   float w=(1.-smoothstep(.96,1.7,footprint))*smoothstep(.4,.7,-ray.x);
   return normalize(mix(ray,normalize(hit-vec3(.079,.0288,.0141)),w));
 }
`;
function patch(
  m: T.MeshStandardMaterial,
  name: string,
  id: string | undefined,
  environment: T.Texture,
  targets: Map<string, T.WebGLRenderTarget>,
  fade: { value: number },
  overlays: LiveSet,
  model: T.Group,
  { sky, lut, directSteps, reflectionSteps, fastMotion }: Parameters,
) {
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  const right = id === 'coilL' || id === 'flangeL';
  const dynamic = overlays.forMesh.get(name);
  const dome = name === 'bell_dome';
  const version = ['bell', key, name].join('/');
  m.customProgramCacheKey = () => version;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    let declarations = 'uniform float roomMix;\n';
    s.uniforms.roomMix = fade;
    declarations += 'uniform bool bellFastMotion;\n';
    s.uniforms.bellFastMotion = fastMotion;
    let code = s.fragmentShader;
    if (m.lightMap) {
      // Diffuse/Indirect (no albedo) is outgoing diffuse per unit reflectance.
      // Scale by PI for Three's irradiance convention. Keep the environment's
      // direct diffuse term separate and attenuate its occluded contribution.

      declarations += 'uniform sampler2D skyIrradiance;\n';
      s.uniforms.skyIrradiance = { value: sky };
      const maps = T.ShaderChunk.lights_fragment_maps
        .replace('irradiance += lightMapIrradiance;', 'irradiance += roomMix * lightMapIrradiance;')
        .replace(
          'iblIrradiance += getIBLIrradiance( geometryNormal );',
          'iblIrradiance += mix(getIBLIrradiance(geometryNormal),PI*texture2D(skyIrradiance,vLightMapUv).rgb,roomMix);',
        );
      code = code.replace('#include <lights_fragment_maps>', maps);
    }
    if (id) {
      // Keep the D studio's diffuse sky unchanged. Only replace incoming
      // specular radiance. Both PMREMs have the same cubeUV packing.
      declarations += 'uniform sampler2D outsideSky;\n';
      s.uniforms.outsideSky = { value: environment };
      if (right) {
        declarations += 'uniform sampler2D rightEnv;\n';
        s.uniforms.rightEnv = {
          value: targets.get(id === 'flangeL' ? 'flangeR' : 'coilR')!.texture,
        };
      }
      let body = `
        vec3 point=cameraPosition-vViewPosition*mat3(viewMatrix);
        vec3 ray=reflectVec;
      `;
      if (dome) {
        // Finite coil surface rather than a distant wall at the side of the gong.
        declarations += nearField;
        body += 'ray=coilRay(point,reflectVec);\n';
        body += 'float blur=roughness*mix(1.,.66,smoothstep(.018,.12,length(ray-reflectVec)));\n';
      }
      if (id === 'coilL') body += windingRay;
      body += `
        vec3 base=textureCubeUV(outsideSky,reflectVec,roughness).rgb * ${rig.env.toFixed(5)};
        vec3 localColor=textureCubeUV(envMap,ray,${dome ? 'blur' : 'roughness'}).rgb;
      `;
      if (dome) body += glossyIntegral;
      if (name === 'bell_cap_nut') body += 'localColor=mix(localColor,base,.8);\n';
      if (right) body += 'if(point.x > -.004) localColor=textureCubeUV(rightEnv,ray,roughness).rgb;\n';
      if (id === 'coilL') body += windingVisibility;
      if (id === 'flangeL' && targets.has('flangeLF')) {
        const faces = flangeEnvironment(targets, s.uniforms);
        code = code.replace(
          '#include <envmap_physical_pars_fragment>',
          faces.helpers + '\n#include <envmap_physical_pars_fragment>',
        );
        declarations += faces.uniforms;
        body += faces.code;
      }
      if (traced(name)) {
        const optics = opticalShader(name, s.uniforms, targets, model, reflectionSteps);
        code = code.replace(
          '#include <envmap_physical_pars_fragment>',
          optics.helpers + '\n#include <envmap_physical_pars_fragment>',
        );
        body += optics.code;
      }
      if (dynamic) {
        const result = dynamic(s.uniforms);
        declarations += result.uniforms;
        if (!traced(name) || dome || name === 'bell_cap_nut') body += result.code;
      }
      body += 'return mix(base,localColor,roomMix);';
      const env = T.ShaderChunk.envmap_physical_pars_fragment
        .replace(
          'textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 )',
          'textureCubeUV( outsideSky, worldNormal, 1.0 )',
        )
        .replace('PI * envMapColor.rgb * envMapIntensity', 'PI * envMapColor.rgb * ' + rig.env.toFixed(5))
        .replace(
          /vec4 envMapColor = textureCubeUV\( envMap, envMapRotation \* reflectVec, roughness \);\s*return envMapColor.rgb \* envMapIntensity;/,
          body,
        );
      if (!env.includes('vec3 localColor')) throw Error('Check r170 reflection shader');
      const localScatter = dome
        ? env.replace(
            'PI * envMapColor.rgb * ' + rig.env.toFixed(5),
            'PI * mix(envMapColor.rgb*' +
              rig.env.toFixed(5) +
              ', textureCubeUV(envMap,worldNormal,1.).rgb,roomMix)',
          )
        : env;
      code = code.replace('#include <envmap_physical_pars_fragment>', localScatter);
    }
    // The coil's clearcoat and substrate explicitly share the same ORM map.
    // Reuse its sampler so this stays within WebGL 2's 16 fragment units.
    if (
      m instanceof T.MeshPhysicalMaterial &&
      m.clearcoatRoughnessMap &&
      m.clearcoatRoughnessMap === m.roughnessMap
    ) {
      code = code.replace(
        '#include <lights_physical_fragment>',
        T.ShaderChunk.lights_physical_fragment.replace(
          'texture2D( clearcoatRoughnessMap,',
          'texture2D( roughnessMap,',
        ),
      );
    }
    if (m.lightMap) {
      code = code.replace(
        '#include <aomap_fragment>',
        T.ShaderChunk.aomap_fragment.replace(
          'reflectedLight.indirectDiffuse *= ambientOcclusion;',
          'reflectedLight.indirectDiffuse *= mix(ambientOcclusion,1.,roomMix);',
        ),
      );
    }
    if (m.metalnessMap && m.metalnessMap === m.roughnessMap) {
      code = code.replace(
        '#include <metalnessmap_fragment>',
        T.ShaderChunk.metalnessmap_fragment.replace('texture2D( metalnessMap,', 'texture2D( roughnessMap,'),
      );
    }
    if (['bell_dome', 'coil_bobbin_left'].includes(name)) {
      code = code
        .replace('#include <aomap_fragment>', T.ShaderChunk.aomap_fragment)
        .replace(
          'reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );',
          'reflectedLight.indirectSpecular *= mix(computeSpecularOcclusion(dotNV,ambientOcclusion,material.roughness),1.,roomMix);',
        );
    }
    if (dome) {
      // The r170 TBN is geometric. Reproject the lathe axis onto the normal
      // AFTER normal mapping, so a scratch also bends the direct GGX lobe.
      const line = 'material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;';
      if (!code.includes(line)) throw Error('Unexpected Three.js anisotropy basis');
      code = code.replace(
        line,
        `
        material.anisotropyT=normalize(material.anisotropyT-normal*dot(normal,material.anisotropyT));
        material.anisotropyB=normalize(cross(normal,material.anisotropyT));`,
      );
    }

    declarations += 'uniform int bellSunSteps;\n';
    s.uniforms.bellSunSteps = directSteps;
    s.fragmentShader = declarations + diskLights(code, 16, 5, true);
  };
  matchColor(m, lut);
  m.needsUpdate = true;
}
