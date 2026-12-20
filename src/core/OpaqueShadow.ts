import * as THREE from 'three';

// r170 reuses the shadow depth material across scene switches. For opaque
// casters the RGB map has no effect on depth. Keeping it in that uniform can
// upload a previously disposed ImageBitmap when the next experiment starts.
export const opaqueShadow: THREE.Mesh['onBeforeShadow'] = (_r, _s, _c, _sc, _g, depth) => {
  if (depth instanceof THREE.MeshDepthMaterial && !depth.alphaTest && !depth.alphaHash) {
    depth.map = null;
  }
};
