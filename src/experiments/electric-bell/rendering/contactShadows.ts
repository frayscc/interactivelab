import * as T from 'three';
import { rig } from '../../../core/ClassroomRig';
import { BELL_DIMENSIONS } from '../topology';

// A single transparent draw on the top of the wood. Only the footprints
// are approximate. Their centers, dimensions and heights use the live CAD
// transforms, so there is no baked-in switch, striker or vibrating gong.
export function contactShadows(meshes: ReadonlyMap<string, T.Mesh>) {
  const floor = BELL_DIMENSIONS.zBoard * 0.001;
  const [lx, ly, lz] = rig.key.position;
  const parts = ['bell_dome', 'armature_bar', 'hammer_ball', 'hammer_rod', 'switch_blade', 'switch_handle']
    .map(name => {
      const mesh = meshes.get(name)!;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      return { mesh, bounds: mesh.geometry.boundingBox!, dome: name === 'bell_dome' };
    });
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 footprint;
      varying vec2 falloff;
      void main(){
        footprint = position.xy;
        falloff = instanceColor.xy;
        gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 footprint;
      varying vec2 falloff;
      void main(){
        float edge = smoothstep(falloff.x, 1., length(footprint));
        gl_FragColor = vec4(.10, .056, .025, (1.-edge)*falloff.y);
      }`,
  });
  const shadow = new T.InstancedMesh(new T.PlaneGeometry(2, 2), material, parts.length);
  shadow.instanceMatrix.setUsage(T.DynamicDrawUsage);
  shadow.frustumCulled = false;
  shadow.renderOrder = -1;
  shadow.visible = false;
  const box = new T.Box3(), center = new T.Vector3(), size = new T.Vector3();
  const pose = new T.Matrix4(), attr = new T.Color();
  return {
    material,
    show(scene: T.Scene) {
      if (!shadow.parent) scene.add(shadow);
      shadow.visible = true;
      for (let i = 0; i < parts.length; i++) {
        const { mesh, bounds, dome } = parts[i];
        mesh.updateWorldMatrix(true, false);
        box.copy(bounds).applyMatrix4(mesh.matrixWorld);
        box.getCenter(center);
        box.getSize(size);
        const height = Math.max(0, center.y - floor);
        const penumbra = 0.001 + height * 0.25;
        const offset = height * (dome ? 0.8 : 1) / ly;
        pose.set(
          size.x / 2 + penumbra, 0, 0, center.x - lx * offset,
          0, 0, 1, floor + 0.00004,
          0, -size.z / 2 - penumbra, 0, center.z - lz * offset,
          0, 0, 0, 1,
        );
        shadow.setMatrixAt(i, pose);
        const alpha = dome ? 0.34 : Math.min(0.31, size.z / (size.z + penumbra) * 0.38);
        shadow.setColorAt(i, attr.setRGB(dome ? 0.69 : 0.15, alpha, 0));
      }
      shadow.instanceMatrix.needsUpdate = true;
      shadow.instanceColor!.needsUpdate = true;
    },
    hide() { shadow.visible = false; },
    dispose() {
      shadow.removeFromParent();
      shadow.dispose();
      shadow.geometry.dispose();
      material.dispose();
    },
  };
}
