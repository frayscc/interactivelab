import * as T from 'three';
import { clamp, type MatterKind, type MatterPhysics } from './physics';

// One draw call for magnified explanatory particles. These are overlays, never
// substitute meshes for the Sculta-built glass, samples or movable instruments.
const countPerFluid = 160;
const frames = 16 * 24 + 1;
const stepSize = 3;
const mirror = (x: number, range: number) => (x > range ? 2 * range - x : x < -range ? -2 * range - x : x);

/** Draw-time seeking must not change a molecule's path. Precompute two short
 * seeded random walks with reflecting walls, released at the same instant
 * as the macroscopic interface. Thermal jitter continues after mixing. */
function walks() {
  const positions = new Float32Array(2 * countPerFluid * frames * stepSize);
  let seed = 42;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 2 * countPerFluid; i++) {
    const gas = i >= countPerFluid;
    const speed = gas ? 11 : 7;
    // Match the distinct accelerated clocks of the two concentration plots.
    const mixingFrames = (gas ? 4.25 : 9.75) * 24;
    let x = 28 * (rand() - 0.5),
      y = 12 * (rand() - 0.5),
      z = (i % 2 ? 1 : -1) * (1 + 38 * rand());
    for (let k = 0; k < frames; k++) {
      const index = (i * frames + k) * stepSize;
      positions[index] = x;
      positions[index + 1] = y;
      positions[index + 2] = z;
      x = mirror(x + speed * (2 * rand() - 1), 14);
      y = mirror(y + 6 * (2 * rand() - 1), 6);
      const dz = k < 30 ? speed : speed * Math.sqrt(2 * clamp((k - 29.5) / mixingFrames));
      z = mirror(z + dz * (2 * rand() - 1), 39);
      if (k < 30) z = Math.max(1.5, Math.abs(z)) * (i % 2 ? 1 : -1);
    }
  }
  return positions;
}

export class MicroParticles {
  readonly mesh = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 1),
    new T.MeshStandardMaterial({ roughness: 0.41, metalness: 0.07, emissive: 0x111421 }),
    560,
  );
  private readonly matrix = new T.Matrix4();
  private readonly color = new T.Color();
  private readonly paths?: Float32Array;
  private index = 0;
  constructor(kind: MatterKind) {
    if (kind === 'diffusion') this.paths = walks();
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.visible = false;
    this.mesh.name = 'microscopic_particles';
  }
  private add(x: number, y: number, z: number, r: number, rgb: number) {
    this.matrix.makeScale(r * 0.001, r * 0.001, r * 0.001).setPosition(0.001 * x, 0.001 * z, -0.001 * y);
    this.mesh.setMatrixAt(this.index, this.matrix);
    this.mesh.setColorAt(this.index++, this.color.setHex(rgb));
  }
  private diffusion(p: MatterPhysics) {
    const coords = this.paths!;
    const f = p.elapsed * 24;
    const k = Math.min(frames - 2, Math.floor(f)),
      w = f - k;
    for (let i = 0; i < 2 * countPerFluid; i++) {
      const j = (i * frames + k) * stepSize;
      const x = coords[j] * (1 - w) + coords[j + 3] * w;
      const y = coords[j + 1] * (1 - w) + coords[j + 4] * w;
      const z = coords[j + 2] * (1 - w) + coords[j + 5] * w;
      const gas = i >= countPerFluid;
      const color = gas ? (i % 2 ? 0x87a9bf : 0xeb6724) : i % 2 ? 0x77ccef : 0x1551cd;
      this.add(
        x + (gas ? 87 : 0),
        y,
        z + (gas ? 72.5 + (z > 0 ? 2 - p.upperJarDrop : 0) : 72),
        gas ? 1.19 : 1.3,
        color,
      );
    }
    // Atomic exchange only among nearest layers of the two solids.
    for (let i = 0; i < 12; i++)
      for (let j = -6; j < 6; j++) {
        const exchange = i % 3 === 1 && (j === -1 || j === 0) ? clamp(8 * p.solidMix - i * 0.55) : 0;
        // A passing pair takes opposite arcs around the lattice site.
        // Keep the slice entirely inside the 17 mm radius sample at all angles.
        const dz = j < 0 ? exchange : -exchange;
        this.add(
          -87 + (i - 5.5) * 2.45 + 0.1 * Math.sin(i + j + p.elapsed * 17),
          -6.5 + 1.3 * Math.sin(Math.PI * dz),
          62.5 + (j + 0.5 + dz) * 2.45 + 0.11 * Math.cos(i - j + p.elapsed * 21),
          1.04,
          j < 0 ? 0x647489 : 0xf5ae2b,
        );
      }
  }
  private lead(p: MatterPhysics) {
    for (let i = 0; i < 15; i++)
      for (let j = 0; j < 5; j++) {
        const x = (i - 7) * 1.49 + 0.04 * Math.cos(i - j + p.elapsed * 17);
        const jitter = 0.035 * Math.sin(i + j + p.elapsed * 21);
        const rough = ((i * 7 + 3) % 9) * 0.17 * (1 - p.polish);
        let gap = rough + 0.66 + j * 1.46;
        if (p.fault === 'dirty') gap += 0.52;
        this.add(x, -2.4, 127 + gap + jitter, 0.65, 0xdc6442);
        this.add(x, -2.4, 118 + p.slugLift - gap - jitter, 0.65, 0x437bd4);
        if (j === 0 && i % 2 === 0 && p.polish < 0.98) {
          this.add(x, -2.45, 127 + rough, 0.48 * (1 - p.polish), 0x554932);
          this.add(x, -2.45, 118 + p.slugLift - rough, 0.48 * (1 - p.polish), 0x554932);
        }
      }
  }
  private water(p: MatterPhysics) {
    const underside = 60 + p.plateTravel;
    for (let i = 0; i < 34; i++) {
      const x = -21 + (i - 16.5) * 1.68;
      for (let j = 0; j < 2; j++) this.add(x, -4, underside + 0.85 + 1.6 * j, 0.72, 0xe09632);
      if (!p.wet) continue;
      for (let j = 0; j < 4; j++) {
        const phase = 22 * p.elapsed + 2.13 * i + j;
        const motion = 0.19 * Math.sin(phase);
        const height = 42 + p.film - (j + 0.5) * (1.6 + p.film / 4);
        this.add(x + 0.21 * Math.cos(phase * 1.4), -4 + motion, height + motion, 0.74, 0x2184d4);
      }
      if (p.elapsed >= 7.25 && i % 3 === 0) this.add(x, -4, underside - 0.75, 0.58, 0x1893d3);
    }
  }
  sync(p: MatterPhysics, visible: boolean) {
    this.mesh.visible = visible;
    if (!visible) return;
    this.index = 0;
    if (p.kind === 'diffusion') this.diffusion(p);
    else if (p.kind === 'lead-cohesion') this.lead(p);
    else this.water(p);
    this.mesh.count = this.index;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
