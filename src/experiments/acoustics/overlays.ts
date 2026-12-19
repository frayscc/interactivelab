import * as T from 'three';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';
import type { VisualSyncOptions } from '../../core/types';
import type { AcousticPhysics } from './physics';

export const mm = (x: number, y: number, z: number) => new T.Vector3(x, z, -y).multiplyScalar(0.001);
type V = readonly [number, number, number];
const Y = new T.Vector3(0, 1, 0);
const at = new T.Vector3(),
  along = new T.Vector3(),
  scale = new T.Vector3();
const rotation = new T.Quaternion(),
  placement = new T.Matrix4();

function chevrons(n: number, color: number) {
  const mesh = new T.InstancedMesh(
    createSleekChevronGeometry(0.004, 0.0016, 0.00052),
    new T.MeshBasicMaterial({ color, toneMapped: false }),
    n,
  );
  mesh.frustumCulled = false;
  return mesh;
}
function plot(mesh: T.InstancedMesh, i: number, size: number) {
  rotation.setFromUnitVectors(Y, along.normalize());
  mesh.setMatrixAt(i, placement.compose(at, rotation, scale.setScalar(size)));
}

// Bézier centre lines from acoustic-bench.sculta, in the positive
// conventional-current direction. The inside red cable leads into the coil.
const cubic = (a: V, b: V, c: V, d: V) => new T.CubicBezierCurve3(mm(...a), mm(...b), mm(...c), mm(...d));
const red = [
  cubic([31, -48, 34.1], [8, -48, 34.1], [15, -46, 15.3], [-5, -46, 15.3]),
  cubic([-5, -46, 15.3], [-19, -46, 15.3], [-17, -39, 25.5], [-34, -39, 25.5]),
];
const black = [
  cubic([-61, -46, 25.5], [-61, -63, 25.5], [-40, -62, 14.38], [-8, -62, 14.38]),
  cubic([-8, -62, 14.38], [15, -62, 14.38], [11, -66, 34.1], [31, -66, 34.1]),
];
function leadPath(mic: boolean, positive: boolean) {
  if (mic)
    return positive
      ? [
          cubic([-41, -32, 25.5], [-41, -13, 25.5], [-72, -21, 15.3], [-100, -21, 15.3]),
          cubic([-100, -21, 15.3], [-134, -21, 15.3], [-140, 11.9, 78], [-124, 11.9, 78]),
        ]
      : [
          cubic([-124, 14.1, 78], [-154, 14.1, 78], [-140, -25, 15.3], [-100, -25, 15.3]),
          cubic([-100, -25, 15.3], [-83, -25, 15.3], [-61, -22, 25.5], [-61, -32, 25.5]),
        ];
  return positive
    ? [
        cubic([-41, -32, 25.5], [-41, -20, 25.5], [-50, -17, 22], [-76, -17, 22]),
        cubic([-76, -17, 22], [-105, -17, 22], [-103, 11, 66], [-86, 11, 66]),
      ]
    : [
        cubic([-86, 15, 66], [-124, 15, 66], [-113, -26, 23], [-82, -26, 23]),
        cubic([-82, -26, 23], [-72, -26, 23], [-61, -22, 25.5], [-61, -32, 25.5]),
      ];
}

export class AcousticOverlays {
  readonly root = new T.Group();
  private readonly current = chevrons(80, 0xffc521);
  private readonly field = chevrons(6, 0x169dd1);
  private readonly direction = chevrons(2, 0x16aa81);
  private readonly fronts = new T.InstancedMesh(
    new T.RingGeometry(0.956, 1, 60),
    new T.MeshBasicMaterial({
      color: 0x138ad1,
      toneMapped: false,
      transparent: true,
      opacity: 0.63,
      side: T.DoubleSide,
      depthWrite: false,
    }),
    6,
  );
  private readonly samples: { point: T.Vector3; tangent: T.Vector3 }[] = [];

  constructor(
    private readonly cx: number,
    microphone: boolean,
  ) {
    this.fronts.frustumCulled = false;
    this.fronts.material.forceSinglePass = true;
    this.root.add(this.current, this.field, this.direction, this.fronts);
    for (const curve of [...red, ...leadPath(microphone, true), ...leadPath(microphone, false), ...black]) {
      const count = Math.ceil(curve.getLength() / 0.013);
      for (let i = 0; i < count; i++) {
        const u = (i + 0.5) / count;
        const point = curve.getPointAt(u);
        point.y += 0.00145;
        this.samples.push({ point, tangent: curve.getTangentAt(u) });
      }
    }
    // Through the section, B points inward from the red annulus to the
    // blue pole piece. Flux directions are static, including on pause.
    for (let i = 0; i < 6; i++) {
      const top = i < 3 ? 1 : -1;
      at.copy(mm(cx + ((i % 3) - 1) * 5, 9, 78 + 12.8 * top));
      along.set(0, -top, 0);
      plot(this.field, i, 0.88);
    }
    this.field.instanceMatrix.needsUpdate = true;
  }

  update(p: AcousticPhysics, opts: VisualSyncOptions) {
    this.current.visible = opts.showCurrent && !p.running && Math.abs(p.current) > 0.0001;
    this.field.visible = opts.showMagnet && p.field && opts.morphValue > 0.18;
    if (this.current.visible) {
      const sign = Math.sign(p.current);
      let index = 0;
      for (const item of this.samples) {
        at.copy(item.point);
        along.copy(item.tangent).multiplyScalar(sign);
        plot(this.current, index++, 1.2);
      }
      // One turn drawn over the winding, whose pitch is 1.25 mm per turn.
      for (let i = 0; i < 8; i++) {
        const theta = ((i + 0.5) * Math.PI) / 4;
        const c = Math.cos(theta),
          s = Math.sin(theta);
        at.set(this.cx + p.excursionMm + (i * 1.25) / 8, 78 - 11.25 * c, -13 - 11.25 * s).multiplyScalar(
          0.001,
        );
        along.set(1.25 / (2 * Math.PI * 10.35), s, -c).multiplyScalar(sign);
        plot(this.current, index++, 1);
      }
      this.current.count = index;
      this.current.instanceMatrix.needsUpdate = true;
    }

    const axis = p.microphone ? p.velocity : p.force;
    this.direction.visible = !p.running && Math.abs(axis) > 0.0001;
    const face = p.microphone ? 14 : this.cx + 42;
    if (this.direction.visible) {
      for (let i = 0; i < 2; i++) {
        // Keep the arrow close to the voice coil in the section. In the
        // complete instrument it is anchored just outside the dust cap.
        if (opts.morphValue > 0.72) at.set(this.cx + i * 6.4 - 3, 102, -11);
        else at.set(face + i * 6.4 + 5, 78, -13);
        at.multiplyScalar(0.001);
        along.set(Math.sign(axis), 0, 0);
        plot(this.direction, i, 1.5);
      }
      this.direction.instanceMatrix.needsUpdate = true;
    }

    // These are propagation cues, not the wavelength. Use the measured
    // signal envelope so the rings subside between notes instead of
    // visibly reversing from aliasing at the 30 fps display cadence.
    const intensity = p.intensity;
    this.fronts.visible = intensity > 0.005;
    if (this.fronts.visible) {
      this.fronts.material.opacity = 0.86 * Math.sqrt(intensity);
      const n = (p.microphone ? 2 : 3) * (p.source === 440 ? 2 : 1);
      this.fronts.count = n;
      rotation.setFromAxisAngle(Y, Math.PI / 2);
      for (let i = 0; i < n; i++) {
        const phase = (p.microphone ? -1 : 1) * p.time * (p.source === 440 ? 4 : 2);
        const u = i + phase - Math.floor(phase);
        const d = u * (p.source === 440 ? 8 : 16);
        const radius = (p.microphone ? 9 + d * 0.28 : 17 + d * 0.26) * (0.72 + intensity * 0.28);
        at.set(face + 4 + d, 78, -13).multiplyScalar(0.001);
        placement.compose(at, rotation, scale.setScalar(radius * 0.001));
        this.fronts.setMatrixAt(i, placement);
      }
      this.fronts.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const mesh of [this.fronts, this.current, this.field, this.direction]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }
}
