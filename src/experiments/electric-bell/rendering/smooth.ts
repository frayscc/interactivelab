import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { gongSurface } from './gong';
import { foreground } from './foreground';
import { cachedOcclusion } from './occlusion';
import { contactShadows } from './contactShadows';
import { softenReceiver } from '../../../core/ClassroomLighting';

type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;

// Keep the existing surface maps, local prefiltered reflections and baked
// indirect lighting. One evaluation per light, no recursive reflection paths.
function lightweight(source: T.MeshStandardMaterial, lut: T.Data3DTexture, sky: T.DataTexture,
                     samples: T.IUniform<number>) {
  const m = new T.MeshStandardMaterial().copy(source);
  m.toneMapped = false;
  m.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.displayTransform = { value: lut };
    shader.uniforms.exposure = { value: renderer.toneMappingExposure };
    // Both the cache and the default framebuffer store display RGB. This
    // avoids a half-float target and a second tone mapping pass on every frame.
    shader.fragmentShader = 'uniform highp sampler3D displayTransform; uniform float exposure;\n' +
      shader.fragmentShader.replace('#include <colorspace_fragment>', `
        vec3 logLight=log2(1.+4096.*max(vec3(0.),gl_FragColor.rgb*exposure));
        gl_FragColor.rgb=texture(displayTransform,(64.*clamp(logLight/20.,0.,1.)+.5)/65.).rgb;
      `);
    if (m.lightMap) {
      shader.uniforms.skyIrradiance = { value: sky };
      shader.fragmentShader = 'uniform sampler2D skyIrradiance;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_maps>',
          T.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );',
            'iblIrradiance += PI * texture2D(skyIrradiance,vLightMapUv).rgb;'));
    }
  };
  m.customProgramCacheKey = () => 'bell-lite-' + !!m.lightMap;
  softenReceiver(m, samples);
  return m;
}

// The board, wires and fixed hardware share a view-dependent color + depth
// snapshot. The depth test still resolves the real hammer behind the terminal,
// and current/field overlays are drawn live against that same depth.
export function createSmoothView(
  renderer: T.WebGLRenderer, model: T.Group, lights: T.Group, meshes: Map<string, Mesh>,
  dynamic: string[], lut: T.Data3DTexture, sky: T.DataTexture,
) {
  const samples = { value: 3 };
  const parts = [...meshes].map(([name, mesh]) => ({
    mesh, actor: dynamic.includes(name), original: mesh.material, visible: true, cast: true,
    lite: lightweight(mesh.material, lut, sky, samples),
  }));
  const contacts = contactShadows(meshes);
  const key = lights.children[0] as T.DirectionalLight;
  const actors = parts.filter(p => p.actor);
  const fixed = parts.filter(p => !p.actor);
  const occlusion = cachedOcclusion();
  const dome = meshes.get('bell_dome')!;
  const gong = gongSurface(renderer, dome);
  occlusion.attach(gong.material);
  for (const p of actors) occlusion.attach(p.lite);
  occlusion.attach(contacts.material);
  const fill = lights.children[1] as T.DirectionalLight;
  const viewport = new T.Vector4();
  const origin = new T.Vector2();
  const view = new T.Matrix4();
  const makeCache = () => ({
    valid: false,
    previous: new T.Matrix4(),
    backdrop: new T.WebGLRenderTarget(1, 1, {
      depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
      samples: Math.min(4, renderer.capabilities.maxSamples),
      minFilter: T.NearestFilter, magFilter: T.NearestFilter,
    }),
  });
  const main = makeCache(), lens = makeCache();
  const layer = foreground(renderer);
  const invalidateViews = () => {
    layer.restore();
    main.valid = lens.valid = false;
  };
  const blit = new T.ShaderMaterial({
    uniforms: {
      rgb: { value: main.backdrop.texture },
      origin: { value: origin },
    },
    depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      uniform vec2 origin;
      uniform sampler2D rgb;
      void main(){
        ivec2 pixel=ivec2(gl_FragCoord.xy-origin);
        gl_FragColor=texelFetch(rgb,pixel,0);
      }`,
  });
  const quad = new FullScreenQuad(blit);
  const copyBackground = () => {
    renderer.clear();
    quad.render(renderer);
  };
  const clear = new T.Color();
  let table: T.MeshStandardMaterial | undefined;
  let moving = false, reduced = false;
  let shadowReady = false;
  let overlays: T.Object3D | undefined;

  function draw(scene: T.Scene, camera: T.Camera, desk: T.Mesh, inset: boolean, pip: boolean) {
    const real = !model.userData.bellMorph;
    if (!moving || !real || pip) layer.restore();
    const background = scene.background;
    const deskMaterial = desk.material as T.MeshStandardMaterial;
    const deskVisible = desk.visible;
    if (!overlays) {
      overlays = scene.getObjectByName('electric_bell_overlays');
      overlays?.traverse(object => {
        if (object instanceof T.Mesh || object instanceof T.Sprite) occlusion.attach(object.material);
      });
    }
    const showOverlays = overlays?.visible;
    table ??= lightweight(deskMaterial, lut, sky, samples);
    table.aoMapIntensity = deskMaterial.aoMapIntensity;
    desk.material = table;
    // Only fixed geometry contributes to the cached shadow. Do not let
    // invalidations from the hammer cause a shadow pass or a stale silhouette.
    key.castShadow = real;
    fill.castShadow = false;
    // High quality uses a scissored shadow atlas. On entering smooth mode
    // the entire static depth map must be cleared before we reuse it.
    if (!shadowReady && key.shadow.map) key.shadow.map.scissorTest = false;
    renderer.shadowMap.needsUpdate = !shadowReady;
    try {
      for (const p of parts) {
        const { mesh, lite } = p;
        const src = mesh.material;
        p.original = src;
        p.visible = mesh.visible;
        p.cast = mesh.castShadow;
        if ((!p.actor || mesh === dome) && (lite.emissiveIntensity !== src.emissiveIntensity || !lite.emissive.equals(src.emissive))) {
          invalidateViews();
        }
        lite.emissive.copy(src.emissive);
        lite.emissiveIntensity = src.emissiveIntensity;
        lite.opacity = src.opacity;
        lite.depthWrite = src.depthWrite;
        if (lite.transparent !== src.transparent) {
          lite.transparent = src.transparent;
          lite.needsUpdate = true;
        }
        mesh.material = lite;
        if (p.actor) mesh.castShadow = false;
      }

      if (real) contacts.show(scene);
      // The inset uses a separate camera and scissor. Never overwrite the
      // main cache with its view, or sample one view through the other.
      if (!moving || !real || !overlays) {
        if (!real) invalidateViews();
        // Transitioning to the diagram moves the base and changes visibility.
        // Rebuild shadows on returning to the physical apparatus.
        if (!real) renderer.shadowMap.needsUpdate = false;
        renderer.render(scene, camera);
        shadowReady = real;
        return;
      }
      camera.updateMatrixWorld();
      view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const cache = inset ? lens : main;
      const { previous, backdrop } = cache;
      renderer.getCurrentViewport(viewport);
      if (!view.equals(previous) || viewport.z !== backdrop.width || viewport.w !== backdrop.height) {
        if (!inset) layer.restore();
        previous.copy(view);
        backdrop.setSize(viewport.z, viewport.w);
        cache.valid = false;
        // No offscreen pass while orbiting. Use this camera's actual geometry.
        renderer.render(scene, camera);
        shadowReady = true;
        return;
      }
      if (!cache.valid) {
        contacts.hide();
        overlays.visible = false;
        for (const p of actors) p.mesh.visible = false;
        if (background instanceof T.Color) scene.background = clear.copy(background).convertLinearToSRGB();
        renderer.setRenderTarget(backdrop);
        try {
          renderer.clear();
          renderer.render(scene, camera);
        } finally {
          renderer.setRenderTarget(null);
        }
        if (!inset) {
          scene.background = null;
          desk.visible = false;
          for (const p of fixed) p.mesh.visible = false;
          gong.capture(scene, camera, view, viewport.z, viewport.w);
        }
        for (const p of actors) p.mesh.visible = p.visible;
        overlays.visible = !!showOverlays;
        contacts.show(scene);
        cache.valid = shadowReady = true;
      }
      desk.visible = false;
      for (const p of fixed) p.mesh.visible = false;
      scene.background = null;
      origin.set(viewport.x, viewport.y);
      blit.uniforms.rgb.value = backdrop.texture;
      if (inset || pip) copyBackground();
      else layer.draw(view, viewport, copyBackground, reduced);
      if (!inset) gong.apply();
      occlusion.begin(backdrop, viewport);
      renderer.render(scene, camera);
    } finally {
      occlusion.end();
      scene.background = background;
      desk.visible = deskVisible;
      desk.material = deskMaterial;
      contacts.hide();
      key.castShadow = true;
      fill.castShadow = true;
      if (overlays) overlays.visible = !!showOverlays;
      for (const p of parts) {
        p.mesh.material = p.original;
        p.mesh.visible = p.visible;
        p.mesh.castShadow = p.cast;
      }
    }
  }

  return {
    draw,
    quality(active: boolean, level: number) {
      moving = active;
      reduced = active && level >= 2;
      samples.value = !active ? 8 : level === 0 ? 3 : level === 1 ? 2 : 1;
    },
    invalidate() { invalidateViews(); shadowReady = false; },
    dispose() {
      layer.restore();
      for (const p of parts) p.lite.dispose();
      gong.dispose();
      contacts.dispose();
      table?.dispose();
      main.backdrop.dispose();
      lens.backdrop.dispose();
      blit.dispose();
      quad.dispose();
    },
  };
}
