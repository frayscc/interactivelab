import * as THREE from "three";

// The CAD spindle passes through the mesh origin along local Y. Project its
// circumferential direction into the actual glTF TBN, preserving the normal map,
// original tangent.w, UV transforms and the anisotropy map's radial B falloff.
export function orientBrass(
  mesh: THREE.Mesh,
  mode: "project" | "flip",
  amount: number,
) {
  const m = mesh.material as THREE.MeshPhysicalMaterial;
  m.anisotropy = amount;
  if (amount === 0) return;
  const rg = "normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) )";
  const chunk = THREE.ShaderChunk.lights_physical_fragment;
  if (!chunk.includes(rg)) throw new Error("Expected r170 anisotropy shader");
  m.onBeforeCompile = (shader) => {
    if (mode === "project") {
      shader.vertexShader =
        "varying vec2 vSpunAxis;\n" +
        shader.vertexShader.replace(
          "#include <normal_vertex>",
          `#include <normal_vertex>
         vec3 axis = vec3(-position.z, 0.0, position.x);
         vec3 tSpun = normalize(tangent.xyz);
         vec3 bSpun = normalize(cross(normal, tSpun)) * tangent.w;
         vSpunAxis = vec2(dot(axis, tSpun), dot(axis, bSpun));`,
        );
      shader.fragmentShader =
        "varying vec2 vSpunAxis;\n" + shader.fragmentShader;
    }
    const axis =
      mode === "flip"
        ? "(vec2(-1.0,1.0) * " + rg + ")"
        : "normalize(vSpunAxis + vec2(1.e-8, 0.0))";
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_fragment>",
      chunk.replace(rg, axis),
    );
  };
  m.customProgramCacheKey = () => "bell-spun-" + mode;
  m.needsUpdate = true;
}
