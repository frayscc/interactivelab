import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/**
 * AAA High-Dynamic-Range Studio Environment Loader (V5).
 *
 * Preserves authentic dark-to-bright HDR contrast in Poly Haven's `studio.hdr`
 * (eliminating V3/V4's flat +0.48 dark-lift washout!) so aged brass, weathered
 * steel, oiled walnut, and lacquered copper exhibit genuine AAA metallic contrast
 * and deep specular reflections.
 */
export function createFallbackStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x3a3f48);

  const overhead = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 9),
    new THREE.MeshBasicMaterial({ color: 0xfff8ee, side: THREE.DoubleSide })
  );
  overhead.position.set(1.5, 7.0, 1.0);
  overhead.rotation.x = Math.PI / 2;
  envScene.add(overhead);

  const warmKey = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 7),
    new THREE.MeshBasicMaterial({ color: 0xffebd0, side: THREE.DoubleSide })
  );
  warmKey.position.set(9.0, 3.8, 6.5);
  warmKey.lookAt(0, 0, 0);
  envScene.add(warmKey);

  const coolRim = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 6),
    new THREE.MeshBasicMaterial({ color: 0xc2d8ff, side: THREE.DoubleSide })
  );
  coolRim.position.set(-8.5, 3.2, -6.0);
  coolRim.lookAt(0, 0, 0);
  envScene.add(coolRim);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse(obj => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return rt.texture;
}

export async function loadStudioHdriEnvironment(
  renderer: THREE.WebGLRenderer,
  hdrUrl = './env/studio.hdr'
): Promise<THREE.Texture> {
  const loader = new RGBELoader();
  loader.setDataType(THREE.FloatType);
  const equirect = await loader.loadAsync(hdrUrl);

  // Preserve deep HDR shadow contrast for realistic AAA metallic reflections!
  // Only a tiny 0.06 shadow floor lift + gentle 1.15x HDR softbox specular emphasis.
  const data = equirect.image?.data as unknown as Float32Array | undefined;
  if (data) {
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lift = 0.06 * Math.exp(-lum * 3.0);
      const specBoost = lum > 1.2 ? 1.18 : 1.0;
      data[i] = r * specBoost + lift * 1.03;
      data[i + 1] = g * specBoost + lift * 1.00;
      data[i + 2] = b * specBoost + lift * 0.96;
    }
    equirect.needsUpdate = true;
  }

  equirect.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();

  return rt.texture;
}
