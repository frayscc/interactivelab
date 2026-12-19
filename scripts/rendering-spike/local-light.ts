import * as THREE from "three";

// Approximate the fraction of the receiver's hemisphere obscured by a
// parallel circular opening. Derive pose and dimensions from the source mesh,
// including the gong's live vibration. Only modulate the indirect component.
export function diskOcclusion(
  receiver: THREE.Mesh,
  obstruction: THREE.Mesh,
  transmission: number,
) {
  const m = receiver.material as THREE.MeshStandardMaterial;
  const previous = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  const disk = new THREE.Vector4();
  const local = new THREE.Vector3();
  if (!obstruction.geometry.boundingBox)
    obstruction.geometry.computeBoundingBox();
  const bounds = obstruction.geometry.boundingBox!;
  const centre = bounds.getCenter(new THREE.Vector3());
  centre.y = bounds.min.y;
  const radius = (bounds.max.x - bounds.min.x) / 2;
  function updateDisk() {
    local.copy(centre).applyMatrix4(obstruction.matrixWorld);
    const e = obstruction.matrixWorld.elements;
    disk.set(local.x, local.y, local.z, radius * Math.hypot(e[0], e[1], e[2]));
  }
  updateDisk();
  const onDraw = receiver.onBeforeRender;
  receiver.onBeforeRender = function (
    renderer,
    scene,
    camera,
    geometry,
    material,
    group,
  ) {
    onDraw.call(receiver, renderer, scene, camera, geometry, material, group);
    updateDisk();
  };
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(m, shader, renderer);
    shader.uniforms.uOccDisk = { value: disk };
    shader.fragmentShader =
      "uniform vec4 uOccDisk;\n" +
      shader.fragmentShader.replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
      vec3 delta = cameraPosition - vViewPosition * mat3(viewMatrix) - uOccDisk.xyz;
      float dr2 = dot(delta.xz,delta.xz);
      float h2 = max(1.e-9, delta.y*delta.y);
      float R2 = uOccDisk.w * uOccDisk.w;
      float k = dr2+h2-R2;
      float formFactor = .5*(1.-k*inversesqrt(k*k + 4.*R2*h2));
      float visibility = 1. - formFactor * ${(1 - transmission).toFixed(3)};
      reflectedLight.indirectDiffuse *= visibility;
      reflectedLight.indirectSpecular *= visibility;`,
      );
  };
  m.customProgramCacheKey = () => key + "-disk-" + transmission;
  m.needsUpdate = true;
}

// Limit live reflection work to the solid angle occupied by the moving bell.
// Render its actual GLB surfaces once per changed relative pose. A transparent,
// premultiplied patch replaces that part of the static PMREM on the hammer.
export function reflectGong(
  model: THREE.Group,
  lights: THREE.Group,
  probes: BellProbes,
  table: THREE.Material,
) {
  const hammer = model.getObjectByName("hammer_ball") as THREE.Mesh;
  const dome = model.getObjectByName("bell_dome") as THREE.Mesh;
  const cap = model.getObjectByName("bell_cap_nut") as THREE.Mesh;
  const target = new THREE.WebGLRenderTarget(192, 192, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cam = new THREE.PerspectiveCamera(154, 1, 0.00025, 0.14);
  const source = new THREE.Scene();
  const fill = lights.clone(true);
  fill.children.forEach((l) => (l.castShadow = false));
  source.add(fill);
  const objects = [dome, cap].map((o) => {
    const copy = new THREE.Mesh(
      o.geometry,
      (o.material as THREE.MeshStandardMaterial).clone(),
    );
    copy.material.envMap = probes.get("bell_dome")!.texture;
    if (copy.material instanceof THREE.MeshPhysicalMaterial)
      copy.material.anisotropy = 0;
    copy.matrixAutoUpdate = false;
    source.add(copy);
    return copy;
  });
  const center = new THREE.Vector3(),
    aim = new THREE.Vector3();
  const prevBall = new THREE.Matrix4();
  const projection = new THREE.Matrix4();
  const savedColor = new THREE.Color();
  hammer.geometry.computeBoundingBox();
  const localBall = hammer.geometry.boundingBox!.getCenter(new THREE.Vector3());
  let count = 0;
  model.addEventListener("added", () => {
    const scene = model.parent as THREE.Scene;
    const original = scene.onBeforeRender;
    scene.onBeforeRender = function (
      renderer,
      renderScene,
      camera,
      geometry,
      material,
      group,
    ) {
      original.call(
        scene,
        renderer,
        renderScene,
        camera,
        geometry,
        material,
        group,
      );
      if (
        !hammer.visible ||
        !dome.visible ||
        (hammer.material as THREE.Material).opacity < 0.99 ||
        (prevBall.equals(hammer.matrixWorld) &&
          objects[0].matrix.equals(dome.matrixWorld))
      )
        return;
      prevBall.copy(hammer.matrixWorld);
      objects[0].matrix.copy(dome.matrixWorld);
      objects[1].matrix.copy(cap.matrixWorld);
      objects[0].matrixWorldNeedsUpdate =
        objects[1].matrixWorldNeedsUpdate = true;
      center.copy(localBall).applyMatrix4(hammer.matrixWorld);
      cam.position.copy(center);
      cam.lookAt(aim.setFromMatrixPosition(dome.matrixWorld));
      cam.updateMatrixWorld();
      projection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const oldTarget = renderer.getRenderTarget(),
        dirty = renderer.shadowMap.needsUpdate;
      const oldAlpha = renderer.getClearAlpha();
      renderer.getClearColor(savedColor);
      try {
        renderer.shadowMap.needsUpdate = false;
        renderer.setRenderTarget(target);
        renderer.setClearColor(0, 0);
        renderer.clear();
        renderer.render(source, cam);
        hammer.userData.probeUpdates = ++count;
      } finally {
        renderer.setRenderTarget(oldTarget);
        renderer.setClearColor(savedColor, oldAlpha);
        renderer.shadowMap.needsUpdate = dirty;
      }
    };
    model.addEventListener("removed", () => {
      scene.onBeforeRender = original;
    });
  });
  table.addEventListener("dispose", () => {
    target.dispose();
    objects.forEach((o) => o.material.dispose());
  });
  const first = hammer.onBeforeRender;
  hammer.onBeforeRender = function (...args) {
    hammer.onBeforeRender = first;
    first.apply(hammer, args);
    const m = hammer.material as THREE.MeshStandardMaterial;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uGongView = { value: projection };
      shader.uniforms.uGongMap = { value: target.texture };
      const sample = "return envMapColor.rgb * envMapIntensity;";
      const original = THREE.ShaderChunk.envmap_physical_pars_fragment;
      if (!original.includes(sample)) throw new Error("Expected r170 PMREM");
      shader.fragmentShader =
        "uniform mat4 uGongView;\nuniform sampler2D uGongMap;\n" +
        shader.fragmentShader.replace(
          "#include <envmap_physical_pars_fragment>",
          original.replace(
            sample,
            `vec4 clip = uGongView * vec4(reflectVec, 0.);
           vec2 projected = clip.xy / max(clip.w,.0001);
           float edge = max(abs(projected.x),abs(projected.y));
           vec4 gong = textureLod(uGongMap, projected * .5 + .5, clamp(roughness * 13.,.8,3.));
           gong *= (1. - smoothstep(.86,1.,edge)) * step(.0001,clip.w);
           return envMapColor.rgb * envMapIntensity * (1. - gong.a) + gong.rgb;`,
          ),
        );
    };
    m.customProgramCacheKey = () => "bell-hammer-reflection";
    m.needsUpdate = true;
  };
}
type BellProbes = ReadonlyMap<string, THREE.WebGLRenderTarget>;

// Parallax is significant when the rim is only a few centimetres from the
// windings. Reproject the PMREM lookup to the GLB's near winding plane within
// its angular extent. Keep distant lighting directions untouched.
export function correctDomeProbe(dome: THREE.Mesh, coil: THREE.Object3D) {
  const m = dome.material as THREE.MeshPhysicalMaterial;
  const previous = m.onBeforeCompile,
    key = m.customProgramCacheKey();
  const origin = new THREE.Box3()
    .setFromObject(dome)
    .getCenter(new THREE.Vector3());
  const bounds = new THREE.Box3().setFromObject(coil);
  const face = bounds.getCenter(new THREE.Vector3());
  const halfSize = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  face.x = bounds.max.x - 0.4 * halfSize.y;
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(m, shader, renderer);
    shader.uniforms.uOrigin = { value: origin };
    shader.uniforms.uCoil = { value: face };
    shader.uniforms.uExtent = {
      value: new THREE.Vector2(halfSize.y, halfSize.z),
    };
    const original = THREE.ShaderChunk.envmap_physical_pars_fragment;
    const sample =
      "vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );";
    if (!original.includes(sample)) throw new Error("Expected r170 IBL");
    shader.fragmentShader =
      "uniform vec3 uOrigin, uCoil;\nuniform vec2 uExtent;\n" +
      shader.fragmentShader.replace(
        "#include <envmap_physical_pars_fragment>",
        original.replace(
          sample,
          `vec3 point = cameraPosition - vViewPosition * mat3(viewMatrix);
        float t = (point.x - uCoil.x) / max(.001,-reflectVec.x);
        vec3 hit = point + t * reflectVec;
        vec2 footprint = abs(hit.yz - uCoil.yz) / uExtent;
        float weight = (1.-smoothstep(.96,1.7,max(footprint.x,footprint.y))) * smoothstep(.4,.7,-reflectVec.x);
        vec3 adjusted = normalize(mix(reflectVec, normalize(hit - uOrigin), weight));
        float blur = roughness * mix(1.,clamp(t/(uOrigin.x-uCoil.x),.6,1.),weight);
        vec4 envMapColor = textureCubeUV(envMap,envMapRotation * adjusted,blur);`,
        ),
      );
  };
  m.customProgramCacheKey = () => key + "-winding-plane";
  m.needsUpdate = true;
}
