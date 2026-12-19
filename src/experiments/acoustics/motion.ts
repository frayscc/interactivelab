import * as T from 'three';

/**
 * Move only the inside of the corrugated suspension and only the coil end
 * of each tinsel lead. Weights are measured on the original CAD in world
 * space, before quantized coordinates are replaced with floating point.
 */
export class Flexure {
  private readonly rest: Float32Array;
  private readonly coefficient: Float32Array;
  private readonly position: T.Float32BufferAttribute;

  constructor(mesh: T.Mesh, cx: number, microphone: boolean, suspension: boolean) {
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry;
    const original = geometry.getAttribute('position');
    this.rest = new Float32Array(original.count * 3);
    this.coefficient = new Float32Array(this.rest.length);
    const point = new T.Vector3();
    const inverse = mesh.matrixWorld.clone().invert();
    const unit = new T.Vector3(0.001, 0, 0).applyMatrix4(inverse).sub(new T.Vector3().applyMatrix4(inverse));
    for (let i = 0; i < original.count; i++) {
      point.fromBufferAttribute(original, i).toArray(this.rest, 3 * i);
      point.applyMatrix4(mesh.matrixWorld).multiplyScalar(1000);
      const radius = Math.hypot(point.y - 78, point.z + 13);
      const weight = suspension
        ? 1 -
          (microphone
            ? T.MathUtils.smoothstep(radius, 13.1, 18.45)
            : T.MathUtils.smoothstep(radius, 40, 46.7))
        : T.MathUtils.smoothstep(point.x - cx, -10.2, -5.45);
      this.coefficient[3 * i] = weight * unit.x;
      this.coefficient[3 * i + 1] = weight * unit.y;
      this.coefficient[3 * i + 2] = weight * unit.z;
    }
    this.position = new T.Float32BufferAttribute(this.rest, 3).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius += 2.4 * unit.length();
  }

  update(mm: number) {
    const values = this.position.array;
    for (let i = 0; i < values.length; i++) values[i] = this.rest[i] + mm * this.coefficient[i];
    this.position.needsUpdate = true;
  }
}
