import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { cachedOcclusion } from '../experiments/electric-bell/rendering/occlusion';

// Reuse the bell's depth-aware compositing method with the actual classroom
// shaders and full resolution. Only opaque, fixed surfaces enter the snapshot.
export function fixedView(
  renderer: T.WebGLRenderer, model: T.Group, live: Set<T.Object3D>, lights: T.Group, sky: T.Mesh,
) {
  const occlusion = cachedOcclusion();
  const view = new T.Matrix4(), previous = new T.Matrix4(), viewport = new T.Vector4();
  const fixed: T.Mesh[] = [sky];
  const finishes = new Map<T.MeshStandardMaterial, number>();
  const layer = 1;
  lights.children.forEach(o => o.layers.enable(layer));
  model.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const m = o.material;
    if (live.has(o) || !(m instanceof T.MeshStandardMaterial) || m.transparent) {
      for (const material of Array.isArray(m) ? m : [m]) occlusion.attach(material);
    } else {
      fixed.push(o);
      finishes.set(m, m.emissiveIntensity);
      o.layers.enable(layer);
    }
  });
  // Three r170 uses the display transform for XR-style presentation surfaces.
  // Store display RGB once, then copy pixels without another tone mapping pass.
  const target = Object.assign(new T.WebGLRenderTarget(1, 1, {
    samples: Math.min(4, renderer.capabilities.maxSamples),
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    colorSpace: T.SRGBColorSpace, internalFormat: 'RGBA8',
    minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  }), { isXRRenderTarget: true });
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
      if (!real) valid = false;
      renderer.render(scene, camera);
      return;
    }
    if (!attached) {
      for (const root of scene.children) {
        if (root === lights || root === model) continue;
        root.traverse(o => {
          if (o instanceof T.Sprite || o instanceof T.Mesh) occlusion.attach(o.material);
        });
      }
      attached = true;
    }
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    renderer.getCurrentViewport(viewport);
    if (!view.equals(previous) || viewport.z > 2560 || viewport.w > 1440) {
      previous.copy(view);
      valid = false;
      renderer.render(scene, camera);
      return;
    }
    for (const [material, last] of finishes) {
      if (last !== material.emissiveIntensity) {
        finishes.set(material, material.emissiveIntensity);
        valid = false;
      }
    }
    if (!valid || viewport.z !== target.width || viewport.w !== target.height) {
      target.setSize(viewport.z, viewport.w);
      const mask = camera.layers.mask;
      try {
        camera.layers.set(layer);
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
        valid = true;
      } finally {
        renderer.setRenderTarget(null);
        camera.layers.mask = mask;
      }
    }
    const background = scene.background;
    try {
      scene.background = null;
      for (const mesh of fixed) mesh.layers.disable(0);
      quad.render(renderer);
      occlusion.begin(target, viewport);
      renderer.render(scene, camera);
    } finally {
      occlusion.end();
      for (const mesh of fixed) mesh.layers.enable(0);
      scene.background = background;
    }
  }
  return { draw, dispose() { quad.dispose(); copy.dispose(); target.dispose(); } };
}
