import * as T from 'three';
import { gongSurface } from '../experiments/electric-bell/rendering/gong';
import type { cachedOcclusion } from '../experiments/electric-bell/rendering/occlusion';

// For a moving camera, the lighting on the flat part of the wooden base
// can be sampled in table coordinates. Keep the original, high detail
// material for bevels, magnification, highlights and stationary views.
function boardLight(
  renderer: T.WebGLRenderer,
  board: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>,
  lights: T.Group,
  key: T.DirectionalLight,
) {
  const original = board.material;
  const light = new T.WebGLRenderTarget(2048, 1344, {
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    depthBuffer: false,
  });
  const bake = original.clone();
  bake.fog = false;
  bake.toneMapped = false;
  bake.onBeforeCompile = (shader) => {
    // Store diffuse in linear light and N.L times shadow in alpha.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      gl_FragColor = vec4(totalDiffuse,
        clamp(dot(normal, directionalLights[0].direction),0.,1.) *
        directLight.color.r / directionalLights[0].color.r);
    `,
    );
  };
  const bounds = new T.Box3().setFromObject(board);
  const top = new T.OrthographicCamera(bounds.min.x, bounds.max.x, -bounds.min.z, -bounds.max.z, 0.01, 2);
  top.position.set(0, 1, 0);
  top.up.set(0, 0, -1);
  top.lookAt(0, 0, 0);
  top.layers.set(3);
  board.layers.enable(3);
  lights.children.forEach((o) => {
    if (o instanceof T.Light) o.layers.enable(3);
  });
  const lit = original.clone();
  const uv = new T.Vector4(
    1 / (bounds.max.x - bounds.min.x),
    -1 / (bounds.max.z - bounds.min.z),
    -bounds.min.x / (bounds.max.x - bounds.min.x),
    bounds.max.z / (bounds.max.z - bounds.min.z),
  );
  lit.onBeforeCompile = (shader) => {
    shader.uniforms.woodLight = { value: light.texture };
    shader.uniforms.woodUv = { value: uv };
    shader.vertexShader =
      'varying vec3 woodCoord; uniform vec4 woodUv;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      woodCoord = vec3((modelMatrix*vec4(transformed,1.)).xz*woodUv.xy+woodUv.zw,normal.y);
      #include <project_vertex>
    `,
      );
    shader.fragmentShader =
      'varying vec3 woodCoord; uniform sampler2D woodLight;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        if (woodCoord.z > .999) {
          vec4 baked = texture2D(woodLight,woodCoord.xy);
          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewPosition);
          vec3 L = directionalLights[0].direction;
          float rough = texture2D(roughnessMap,vRoughnessMapUv).g;
          float a2 = pow4(rough);
          float nh = saturate(dot(normalize(V+L),N));
          float b = nh*nh*(a2-1.)+1.;
          float nv = max(dot(N,V),.05);
          float nl = saturate(dot(N,L));
          float vis = .5/(nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
          vec3 rgb = baked.rgb + directionalLights[0].color *
            (.04*RECIPROCAL_PI*baked.a*vis*a2/(b*b));
          gl_FragColor=vec4(rgb,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
          return;
        }
        #include <map_fragment>
      `,
      );
  };
  let baked = false;
  function use(scene: T.Scene) {
    // The first full scene render must include every shadow caster. A
    // board-only pass must never consume a pending VSM update.
    if (!key.shadow.map || key.shadow.needsUpdate || renderer.shadowMap.needsUpdate) return;
    if (!baked) {
      const bg = scene.background;
      try {
        board.material = bake;
        scene.background = null;
        renderer.setRenderTarget(light);
        renderer.clear();
        renderer.render(scene, top);
        baked = true;
      } finally {
        renderer.setRenderTarget(null);
        scene.background = bg;
        board.material = original;
      }
    }
    if (!original.transparent && (!original.emissiveIntensity || !original.emissive.getHex()))
      board.material = lit;
  }
  return {
    use,
    reset() {
      board.material = original;
    },
    dispose() {
      lit.dispose();
      bake.dispose();
      light.dispose();
    },
  };
}

export function studioPresentation(
  renderer: T.WebGLRenderer,
  model: T.Group,
  lights: T.Group,
  key: T.DirectionalLight,
) {
  const board = model.getObjectByName('base_board');
  const wood =
    board instanceof T.Mesh && board.material instanceof T.MeshStandardMaterial && board.material.roughnessMap
      ? boardLight(renderer, board, lights, key)
      : null;
  const dome = model.getObjectByName('bell_dome');
  const gong = dome instanceof T.Mesh ? gongSurface(renderer, dome, true) : null;
  const brass = dome instanceof T.Mesh ? dome.material : null;
  if (gong) {
    dome!.layers.enable(4);
    lights.children.forEach((o) => {
      if (o instanceof T.Light) o.layers.enable(4);
    });
  }
  let brightness = -1;
  return {
    attach(occlusion: ReturnType<typeof cachedOcclusion>) {
      if (gong) occlusion.attach(gong.material);
    },
    full(scene: T.Scene, camera: T.Camera) {
      try {
        if (camera instanceof T.PerspectiveCamera && camera.position.length() > 0.24) wood?.use(scene);
        renderer.render(scene, camera);
      } finally {
        wood?.reset();
      }
    },
    live(scene: T.Scene, camera: T.Camera, view: T.Matrix4, viewport: T.Vector4, build: boolean) {
      if (!gong || !(dome instanceof T.Mesh) || !dome.visible) return;
      if (build || brightness !== brass.emissiveIntensity) {
        const mask = camera.layers.mask;
        try {
          camera.layers.set(4);
          gong.capture(scene, camera, view, viewport.z, viewport.w);
          brightness = brass.emissiveIntensity;
        } finally {
          dome.visible = true;
          camera.layers.mask = mask;
        }
      }
      gong.apply();
    },
    reset() {
      if (gong && dome instanceof T.Mesh) dome.material = brass;
    },
    dispose() {
      wood?.dispose();
      gong?.dispose();
    },
  };
}
