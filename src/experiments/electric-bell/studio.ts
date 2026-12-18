import * as THREE from 'three';
import type { StudioProfile } from '../../core/types';

/** Large luminous panels and dark flags produce continuous, neutral reflections. */
export function createBellStudio(renderer: THREE.WebGLRenderer): StudioProfile {
  const capture = new THREE.Scene();
  capture.background = new THREE.Color().setRGB(0.19, 0.19, 0.185);
  const panel = (position: [number, number, number], size: [number, number], rgb: [number, number, number]) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(...rgb),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    capture.add(mesh);
  };
  // Main rectangular softbox, long white side reflector, and overhead diffusion.
  panel([-4.8, 6.8, -3.2], [9.2, 6.4], [3.5, 3.35, 3.15]);
  panel([5.8, 3.0, 3.6], [5.0, 7.2], [1.5, 1.51, 1.52]);
  panel([0.0, 7.5, 3.2], [8.6, 3.9], [0.95, 0.95, 0.93]);
  panel([0, -5, 0], [18, 18], [0.37, 0.32, 0.27]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(capture, 0.075);
  pmrem.dispose();
  capture.traverse(object => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    }
  });

  const lights = new THREE.Group();
  lights.add(new THREE.HemisphereLight(0xf7f6f2, 0xb4aba0, 0.33));
  const key = new THREE.DirectionalLight(0xfff6e8, 1.35);
  key.position.set(-0.24, 0.55, -0.22);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const shadowCamera = key.shadow.camera;
  shadowCamera.near = 0.05;
  shadowCamera.far = 0.9;
  shadowCamera.left = -0.17;
  shadowCamera.right = 0.17;
  shadowCamera.bottom = -0.13;
  shadowCamera.top = 0.13;
  key.shadow.normalBias = 0.00022;
  key.shadow.bias = -0.00010;
  key.shadow.radius = 4.0;
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xf1f4f8, 0.55);
  fill.position.set(0.16, 0.28, 0.35);
  lights.add(fill);

  return {
    environment,
    lights,
    tableMaterial: new THREE.MeshStandardMaterial({ color: 0xc9c7c4, roughness: 0.91, envMapIntensity: 0.62 }),
    background: new THREE.Color(0xc8c6c2),
    toneMapping: THREE.AgXToneMapping,
    shadowMapType: THREE.PCFShadowMap,
    exposure: 1.0,
    environmentIntensity: 1.12,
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
      pixels[i + 2] = Math.round(255 * THREE.MathUtils.smoothstep(r, 0.015, 0.06));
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
        settings = { anisotropy: 0.58, anisotropyMap: direction };
        break;
      case 'enameled_copper':
        settings = { clearcoat: 0.64, clearcoatRoughness: 0.14, ior: 1.58, clearcoatNormalMap: source.normalMap, clearcoatNormalScale: source.normalScale };
        break;
      case 'walnut_wood':
        settings = { clearcoat: 0.22, clearcoatRoughness: 0.42, ior: 1.48 };
        break;
      case 'crimson_bakelite':
      case 'bakelite_black':
        settings = { clearcoat: 0.17, clearcoatRoughness: 0.38, ior: 1.56 };
        break;
      case 'wire_insulation_red':
      case 'wire_insulation_black':
        settings = { clearcoat: 0.26, clearcoatRoughness: 0.34, ior: 1.54 };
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
