import * as T from 'three';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';

// Camera-facing marks are teaching overlays, not parts of the CAD apparatus.
// Keep one instance buffer per sign. Positive marks denote deficits or holes.
function signs(text: string, fill: string) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const c = canvas.getContext('2d')!;
  c.fillStyle = fill;
  c.strokeStyle = '#fff';
  c.lineWidth = 6;
  c.beginPath();
  c.arc(48, 48, 44, 0, 2 * Math.PI);
  c.fill();
  c.stroke();
  c.lineWidth = 10;
  c.beginPath();
  c.moveTo(24, 48);
  c.lineTo(72, 48);
  if (text === '+') {
    c.moveTo(48, 24);
    c.lineTo(48, 72);
  }
  c.stroke();
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.InstancedMesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
    64,
  );
}
export class Marks {
  readonly root = new T.Group();
  readonly electron = signs('−', '#0861cc');
  readonly hole = signs('+', '#d62e30');
  readonly arrows = new T.InstancedMesh(
    createSleekChevronGeometry(),
    new T.MeshBasicMaterial({
      color: 0xed7625,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
    64,
  );
  private m = new T.Matrix4();
  private p = new T.Vector3();
  private s = new T.Vector3();
  private q = new T.Quaternion();
  private axis = new T.Vector3(0, 0, 1);
  private camera!: T.Camera;
  constructor() {
    this.root.add(this.electron, this.hole, this.arrows);
    for (const batch of [this.electron, this.hole, this.arrows]) {
      batch.frustumCulled = false;
      batch.renderOrder = 35;
      batch.count = 0;
      batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    }
  }
  begin(cam: T.Camera) {
    this.camera = cam;
    this.electron.count = this.hole.count = this.arrows.count = 0;
  }
  sign(q: number, x: number, y: number, z: number, d = 7.5) {
    if (q === 0 || d <= 0) return;
    const batch = q > 0 ? this.hole : this.electron;
    this.m.compose(
      this.p.set(x, z, -y).multiplyScalar(0.001),
      this.camera.quaternion,
      this.s.setScalar(d * 0.001),
    );
    batch.setMatrixAt(batch.count++, this.m);
  }
  force(x: number, y: number, z: number, side: number) {
    this.m.compose(
      this.p.set(x, z, -y).multiplyScalar(0.001),
      this.q.setFromAxisAngle(this.axis, (-side * Math.PI) / 2),
      this.s.setScalar(2),
    );
    this.arrows.setMatrixAt(this.arrows.count++, this.m);
  }
  flush() {
    this.electron.instanceMatrix.needsUpdate =
      this.hole.instanceMatrix.needsUpdate =
      this.arrows.instanceMatrix.needsUpdate =
        true;
  }
  dispose() {
    this.root.removeFromParent();
    for (const batch of [this.electron, this.hole, this.arrows]) {
      batch.material.map?.dispose();
      batch.material.dispose();
      batch.geometry.dispose();
      batch.dispose();
    }
  }
}
