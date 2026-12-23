import * as T from 'three';
import { staticShadows } from './shadows';
const cubeSize = 128;
// Only the switch and battery cubes follow the blade. During smooth motion
// skip arm-driven captures AND their shader reads, never reuse an old pose.
const followsArm = (id: string) => id !== 'switch' && id !== 'battery';

type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Patch = (u: Record<string, T.IUniform>) => {
  uniforms: string;
  code: string;
};
export type LiveSet = { forMesh: Map<string, Patch>; forceRefresh(): void; dispose(): void };
// Each live cube has premultiplied RGB and a transparent background. Its
// pixels replace the occluded part of a static Cycles reflection. No feedback
// from the previous frame or recursive camera renders.
export function liveReflections(
  model: T.Group,
  lights: T.Group,
  byName: Map<string, Mesh>,
  probes: { id: string; position: T.Vector3Tuple; receivers: string[] }[],
  dynamicNames: string[],
  fade: { value: number },
  fastMotion: T.IUniform<boolean>,
): LiveSet {
  const refreshShadows = staticShadows(
    lights.children.filter((o) => o instanceof T.DirectionalLight && o.castShadow) as T.DirectionalLight[],
    model,
    dynamicNames.map((n) => byName.get(n)!),
  );
  const arm = [
    'armature_bar',
    'armature_rivets',
    'hammer_rod',
    'hammer_ball',
    'spring_strip',
    'contact_leaf_strip',
    'contact_pad',
  ];
  const blade = ['switch_blade', 'switch_handle'];
  const contributors: Record<string, string[]> = {
    dome: arm,
    hammer: ['bell_dome'],
    coilL: [...arm, 'bell_dome'],
    coilR: [...arm, 'bell_dome'],
    switch: blade,
    battery: blade,
    contact: [...arm, 'contact_screw001'],
  };
  const ball = byName.get('hammer_ball')!;
  ball.geometry.computeBoundingBox();
  const center = ball.geometry.boundingBox!.getCenter(new T.Vector3());
  const current = new T.Vector3();
  const zones = probes.map(({ id, position, receivers }) => {
    const target = new T.WebGLCubeRenderTarget(cubeSize, {
      type: T.HalfFloatType,
      generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter,
    });
    const camera = new T.CubeCamera(0.00018, 0.29, target);
    camera.position.fromArray(position);
    if (id === 'switch' || id === 'contact') camera.position.y += 0.006;
    const scene = new T.Scene();
    const fill = lights.clone(true);
    fill.children.forEach((light) => (light.castShadow = false));
    scene.add(fill);
    const pairs = contributors[id].map((name) => {
      const src = byName.get(name)!;
      const copy = new T.Mesh(src.geometry, src.material.clone());
      if (copy.material instanceof T.MeshPhysicalMaterial) copy.material.anisotropy = 0;
      // The precise sphere hit replaces this contribution on the bell in D+.
      if (id === 'dome' && name === 'hammer_ball') copy.visible = false;
      copy.matrixAutoUpdate = false;
      scene.add(copy);
      return { src, copy };
    });
    return {
      id,
      receivers: receivers.filter((n) => !contributors[id].includes(n)),
      pairs,
      camera,
      scene,
      target,
    };
  });

  const forMesh = new Map<string, Patch>();
  for (const z of zones) {
    if (z.id === 'coilR') continue;
    const right = z.id === 'coilL' ? zones.find((v) => v.id === 'coilR') : null;
    for (const name of z.receivers)
      forMesh.set(name, (u) => {
        let uniforms = 'uniform samplerCube movingMap;\n';
        u.movingMap = { value: z.target.texture };
        let code = 'vec3 movingRay=reflectVec;float pixelScale=1.;\n';
        if (z.id === 'dome') {
          uniforms += 'uniform vec3 ballCenter;uniform vec3 liveOrigin;\n';
          u.ballCenter = { value: current };
          u.liveOrigin = { value: z.camera.position };
          code += `
          vec3 facing=normalize(ballCenter-liveOrigin);
          float travel=dot(ballCenter-point,facing)/max(.001,dot(facing,reflectVec));
          if(travel>0. && dot(facing,reflectVec)>.05){
            movingRay=normalize(point+reflectVec*travel-liveOrigin);
            pixelScale=clamp(travel/length(ballCenter-liveOrigin),.15,1.);
          }
        `;
        }
        code +=
          'float level=clamp(log2(max(1., 110.*pixelScale*roughness*roughness)),0.,7.); vec4 moving=textureLod(movingMap,movingRay,level);\n';
        if (right) {
          u.movingRight = { value: right.target.texture };
          uniforms += 'uniform samplerCube movingRight;\n';
          code += 'if(point.x>-.004) moving=textureLod(movingRight,movingRay,level);\n';
        }
        code += 'localColor=localColor*(1.-moving.a)+moving.rgb;\n';
        if (followsArm(z.id)) code = 'if(!bellFastMotion){' + code + '}\n';
        return { uniforms, code };
      });
  }
  let force = true;
  let skippedArm = false;

  const saved = new T.Color(),
    transparent = new WeakMap<T.Material, boolean>();
  model.addEventListener('added', () => {
    const scene = model.parent as T.Scene;
    const prior = scene.onBeforeRender;
    scene.onBeforeRender = function (...args) {
      prior.apply(scene, args);
      const r = args[0];
      // Capture the current pose before each visible stage draw, including PIP.
      r.shadowMap.needsUpdate = true;
      for (const mesh of byName.values()) {
        const mat = mesh.material;
        if (transparent.get(mat) !== mat.transparent) {
          mat.needsUpdate = true;
          transparent.set(mat, mat.transparent);
        }
      }
      fade.value = 1 - T.MathUtils.smoothstep(model.userData.bellMorph ?? 0, 0.001, 0.35);
      if (!fade.value) {
        // Mode transitions can change visibility without moving a single
        // transform. Drop both the dirty rectangle and the static cache.
        refreshShadows(r, scene, args[2], true);
        force = true;
        return;
      }
      current.copy(center).applyMatrix4(ball.matrixWorld);
      const refreshAll = force;
      const old = r.getRenderTarget(),
        alpha = r.getClearAlpha(),
        auto = r.autoClear;
      r.getClearColor(saved);
      try {
        r.shadowMap.needsUpdate = false;
        r.autoClear = true;
        r.setClearColor(0, 0);
        for (const { id, camera, pairs, scene: source } of zones) {
          if (fastMotion.value && followsArm(id)) continue;
          const follow = id === 'hammer';
          if (
            !force && !(skippedArm && followsArm(id)) &&
            (!follow || camera.position.equals(current)) &&
            pairs.every(({ src, copy }) => copy.matrix.equals(src.matrixWorld))
          )
            continue;
          if (follow) camera.position.copy(current);
          for (const { src, copy } of pairs) {
            copy.matrix.copy(src.matrixWorld);
            copy.matrixWorldNeedsUpdate = true;
          }
          camera.update(r, source);
        }
        skippedArm = fastMotion.value;
        force = false;
      } finally {
        r.setRenderTarget(old);
        r.autoClear = auto;
        r.setClearColor(saved, alpha);
        r.shadowMap.needsUpdate = true;
        refreshShadows(r, scene, args[2], refreshAll);
      }
    };
    model.addEventListener('removed', () => {
      scene.onBeforeRender = prior;
    });
  });
  return {
    forMesh,
    forceRefresh() {
      force = true;
    },
    dispose() {
      for (const { target, pairs } of zones) {
        target.dispose();
        pairs.forEach(({ copy }) => copy.material.dispose());
      }
    },
  };
}
