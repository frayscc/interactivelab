import * as THREE from 'three';
import type { StageHostContext } from '../../core/types';

/**
 * Anatomical right hand, modelled around a 44 mm coil. Each pose samples
 * the same phalanx rig. Reversing current is a rotation, never a reflection.
 */
export async function createHand(parent: THREE.Object3D, ctx: StageHostContext) {
  const hand = await ctx.loadGltf('/models/ampere-rule-hand.glb');
  hand.name = 'moving_right_hand';
  hand.position.y = 0.13;
  const channels: number[][] = [];
  hand.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = true;
    node.receiveShadow = true;
    if (node.morphTargetInfluences) channels.push(node.morphTargetInfluences);
  });
  hand.visible = false;
  parent.add(hand);
  let last = 0,
    direction = 1;
  return {
    update(progress: number, north: 1 | -1) {
      const t = THREE.MathUtils.clamp(progress, 0, 1);
      if (t === last && direction === north) return;
      last = t;
      direction = north;
      hand.visible = t > 0;
      hand.rotation.y = north > 0 ? 0 : Math.PI;
      // Ease the grip without extrapolating past the wire at either end.
      for (const poses of channels) {
        const k = t * poses.length;
        for (let i = 0; i < poses.length; i++) poses[i] = Math.max(0, 1 - Math.abs(k - (i + 1)));
      }
      ctx.invalidateShadows();
    },
    dispose() {
      hand.removeFromParent();
      ctx.disposeGltf(hand);
    },
  };
}
