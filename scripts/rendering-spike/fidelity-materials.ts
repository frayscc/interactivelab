import * as THREE from "three";

export function tuneMaterials(model: THREE.Group) {
  const done = new Set<THREE.Material>();
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    if (done.has(m)) return;
    done.add(m);
    if (m.map && /battery_|engraved_brass|walnut_wood/.test(m.name)) {
      m.map.anisotropy = 8;
      m.map.needsUpdate = true;
    }
    switch (m.name.split(".")[0]) {
      case "polished_brass":
        m.anisotropy = 0.045;
        m.roughness = 0.94;
        break;
      case "enameled_copper":
        m.clearcoatRoughnessMap = m.roughnessMap;
        m.clearcoatRoughness = 0.8;
        m.clearcoat = 0.48;
        break;
      case "walnut_wood":
        m.aoMapIntensity = 1.23;
        m.clearcoat = 0.14;
        m.clearcoatRoughness = 0.42;
        break;
    }
  });
}
