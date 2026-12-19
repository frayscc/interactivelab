import { loadBounce, attachBounce, bounceLighting } from './InstrumentLight';
import * as T from 'three';
import type { StudioProfile } from './types';
import { rig } from './ClassroomRig';
import {
  diskLights,
  loadAgx,
  loadPaper,
  loadSky,
  tuneMaterials,
  matchColor,
  softenReceiver,
} from './ClassroomLighting';

// The ground visibility mask is specific to the static feet and board.
// An unavailable optional bake leaves the live shadows intact.
export const loadStudioAssets = (experimentId: string) =>
  Promise.all([
    loadSky(),
    loadPaper(),
    loadAgx(),
    new T.ImageLoader().loadAsync('./models/' + experimentId + '-ground.png').catch(() => null),
    loadBounce(experimentId).catch((e) => {
      console.warn('Using live studio fill', e);
      return null;
    }),
  ]);

// The loader does not share GLTF textures between mounts. Studio environments
// and the reflection buffers belong to their owning profiles.
export function disposeGltf(model: T.Group): void {
  const resources = new Set<T.Material | T.BufferGeometry | T.Texture>();
  model.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    resources.add(o.geometry);
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      resources.add(m);
      for (const [key, value] of Object.entries(m)) {
        if (key !== 'envMap' && value instanceof T.Texture && !value.isRenderTargetTexture)
          resources.add(value);
      }
    }
  });
  const images = new Set<ImageBitmap>();
  resources.forEach((r) => {
    if (r instanceof T.Texture && typeof ImageBitmap !== 'undefined' && r.image instanceof ImageBitmap) {
      images.add(r.image);
    }
    r.dispose();
  });
  images.forEach((image) => image.close());
}

function light(cfg: typeof rig.key, size: number) {
  const l = new T.DirectionalLight(cfg.color, cfg.intensity);
  l.position.fromArray(cfg.position);
  l.castShadow = true;
  l.shadow.mapSize.setScalar(size);
  Object.assign(l.shadow.camera, {
    left: -0.17,
    right: 0.17,
    top: 0.16,
    bottom: -0.16,
    near: 0.05,
    far: 0.9,
  });
  l.shadow.camera.updateProjectionMatrix();
  l.shadow.normalBias = 0.00011;
  l.shadow.bias = -0.00009;
  return l;
}

type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
function isSurface(obj: T.Object3D): obj is Surface {
  if (!(obj instanceof T.Mesh && obj.material instanceof T.MeshStandardMaterial)) return false;
  for (let n: T.Object3D | null = obj; n; n = n.parent) {
    if (n.name.startsWith('schem')) return false;
  }
  return true;
}

// The reflective assembly receives a single local cubemap. Its own surfaces
// are omitted to avoid self-intersection. The capture has independent, simple
// linear materials so no feedback, label, magnetic arrow or highlight is baked in.
function localReflections(
  renderer: T.WebGLRenderer,
  model: T.Group,
  surfaces: Set<Surface>,
  moving: Set<Surface>,
  receivers: string[],
  environment: T.Texture,
) {
  const anchor = model.getObjectByName(receivers[0]);
  if (!anchor || !isSurface(anchor)) return;
  const source = new T.Scene();
  source.environment = environment;
  source.environmentIntensity = rig.env;
  for (const cfg of [rig.key, rig.fill]) {
    const lamp = new T.DirectionalLight(cfg.color, cfg.intensity);
    lamp.position.fromArray(cfg.position);
    source.add(lamp);
  }
  const cube = new T.WebGLCubeRenderTarget(128, {
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    type: T.HalfFloatType,
  });
  const camera = new T.CubeCamera(0.001, 0.36, cube);
  if (!anchor.geometry.boundingBox) anchor.geometry.computeBoundingBox();
  const origin = anchor.geometry.boundingBox!.getCenter(new T.Vector3());
  const pairs: Array<[Surface, Surface]> = [];
  const receiversSet = new Set<T.Material>();
  for (const mesh of surfaces) {
    if (receivers.includes(mesh.name)) {
      receiversSet.add(mesh.material);
      continue;
    }
    // The simplified probe pass forces its proxies opaque. Clear parts must
    // leave the conductor visible in the reflected image too.
    if (mesh.material.name.startsWith('clear_polycarbonate')) continue;
    const mat = mesh.material.clone();
    // Do not sample logarithmic irradiance as linear light in the simple
    // reflection pass. Each clone uses the live, unoccluded environment.
    mat.lightMap = null;
    mat.transparent = false;
    mat.opacity = 1;
    mat.depthWrite = true;
    mat.emissiveIntensity = 0;
    const copy = new T.Mesh(mesh.geometry, mat);
    copy.matrixAutoUpdate = false;
    source.add(copy);
    pairs.push([mesh, copy]);
  }
  const saved = new T.Color();
  let dirty = true;
  const strength = { value: 0 };
  return {
    receiversSet,
    texture: cube.texture,
    strength,
    beforeDraw(morph: number, invalidate: boolean) {
      strength.value = morph === 0 ? 1 : 0;
      if (morph > 0) {
        // No history of a translucent or schematic scene in the real view.
        dirty = true;
        return;
      }
      if (!dirty && !invalidate) return;
      model.updateMatrixWorld(true);
      camera.position.copy(origin).applyMatrix4(anchor.matrixWorld);
      for (const [mesh, copy] of pairs) {
        if (moving.has(mesh)) {
          mesh.updateWorldMatrix(true, false);
          copy.geometry = mesh.geometry;
          if (mesh.material.name.startsWith('glass_')) {
            copy.material.emissive.copy(mesh.material.emissive);
            copy.material.emissiveIntensity = mesh.material.emissiveIntensity;
          }
        }
        copy.matrix.copy(mesh.matrixWorld);
        copy.matrixWorldNeedsUpdate = true;
        copy.visible = true;
        for (let o: T.Object3D | null = mesh; o; o = o.parent) {
          if (!o.visible) {
            copy.visible = false;
            break;
          }
        }
      }
      const auto = renderer.autoClear,
        alpha = renderer.getClearAlpha();
      const pending = renderer.shadowMap.needsUpdate;
      renderer.getClearColor(saved);
      try {
        renderer.shadowMap.needsUpdate = false;
        renderer.autoClear = true;
        renderer.setClearColor(0, 0);
        camera.update(renderer, source);
        dirty = false;
      } finally {
        renderer.setClearColor(saved, alpha);
        renderer.autoClear = auto;
        renderer.shadowMap.needsUpdate = pending;
      }
    },
    dispose() {
      for (const [, copy] of pairs) copy.material.dispose();
      cube.dispose();
    },
  };
}

export function createClassroomStudio(
  renderer: T.WebGLRenderer,
  model: T.Group,
  dynamicRoots: (T.Object3D | null)[],
  receivers: string[],
  [sky, paper, lut, ground, field]: Awaited<ReturnType<typeof loadStudioAssets>>,
): StudioProfile {
  const generator = new T.PMREMGenerator(renderer);
  const environment = generator.fromEquirectangular(sky);
  generator.dispose();
  const lights = new T.Group();
  lights.add(light(rig.key, 2048), light(rig.fill, 1024));
  const table = new T.MeshStandardMaterial({ map: paper, color: 0xd6d9dc, roughness: 0.82 });
  table.envMap = environment.texture;
  table.envMapIntensity = rig.env;
  if (ground) {
    const ao = new T.Texture(ground);
    ao.repeat.setScalar(1.8 / 0.38);
    ao.offset.setScalar((1 - ao.repeat.x) / 2);
    ao.needsUpdate = true;
    table.aoMap = ao;
    table.addEventListener('dispose', () => ao.dispose());
  }
  softenReceiver(table);
  matchColor(table, lut);

  const surfaces = new Set<Surface>(),
    moving = new Set<Surface>();
  model.traverse((o) => {
    if (isSurface(o)) surfaces.add(o);
  });
  for (const node of dynamicRoots)
    node?.traverse((o) => {
      if (isSurface(o)) {
        surfaces.add(o);
        moving.add(o);
      }
    });
  tuneMaterials(model);
  // Component highlighting and fading need stable material references. Isolate
  // any *moving* mesh sharing a static material before binding the static UVs.
  const statics = new Set([...surfaces].filter((o) => !moving.has(o)).map((o) => o.material));
  for (const o of moving) if (statics.has(o.material)) o.material = o.material.clone();
  let baked = 0;
  if (field) {
    try {
      baked = attachBounce(model, moving, field);
    } catch (e) {
      field.image.close();
      console.warn('Using live studio fill', e);
    }
  }
  const fade = { value: 1 };
  const batteries = [...surfaces].filter((o) => o.name.startsWith('battery_')).map((o) => o.name);
  const cabinets = [
    receivers,
    ['battery_cell_left_body', ...batteries],
    ['switch_contacts', 'switch_handle', 'switch_blade', 'switch_post_caps', 'switch_base'],
  ];
  const probes = cabinets
    .map((parts) => localReflections(renderer, model, surfaces, moving, parts, environment.texture))
    .filter((p) => p !== undefined);
  model.userData.studio = { staticReceivers: baked, liveProbes: probes.length };
  const count = { value: 16 };
  const patched = new Set<T.Material>();
  for (const mesh of surfaces) {
    const mat = mesh.material;
    if (patched.has(mat)) continue;
    patched.add(mat);
    softenReceiver(mat);
    const clear = mat.name.startsWith('clear_polycarbonate');
    const lamp = mat.name.startsWith('glass_');
    if (lamp) {
      mat.color.multiplyScalar(0.24);
      mat.roughness = 0.19;
    }
    const local = probes.find((p) => p.receiversSet.has(mat));
    const prev = mat.onBeforeCompile,
      key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + (local ? '-local' : '-sky') + (lamp ? '-glass' : '') + (clear ? '-clear' : '');
    mat.onBeforeCompile = (shader, r) => {
      prev.call(mat, shader, r);
      shader.uniforms.bellSunSteps = count;
      shader.fragmentShader = 'uniform int bellSunSteps;\n' + diskLights(shader.fragmentShader, 16, 5);
      if (clear) {
        // Keep the copper's position undistorted. Accentuate only the
        // grazing rim and small reflected highlights of the polished edges.
        shader.vertexShader = 'varying vec3 polymerNormal;\n' + shader.vertexShader.replace(
          '#include <beginnormal_vertex>',
          '#include <beginnormal_vertex>\npolymerNormal = normal;',
        );
        shader.fragmentShader = 'varying vec3 polymerNormal;\n' + shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          vec3 axis = abs(normalize(polymerNormal));
          float bevel = 1. - smoothstep(.90, .999, max(max(axis.x,axis.y),axis.z));
          float rim = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.2);
          float glint = smoothstep(.06, .80, max(max(totalSpecular.r, totalSpecular.g), totalSpecular.b));
          float edge = max(max(rim, .58 * bevel), glint * .8);
          outgoingLight = .47 * totalDiffuse + 2.2 * totalSpecular + totalEmissiveRadiance
                        + vec3(.35, .57, .65) * edge;
          diffuseColor.a = mix(diffuseColor.a * 1.15, .82, edge);
          #include <opaque_fragment>
          `,
        );
      }
      if (lamp) {
        // Translucent glass is brightest when viewed through the centre.
        // Keep the actual reflected studio highlights, including on dark lamps.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `
          #include <emissivemap_fragment>
          float chord=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          totalEmissiveRadiance *= .10+1.45*chord*chord;
          totalEmissiveRadiance += vec3(.86,.68,.25) * pow(chord,9.) * length(emissive)*.53;
        `,
        );
      }
      if (mat.lightMap) {
        shader.uniforms.instrumentMix = fade;
        shader.fragmentShader = bounceLighting(shader.fragmentShader);
      }
      if (!local) return;
      shader.uniforms.localMap = { value: local.texture };
      shader.uniforms.localStrength = local.strength;
      const chunk = T.ShaderChunk.envmap_physical_pars_fragment.replace(
        'return envMapColor.rgb * envMapIntensity;',
        `
        vec4 nearby = textureLod(localMap, reflectVec, clamp(log2(max(1.,110.*roughness*roughness)),0.,7.));
        vec3 studio = envMapColor.rgb * envMapIntensity;
        return mix(studio, studio * (1. - nearby.a) + nearby.rgb, localStrength * .38);`,
      );
      shader.fragmentShader =
        'uniform samplerCube localMap;\nuniform float localStrength;\n' +
        shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', chunk);
    };
    matchColor(mat, lut);
  }

  return {
    lights,
    environment,
    tableMaterial: table,
    background: new T.Color(0xd0cfcc),
    environmentIntensity: baked ? rig.env : 1.05,
    toneMapping: T.AgXToneMapping,
    exposure: 1.45,
    shadowMapType: T.PCFShadowMap,
    applyQuality(motion, level) {
      count.value = motion ? (level >= 2 ? 3 : 5) : 16;
    },
    beforeDraw(morph, invalidate) {
      fade.value = 1 - T.MathUtils.smoothstep(morph, 0, 0.6);
      for (const probe of probes) probe.beforeDraw(morph, invalidate);
    },
    dispose() {
      for (const probe of probes) probe.dispose();
    },
  };
}
