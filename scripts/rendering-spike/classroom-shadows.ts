import * as T from "three";
import { counters } from "./classroom";
// Pre-render the static depth fields in light space on the target GPU,
// using exactly the same depth packing, projection and material as the live pass.
// Keep unaffected texels, clearing and replaying all casters inside the
// UNION of the previous and current moving footprints (including occluders).
export function staticShadows(
  lights: T.DirectionalLight[],
  model: T.Group,
  actors: T.Mesh[],
) {
  const history = actors.map((mesh) => ({
    mesh,
    prior: new T.Matrix4(),
    bounds: new T.Box3(),
  }));
  const bounds = new T.Box3(),
    scratch = new T.Box3();
  let valid = false;
  return (
    r: T.WebGLRenderer,
    scene: T.Scene,
    camera: T.Camera,
    force: boolean,
  ) => {
    const original = r.shadowMap.render;
    // The renderer only establishes a valid render state after scene.onBeforeRender.
    r.shadowMap.render = function (list, root, cam) {
      r.shadowMap.render = original;
      update();
      original.call(r.shadowMap, list, root, cam);
    };
    function update() {
      const full = () => {
        for (const light of lights)
          if (light.shadow.map) light.shadow.map.scissorTest = false;
        r.shadowMap.needsUpdate = true;
      };
      if (model.userData.bellMorph > 0 || !r.shadowMap.enabled) {
        valid = false;
        full();
        counters.fullShadows++;
        return;
      }
      const cold = !valid || lights.some((l) => !l.shadow.map);
      if (cold) {
        const flags = actors.map((o) => o.castShadow);
        try {
          actors.forEach((o) => (o.castShadow = false));
          full();
          r.shadowMap.render(lights, scene, camera);
          counters.rebakes++;
        } finally {
          actors.forEach((o, i) => (o.castShadow = flags[i]));
        }
      }
      bounds.makeEmpty();
      for (const h of history) {
        const o = h.mesh;
        if (!cold && h.prior.equals(o.matrixWorld)) continue;
        if (!cold) bounds.union(h.bounds);
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        h.bounds.copy(o.geometry.boundingBox!).applyMatrix4(o.matrixWorld);
        h.prior.copy(o.matrixWorld);
        bounds.union(h.bounds);
      }
      valid = true;
      if (force && !cold) {
        full();
        counters.fullShadows++;
        return;
      }
      if (bounds.isEmpty()) {
        r.shadowMap.needsUpdate = false;
        counters.stillShadows++;
        return;
      }
      r.shadowMap.needsUpdate = true;
      for (const light of lights) {
        const shadow = light.shadow,
          target = shadow.map!;
        const w = target.width,
          h = target.height;
        scratch.copy(bounds).applyMatrix4(shadow.matrix);
        const x = Math.max(0, Math.floor(scratch.min.x * w) - 4),
          y = Math.max(0, Math.floor(scratch.min.y * h) - 4);
        const width = Math.min(w, Math.ceil(scratch.max.x * w) + 4) - x;
        const height = Math.min(h, Math.ceil(scratch.max.y * h) + 4) - y;
        if (width <= 0 || height <= 0) {
          full();
          counters.fullShadows++;
          return;
        }
        target.scissor.set(x, y, width, height);
        target.scissorTest = true;
        counters.partialShadows++;
        counters.area += (width * height) / (w * h);
      }
    }
  };
}
