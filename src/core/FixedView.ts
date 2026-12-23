import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { studioPresentation } from './StudioPresentation';
import type { CacheState } from './types';
import { fullHD, studioSnapshot } from './StudioSnapshot';
import { cachedOcclusion } from '../experiments/electric-bell/rendering/occlusion';

// Reuse the bell's depth-aware compositing method with the actual classroom
// shaders and full resolution. Only opaque, fixed surfaces enter the snapshot.
export function fixedView(
  renderer: T.WebGLRenderer, model: T.Group, live: Set<T.Object3D>, lights: T.Group, sky: T.Mesh, optimized = false,
  adaptive = false, presentation: ReturnType<typeof studioPresentation> | null = null,
) {
  const occlusion = cachedOcclusion();
  presentation?.attach(occlusion);
  const view = new T.Matrix4(), previous = new T.Matrix4(), viewport = new T.Vector4();
  const fixed: T.Mesh[] = [sky];
  const layer = 1;
  lights.children.forEach(o => o.layers.enable(layer));

  // Some kits replace materials during setup. Classify after the first
  // visual sync, once the actual glass, liquid, LED and instrument finishes
  // are in place. Moving parts stay live even during fixed-view playback.
  const checks: (() => boolean)[] = [];
  const watched = new Set<T.Object3D>();
  const finishes = new Set<T.MeshStandardMaterial>();
  function watchPose(node: T.Object3D) {
    if (watched.has(node)) return;
    watched.add(node);
    const position = node.position.clone(), rotation = node.quaternion.clone(), scale = node.scale.clone();
    let visible = node.visible;
    checks.push(() => {
      if (visible === node.visible && position.equals(node.position) &&
          rotation.equals(node.quaternion) && scale.equals(node.scale)) return false;
      position.copy(node.position);
      rotation.copy(node.quaternion);
      scale.copy(node.scale);
      visible = node.visible;
      return true;
    });
  }

  function classify(node: T.Object3D) {
    if (!(node instanceof T.Mesh) || live.has(node) || node instanceof T.InstancedMesh || node instanceof T.SkinnedMesh) return;
    const m = node.material;
    if (!(m instanceof T.MeshStandardMaterial)) return;
    if ((m.transparent || !m.depthWrite) && !node.userData.classroomDecal) return;
    // Dynamic LCD traces and concentration maps change independently
    // of the mesh, camera or lighting and must never freeze in a snapshot.
    if (m.emissiveMap instanceof T.CanvasTexture || m.map instanceof T.DataTexture) return;
    fixed.push(node);
    node.layers.enable(layer);
    for (let parent: T.Object3D | null = node; parent && parent !== model.parent; parent = parent.parent) {
      watchPose(parent);
    }
    if (finishes.has(m)) return;
    finishes.add(m);
    const color = m.color.clone(), emission = m.emissive.clone();
    let intensity = m.emissiveIntensity, map = m.map, revision = map?.version;
    checks.push(() => {
      if (m.emissiveIntensity === intensity && color.equals(m.color) && emission.equals(m.emissive)
          && m.map === map && revision === map?.version) return false;
      intensity = m.emissiveIntensity;
      color.copy(m.color);
      emission.copy(m.emissive);
      map = m.map;
      revision = map?.version;
      return true;
    });
  }

  // Lead meshes can be re-created after each wiring change. Attach depth
  // testing to new live materials as they enter the visible scene.
  function prepare(node: T.Object3D) {
    if (node instanceof T.Light && !node.layers.isEnabled(layer)) {
      node.layers.enable(layer);
      watchPose(node);
      const color = node.color.clone();
      let intensity = node.intensity;
      checks.push(() => {
        if (intensity === node.intensity && color.equals(node.color)) return false;
        intensity = node.intensity;
        color.copy(node.color);
        return true;
      });
      valid = false;
    } else if (!node.layers.isEnabled(layer) && (node instanceof T.Mesh || node instanceof T.Line ||
        node instanceof T.Sprite || node instanceof T.Points)) {
      if (Array.isArray(node.material)) node.material.forEach(occlusion.attach);
      else occlusion.attach(node.material);
    }
  }
  const snapshot = studioSnapshot(renderer, adaptive);
  const target = snapshot.image;
  let state: CacheState = 'inactive';
  const copy = new T.ShaderMaterial({
    uniforms: { image: {value: target.texture} },
    depthWrite: false, depthTest: false, toneMapped: false, blending: T.NoBlending,
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: 'uniform sampler2D image; void main(){ gl_FragColor=texelFetch(image,ivec2(gl_FragCoord.xy),0); }',
  });
  const quad = new FullScreenQuad(copy);
  let attached = false, valid = false;

  function draw(scene: T.Scene, camera: T.Camera, inset: boolean, real: boolean) {
    if (inset || !real) {
      if (!inset) state = 'inactive';
      if (!real) valid = false;
      renderer.render(scene, camera);
      return;
    }
    if (!attached) {
      model.traverse(classify);
      attached = true;
    }
    scene.traverseVisible(prepare);
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    renderer.getCurrentViewport(viewport);
    // Orbit damping continues below the pixel grid. Compare against the
    // captured pose (not the last frame) so subpixel drift cannot accumulate.
    let stable = view.equals(previous);
    if (optimized && !stable) {
      stable = true;
      for (let i = 0; i < 16; i++) {
        if (Math.abs(view.elements[i] - previous.elements[i]) >= 1e-7) {
          stable = false;
          break;
        }
      }
    }
    // Draw changing illumination and rearranged kits directly. Once
    // stable, capture the new pose once, including the new lamp states.
    for (const changed of checks) if (changed()) stable = false;
    const overBudget = adaptive ? !snapshot.supported(viewport.z, viewport.w)
      : (optimized && viewport.z * viewport.w > fullHD) || viewport.z > 2560 || viewport.w > 1440;
    if (!stable || overBudget) {
      state = !stable ? 'motion' : 'limit';
      previous.copy(view);
      valid = false;
      if (presentation) presentation.full(scene, camera);
      else renderer.render(scene, camera);
      return;
    }
    if (!valid || viewport.z !== target.width || viewport.w !== target.height) {
      valid = false;
      const mask = camera.layers.mask;
      try {
        camera.layers.set(layer);
        valid = snapshot.capture(scene, camera, viewport.z, viewport.w);
      } finally {
        renderer.setRenderTarget(null);
        camera.layers.mask = mask;
      }
      if (!valid) {
        state = 'unsupported';
        renderer.render(scene, camera);
        return;
      }
      state = 'build';
    } else {
      state = 'hit';
    }
    const background = scene.background;
    try {
      scene.background = null;
      for (const mesh of fixed) mesh.layers.disable(0);
      presentation?.live(scene, camera, view, viewport, state === 'build');
      if (presentation) renderer.clearDepth();
      quad.render(renderer);
      occlusion.begin(target, viewport);
      renderer.render(scene, camera);
    } finally {
      presentation?.reset();
      occlusion.end();
      for (const mesh of fixed) mesh.layers.enable(0);
      scene.background = background;
    }
  }
  return {
    draw,
    invalidate() { valid = false; },
    get state() { return state; },
    dispose() { quad.dispose(); copy.dispose(); snapshot.dispose(); },
  };
}
