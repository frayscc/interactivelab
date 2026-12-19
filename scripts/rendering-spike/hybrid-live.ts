import * as T from "three";
import { baked, cubeSize } from "./classroom";
import { staticShadows } from "./classroom-shadows";
import { trace } from "./optics";
type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Patch = (u: Record<string, T.IUniform>) => {
  uniforms: string;
  code: string;
};
export type LiveSet = { forMesh: Map<string, Patch>; dispose: () => void };
export type Audit = {
  mode: string;
  staticNames: string[];
  dynamicNames: string[];
  updates: number;
  probeUpdates: Record<string, number>;
  forceRefresh: () => void;
  atlas: number;
  probes: string[];
};
// Each live cube has premultiplied RGB and a transparent background. Its
// pixels replace the occluded part of a static Cycles reflection. No feedback
// from the previous frame or recursive camera renders.
export function liveReflections(
  model: T.Group,
  lights: T.Group,
  byName: Map<string, Mesh>,
  probes: { id: string; position: T.Vector3Tuple; receivers: string[] }[],
  audit: Audit,
  fade: { value: number },
): LiveSet {
  const refreshShadows = baked
    ? staticShadows(
        lights.children.filter(
          (o) => o instanceof T.DirectionalLight && o.castShadow,
        ) as T.DirectionalLight[],
        model,
        audit.dynamicNames.map((n) => byName.get(n)!),
      )
    : null;
  const arm = [
    "armature_bar",
    "armature_rivets",
    "hammer_rod",
    "hammer_ball",
    "spring_strip",
    "contact_leaf_strip",
    "contact_pad",
  ];
  const blade = ["switch_blade", "switch_handle"];
  const contributors: Record<string, string[]> = {
    dome: arm,
    hammer: ["bell_dome"],
    coilL: [...arm, "bell_dome"],
    coilR: [...arm, "bell_dome"],
    switch: blade,
    battery: blade,
    contact: [...arm, "contact_screw001"],
  };
  const ball = byName.get("hammer_ball")!;
  ball.geometry.computeBoundingBox();
  const center = ball.geometry.boundingBox!.getCenter(new T.Vector3());
  const current = new T.Vector3();
  const zones = probes.map(({ id, position, receivers }) => {
    audit.probeUpdates[id] = 0;
    const target = new T.WebGLCubeRenderTarget(cubeSize, {
      type: T.HalfFloatType,
      generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter,
    });
    const camera = new T.CubeCamera(0.00018, 0.29, target);
    camera.position.fromArray(position);
    if (id === "switch" || id === "contact") camera.position.y += 0.006;
    const scene = new T.Scene();
    const fill = lights.clone(true);
    fill.children.forEach((light) => (light.castShadow = false));
    scene.add(fill);
    const pairs = contributors[id].map((name) => {
      const src = byName.get(name)!;
      const copy = new T.Mesh(src.geometry, src.material.clone());
      if (copy.material instanceof T.MeshPhysicalMaterial)
        copy.material.anisotropy = 0;
      // The precise sphere hit replaces this contribution on the bell in D+.
      if (trace && id === "dome" && name === "hammer_ball")
        copy.visible = false;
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
  Object.assign(audit, { targets: () => zones.map((z) => [z.id, z.target]) });
  const forMesh = new Map<string, Patch>();
  for (const z of zones) {
    if (z.id === "coilR") continue;
    const right = z.id === "coilL" ? zones.find((v) => v.id === "coilR") : null;
    for (const name of z.receivers)
      forMesh.set(name, (u) => {
        let uniforms = "uniform samplerCube movingMap;\n";
        u.movingMap = { value: z.target.texture };
        let code = "vec3 movingRay=reflectVec;float pixelScale=1.;\n";
        if (z.id === "dome") {
          uniforms += "uniform vec3 ballCenter;uniform vec3 liveOrigin;\n";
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
          "float level=clamp(log2(max(1., 110.*pixelScale*roughness*roughness)),0.,7.); vec4 moving=textureLod(movingMap,movingRay,level);\n";
        if (right) {
          u.movingRight = { value: right.target.texture };
          uniforms += "uniform samplerCube movingRight;\n";
          code +=
            "if(point.x>-.004) moving=textureLod(movingRight,movingRay,level);\n";
        }
        code += "localColor=localColor*(1.-moving.a)+moving.rgb;\n";
        return { uniforms, code };
      });
  }
  let force = true;
  audit.forceRefresh = () => {
    force = true;
  };
  const saved = new T.Color(),
    transparent = new WeakMap<T.Material, boolean>();
  model.addEventListener("added", () => {
    const scene = model.parent as T.Scene;
    const prior = scene.onBeforeRender;
    scene.onBeforeRender = function (...args) {
      prior.apply(scene, args);
      const r = args[0];
      // A pose change may only be a sub-millimetre vibration. Every requested
      // stage frame gets a fresh shadow map. The stage itself stays on demand.
      r.shadowMap.needsUpdate = true;
      for (const mesh of byName.values()) {
        const mat = mesh.material;
        if (transparent.get(mat) !== mat.transparent) {
          mat.needsUpdate = true;
          transparent.set(mat, mat.transparent);
        }
      }
      fade.value =
        1 - T.MathUtils.smoothstep(model.userData.bellMorph ?? 0, 0.001, 0.35);
      if (!fade.value) {
        // Mode transitions can change visibility without moving a single
        // transform. Drop both the dirty rectangle and the static cache.
        refreshShadows?.(r, scene, args[2], true);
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
          const follow = id === "hammer";
          if (
            !force &&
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
          audit.probeUpdates[id]++;
          audit.updates++;
        }
        force = false;
      } finally {
        r.setRenderTarget(old);
        r.autoClear = auto;
        r.setClearColor(saved, alpha);
        r.shadowMap.needsUpdate = true;
        refreshShadows?.(r, scene, args[2], refreshAll);
      }
    };
    model.addEventListener("removed", () => {
      scene.onBeforeRender = prior;
    });
  });
  return {
    forMesh,
    dispose() {
      for (const { target, pairs } of zones) {
        target.dispose();
        pairs.forEach(({ copy }) => copy.material.dispose());
      }
    },
  };
}
