import * as T from 'three';
import {
  createSleekChevronGeometry,
  updateChevronsAcrossCurves,
  updateChevronsAlongCurve,
} from '../../core/OverlayPrimitives';
import type { VisualSyncOptions } from '../../core/types';
import { s2t } from '../ampere-force/topology';
import type { InductionPhysics } from './physics';
import { InductionLoop } from './topology';

function arrows(count: number, color: number, length: number) {
  const mesh = new T.InstancedMesh(
    createSleekChevronGeometry(length, length * 0.39, length * 0.14),
    new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.97, toneMapped: false }),
    count,
  );
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return mesh;
}

function field(nx: number, ny: number) {
  const group = new T.Group();
  const lines: T.Vector3[] = [];
  const up: T.LineCurve3[] = [];
  const down: T.LineCurve3[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const x = -83 + ((i + 0.5) * 58) / nx;
      const y = -6 + ((j + 0.5) * 28) / ny;
      const a = s2t(x, y, 31.4);
      const b = s2t(x, y, 60.6);
      lines.push(a, b);
      up.push(new T.LineCurve3(a, b));
      down.push(new T.LineCurve3(b, a));
    }
  const flux = arrows(up.length * 2, 0x008adb, 0.004);
  const wire = new T.LineSegments(
    new T.BufferGeometry().setFromPoints(lines),
    new T.LineBasicMaterial({ color: 0x20b1ff, transparent: true, opacity: 0.58, toneMapped: false }),
  );
  group.add(wire, flux);
  return { group, up, down, flux };
}

export class InductionOverlays {
  readonly root = new T.Group();
  private tiers = [field(2, 2), field(3, 3), field(5, 3)];
  private flow = arrows(32, 0xffad0a, 0.006);
  private motion = arrows(2, 0x02a36d, 0.009);
  private matrix = new T.Matrix4();
  private realLoop = new InductionLoop(false);
  private schemLoop = new InductionLoop(true);
  private previous = -1;
  private offset = 0;
  private lastOptions = -1;
  private lastVelocity = NaN;
  private lastCurrent = NaN;
  private lastField = NaN;

  constructor() {
    this.root.add(this.flow, this.motion);
    for (const tier of this.tiers) this.root.add(tier.group);
  }

  sync(p: InductionPhysics, opts: VisualSyncOptions, bow: number) {
    const elapsed = p.elapsed;
    const flags =
      Number(opts.showCurrent) |
      (Number(opts.showMagnet) << 1) |
      (Number(opts.morphValue > 0.56) << 2) |
      (Number(p.exchanging) << 3) |
      (Number(p.motion === 'along') << 4) |
      (Number(p.flipped) << 5);
    if (
      this.previous === elapsed &&
      flags === this.lastOptions &&
      p.currentUA === this.lastCurrent &&
      p.velocity === this.lastVelocity &&
      p.field === this.lastField
    )
      return;
    this.lastOptions = flags;
    this.lastCurrent = p.currentUA;
    this.lastVelocity = p.velocity;
    this.lastField = p.field;
    const dv = elapsed - this.previous;
    this.previous = elapsed;
    const tierIndex = p.field < 0.65 ? 0 : p.field < 1.2 ? 1 : 2;
    for (let i = 0; i < this.tiers.length; i++) {
      const tier = this.tiers[i];
      tier.group.visible = opts.showMagnet && p.field > 0 && !p.exchanging && i === tierIndex;
      if (tier.group.visible) {
        updateChevronsAcrossCurves(tier.flux, p.flipped ? tier.up : tier.down, 2, (elapsed * 0.4) % 1);
      }
    }
    const i = p.currentUA;
    this.flow.visible = opts.showCurrent && Math.abs(i) > 0.005;
    if (this.flow.visible) {
      const loop = opts.morphValue > 0.56 ? this.schemLoop : this.realLoop;
      loop.move(p.x, p.z, bow);
      loop.backwards = i < 0;
      this.offset = (1 + this.offset + Math.min(0.05, Math.max(0, dv)) * i * 0.035) % 1;
      updateChevronsAlongCurve(this.flow, loop, 32, i < 0 ? 1 - this.offset : this.offset, 1);
    }
    this.motion.visible = opts.showMagnet && (p.vx !== 0 || p.vz !== 0);
    if (this.motion.visible) {
      this.matrix.makeRotationZ(Math.atan2(-p.vx, p.vz));
      const speed = p.velocity;
      for (let k = 0; k < 2; k++) {
        const length = 8 + 6 * k;
        this.matrix.setPosition(
          (-54 + p.x + (p.vx / speed) * length) * 0.001,
          (46 + p.z + (p.vz / speed) * length) * 0.001,
          0.026,
        );
        this.motion.setMatrixAt(k, this.matrix);
      }
      this.motion.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.root.traverse(o => {
      if (!(o instanceof T.Line || o instanceof T.Mesh)) return;
      o.geometry.dispose();
      o.material.dispose();
      if (o instanceof T.InstancedMesh) o.dispose();
    });
  }
}
