import * as THREE from 'three';
import type { StudioProfile } from '../../core/types';

/** Finite, gently feathered luminous panels in scene-linear radiance. */
function createStudioCapture(): THREE.Scene {
  const capture = new THREE.Scene();
  capture.background = new THREE.Color().setRGB(0.10, 0.103, 0.108);
  const panel = (position: [number, number, number], size: [number, number], rgb: [number, number, number], diffusion = false) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(...rgb),
      map: diffusion ? createDiffuserTexture() : null,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    capture.add(mesh);
  };
  // The key occupies a finite solid angle. The side card is reflected light,
  // and the upper fill is deliberately weaker to preserve directional contrast.
  panel([-4.6, 6.8, -3.8], [6.0, 4.5], [6.6, 6.4, 6.1], true);
  panel([5.8, 2.5, 3.6], [3.8, 6.5], [1.55, 1.60, 1.64], true);
  panel([0.0, 8.0, 3.7], [7.5, 3.8], [0.72, 0.73, 0.75], true);
  panel([0, -5, 0], [18, 18], [0.30, 0.27, 0.23]);
  return capture;
}

function createDiffuserTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const edge = Math.min(u, 1 - u, v, 1 - v);
      const brightness = THREE.MathUtils.smoothstep(edge, 0, 0.065) * (0.88 + 0.12 * Math.sin(Math.PI * u));
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(255 * brightness);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function captureEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, position: THREE.Vector3, size: number): THREE.WebGLRenderTarget {
  // Capture scene-linear HDR without a uniform pre-blur. The PMREM
  // roughness levels perform the actual BRDF-dependent filtering.
  const cube = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const camera = new THREE.CubeCamera(0.001, 40, cube);
  camera.position.copy(position);
  const generator = new THREE.PMREMGenerator(renderer);
  const previousTarget = renderer.getRenderTarget();
  const previousFace = renderer.getActiveCubeFace();
  const previousMip = renderer.getActiveMipmapLevel();
  const previousXR = renderer.xr.enabled;
  try {
    camera.update(renderer, scene);
    return generator.fromCubemap(cube.texture);
  } finally {
    renderer.setRenderTarget(previousTarget, previousFace, previousMip);
    renderer.xr.enabled = previousXR;
    generator.dispose();
    cube.dispose();
  }
}

function disposeStudioCapture(capture: THREE.Scene): void {
  capture.traverse(object => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      const material = object.material as THREE.MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
    }
  });
}

export interface BellStudioProfile extends StudioProfile {
  localReflections: ReadonlyMap<string, THREE.WebGLRenderTarget>;
}

/** Capture stationary nearby parts once at each metal object, using the same
 * lighting as the visible stage. Dynamic parts and schematic-only geometry
 * are excluded so no frozen switch/armature appears in a reflection. */
function captureLocalReflections(
  renderer: THREE.WebGLRenderer,
  capture: THREE.Scene,
  model: THREE.Group,
  environment: THREE.Texture,
  lights: THREE.Group,
  tableMaterial: THREE.MeshStandardMaterial
): ReadonlyMap<string, THREE.WebGLRenderTarget> {
  model.updateMatrixWorld(true);
  const bell = model.getObjectByName('bell_dome');
  const hammer = model.getObjectByName('hammer_ball');
  if (!bell || !hammer) return new Map();
  const bellCenter = new THREE.Box3().setFromObject(bell).getCenter(new THREE.Vector3());
  const hammerCenter = new THREE.Box3().setFromObject(hammer).getCenter(new THREE.Vector3());
  const stationary = model.clone(true);
  stationary.traverse(object => {
    if (object.name.startsWith('schematic_') || object.name.startsWith('moving_armature') ||
        object.name.startsWith('switch_lever') || object.name.startsWith('contact_screw') ||
        object.name.startsWith('bell_gong') || object.name.startsWith('realistic_bell_mount') ||
        object.name.startsWith('shared_bell_mount')) object.visible = false;
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  const table = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), tableMaterial);
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.0036;
  table.receiveShadow = true;
  const probeLights = lights.clone(true);
  capture.add(stationary, table, probeLights);
  capture.environment = environment;
  capture.environmentIntensity = 1.05;

  const previousShadowUpdate = renderer.shadowMap.needsUpdate;
  const reflections = new Map<string, THREE.WebGLRenderTarget>();
  try {
    renderer.shadowMap.needsUpdate = true;
    reflections.set('bell_dome', captureEnvironment(renderer, capture, bellCenter, 256));
    // The small hammer is closer to the armature and sees a different portion
    // of the board. Sharing the dome-centered capture would misplace it.
    reflections.set('hammer_ball', captureEnvironment(renderer, capture, hammerCenter, 256));
    return reflections;
  } catch (error) {
    for (const target of reflections.values()) target.dispose();
    console.warn('Electric bell local reflections unavailable; using the studio environment.', error);
    return new Map();
  } finally {
    renderer.shadowMap.needsUpdate = previousShadowUpdate;
    capture.remove(stationary, table, probeLights);
    capture.environment = null;
    table.geometry.dispose();
    probeLights.traverse(object => {
      if (object instanceof THREE.DirectionalLight) object.shadow.dispose();
    });
  }
}

export function createBellStudio(renderer: THREE.WebGLRenderer, model: THREE.Group): BellStudioProfile {
  const capture = createStudioCapture();
  let environment: THREE.WebGLRenderTarget;
  try {
    environment = captureEnvironment(renderer, capture, new THREE.Vector3(), 256);
  } catch (error) {
    disposeStudioCapture(capture);
    throw error;
  }

  const lights = new THREE.Group();
  lights.add(new THREE.HemisphereLight(0xf7f6f2, 0xb4aba0, 0.12));
  const key = new THREE.DirectionalLight(0xfff8ed, 2.35);
  key.position.set(-0.32, 0.55, -0.28);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const shadowCamera = key.shadow.camera;
  shadowCamera.near = 0.05;
  shadowCamera.far = 0.9;
  shadowCamera.left = -0.17;
  shadowCamera.right = 0.17;
  shadowCamera.bottom = -0.13;
  shadowCamera.top = 0.13;
  key.shadow.normalBias = 0.00036;
  key.shadow.bias = -0.00023;
  key.shadow.radius = 3.0;
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xf4f6fb, 0.36);
  fill.position.set(0.20, 0.22, 0.32);
  lights.add(fill);

  const tableMaterial = new THREE.MeshStandardMaterial({ color: 0xbab9b6, roughness: 0.84, envMapIntensity: 0.62 });
  let localReflections: ReadonlyMap<string, THREE.WebGLRenderTarget>;
  try {
    localReflections = captureLocalReflections(renderer, capture, model, environment.texture, lights, tableMaterial);
  } catch (error) {
    environment.dispose();
    tableMaterial.dispose();
    throw error;
  } finally {
    disposeStudioCapture(capture);
  }
  return {
    environment,
    lights,
    tableMaterial,
    localReflections,
    background: new THREE.Color(0xc8c6c2),
    toneMapping: THREE.AgXToneMapping,
    shadowMapType: THREE.PCFShadowMap,
    exposure: 1.10,
    environmentIntensity: 1.05,
  };
}

/** glTF bell UVs are planar about (0.5, 0.5); the turning paths follow each circle. */
function createSpunBrassDirectionMap(): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.hypot(dx, dy);
      const i = (y * size + x) * 4;
      pixels[i] = Math.round(127.5 * (1 - dy / r));
      pixels[i + 1] = Math.round(127.5 * (1 + dx / r));
      pixels[i + 2] = Math.round(255 * THREE.MathUtils.smoothstep(r, 0.015, 0.06) * (1 - THREE.MathUtils.smoothstep(r, 0.48, 0.55)));
      pixels[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Retain imported glTF textures, UV transforms, normals and material factors. */
export function upgradeBellMaterials(model: THREE.Group): THREE.Texture {
  const direction = createSpunBrassDirectionMap();
  const upgraded = new Map<THREE.MeshStandardMaterial, THREE.MeshPhysicalMaterial>();
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
    const source = object.material;
    const name = source.name.split('.')[0];
    let settings: THREE.MeshPhysicalMaterialParameters;
    switch (name) {
      case 'polished_brass':
        settings = { anisotropy: 0.19, anisotropyMap: direction };
        break;
      case 'enameled_copper':
        settings = { clearcoat: 0.50, clearcoatRoughness: 0.17, ior: 1.58, clearcoatNormalMap: source.normalMap, clearcoatNormalScale: source.normalScale.clone().multiplyScalar(0.80) };
        break;
      case 'walnut_wood':
        settings = { clearcoat: 0.26, clearcoatRoughness: 0.36, ior: 1.48 };
        break;
      case 'crimson_bakelite':
      case 'bakelite_black':
        settings = { clearcoat: 0.12, clearcoatRoughness: 0.43, ior: 1.56 };
        break;
      case 'wire_insulation_red':
      case 'wire_insulation_black':
        settings = { clearcoat: 0.22, clearcoatRoughness: 0.28, ior: 1.54 };
        break;
      case 'battery_left_mat':
      case 'battery_right_mat':
        settings = { clearcoat: 0.18, clearcoatRoughness: 0.30, ior: 1.48 };
        break;
      default:
        return;
    }
    let material = upgraded.get(source);
    if (!material) {
      if (source instanceof THREE.MeshPhysicalMaterial) {
        material = source.clone();
      } else {
        material = new THREE.MeshPhysicalMaterial();
        THREE.MeshStandardMaterial.prototype.copy.call(material, source);
        material.defines = { STANDARD: '', PHYSICAL: '' };
      }
      material.setValues(settings);
      upgraded.set(source, material);
    }
    object.material = material;
  });
  for (const original of upgraded.keys()) original.dispose();
  return direction;
}
