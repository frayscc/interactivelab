import * as THREE from 'three';
import { rig } from '../../../core/ClassroomRig';
import { captureEnvironment, type BellStudioProfile } from '../studio';
import { installLighting } from './lighting';
import { type BellAssets } from './assets';

export function createClassroomBellStudio(
  renderer: THREE.WebGLRenderer,
  model: THREE.Group,
  assets: BellAssets,
  signal: AbortSignal,
  onComplete: (ready: boolean) => void,
): BellStudioProfile {
  tuneMaterials(model);
  const capture = new THREE.Scene();
  capture.background = assets.environment;
  const environment = captureEnvironment(renderer, capture, new THREE.Vector3(), 256);
  const key = new THREE.DirectionalLight(rig.key.color, rig.key.intensity);
  key.position.fromArray(rig.key.position);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -0.17,
    right: 0.17,
    top: 0.16,
    bottom: -0.16,
    near: 0.05,
    far: 0.9,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.00011;
  key.shadow.bias = -0.00009;
  key.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(rig.fill.color, rig.fill.intensity);
  fill.position.fromArray(rig.fill.position);
  fill.castShadow = true;
  fill.shadow = key.shadow.clone();
  fill.shadow.mapSize.set(1024, 1024);
  const lights = new THREE.Group();
  lights.add(key, fill);
  const ao = new THREE.Texture(assets.ground);
  const scale = 1.8 / 0.38;
  ao.repeat.setScalar(scale);
  ao.offset.setScalar((1 - scale) / 2);
  ao.needsUpdate = true;
  const table = new THREE.MeshStandardMaterial({
    map: assets.paper,
    color: 0xd6d9dc,
    roughness: 0.82,
    aoMap: ao,
  });
  table.addEventListener('dispose', () => ao.dispose());
  try {
    const lighting = installLighting(
      renderer,
      model,
      lights,
      table,
      environment.texture,
      assets,
      signal,
      onComplete,
    );
    return {
      ...lighting,
      environment,
      lights,
      localReflections: new Map(),
      tableMaterial: table,
      background: new THREE.Color(0xd0cfcc),
      toneMapping: THREE.AgXToneMapping,
      shadowMapType: THREE.PCFShadowMap,
      exposure: 1.45,
      environmentIntensity: rig.env,
    };
  } catch (e) {
    environment.dispose();
    table.dispose();
    throw e;
  }
}
function tuneMaterials(model: THREE.Group) {
  const done = new Set<THREE.Material>();
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    if (done.has(m)) return;
    done.add(m);
    if (m.map && /battery_|engraved_brass|walnut_wood/.test(m.name)) {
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
