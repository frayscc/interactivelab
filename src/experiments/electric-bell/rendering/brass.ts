import * as THREE from 'three';

// The CAD spindle passes through the mesh origin along local Y. Project its
// circumferential direction into the actual glTF TBN, preserving the normal map,
// original tangent.w, UV transforms and the anisotropy map's radial B falloff.
export function orientBrass(mesh: THREE.Mesh) {
  const m = mesh.material as THREE.MeshPhysicalMaterial;

  const rg = 'normalize( 2.0 * anisotropyPolar.rg - vec2( 1.0 ) )';
  const chunk = THREE.ShaderChunk.lights_physical_fragment;
  if (!chunk.includes(rg)) throw new Error('Expected r170 anisotropy shader');
  m.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec2 vSpunAxis;\n' +
      shader.vertexShader.replace(
        '#include <normal_vertex>',
        `#include <normal_vertex>
         vec3 axis = vec3(-position.z, 0.0, position.x);
         vec3 tSpun = normalize(tangent.xyz);
         vec3 bSpun = normalize(cross(normal, tSpun)) * tangent.w;
         vSpunAxis = vec2(dot(axis, tSpun), dot(axis, bSpun));`,
      );
    shader.fragmentShader = 'varying vec2 vSpunAxis;\n' + shader.fragmentShader;
    const axis = 'normalize(vSpunAxis + vec2(1.e-8, 0.0))';
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_fragment>',
      chunk.replace(rg, axis),
    );
  };
  m.customProgramCacheKey = () => 'bell-spun';
  m.needsUpdate = true;
}
// Approximate the fraction of the receiver's hemisphere obscured by a
// parallel circular opening. Derive pose and dimensions from the source mesh,
// including the gong's live vibration. Only modulate the indirect component.
export function diskOcclusion(receiver: THREE.Mesh, obstruction: THREE.Mesh, transmission: number) {
  const m = receiver.material as THREE.MeshStandardMaterial;
  const previous = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  const disk = new THREE.Vector4();
  const local = new THREE.Vector3();
  if (!obstruction.geometry.boundingBox) obstruction.geometry.computeBoundingBox();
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
  receiver.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
    onDraw.call(receiver, renderer, scene, camera, geometry, material, group);
    updateDisk();
  };
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(m, shader, renderer);
    shader.uniforms.uOccDisk = { value: disk };
    shader.fragmentShader =
      'uniform vec4 uOccDisk;\n' +
      shader.fragmentShader.replace(
        '#include <aomap_fragment>',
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
  m.customProgramCacheKey = () => key + '-disk-' + transmission;
  m.needsUpdate = true;
}
