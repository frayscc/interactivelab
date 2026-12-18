import * as THREE from 'three';

const _pos = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _upAxis = new THREE.Vector3(0, 1, 0);

/**
 * InteractiveLab Shared Physics Visualization Primitives (Zero-GC InstancedMesh).
 * Enforces the sleek sculpted chevron dart aesthetic across all physics experiments
 * (NO bulky cones!).
 */
export function createSleekChevronGeometry(
  length = 0.0044,
  halfWidth = 0.0016,
  halfThick = 0.00055
): THREE.BufferGeometry {
  const tipY = length * 0.58;
  const wingY = -length * 0.42;
  const notchY = -length * 0.10;
  const midY = length * 0.08;

  const verts = new Float32Array([
    0, tipY, 0,
    -halfWidth, wingY, 0,
    0, notchY, halfThick,
    0, notchY, -halfThick,
    halfWidth, wingY, 0,
    0, midY, halfThick,
    0, midY, -halfThick,
  ]);

  const indices = [
    0, 1, 5, 0, 5, 4, 5, 1, 2, 5, 2, 4,
    0, 6, 1, 0, 4, 6, 6, 3, 1, 6, 4, 3,
    1, 3, 2, 4, 2, 3,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createSparkTexture(): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.22, 'rgba(219,234,254,0.95)');
  g.addColorStop(0.48, 'rgba(14,165,233,0.52)');
  g.addColorStop(0.8, 'rgba(14,165,233,0.10)');
  g.addColorStop(1.0, 'rgba(14,165,233,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);

  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(s / 2 - Math.cos(a) * 32, s / 2 - Math.sin(a) * 32);
    ctx.lineTo(s / 2 + Math.cos(a) * 32, s / 2 + Math.sin(a) * 32);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Places an InstancedMesh of sleek chevrons along a single closed/open CurvePath. */
export function updateChevronsAlongCurve(
  instanced: THREE.InstancedMesh,
  curve: THREE.Curve<THREE.Vector3>,
  count: number,
  offset01: number,
  uniformScale: number
): void {
  _scale.set(uniformScale, uniformScale, uniformScale);
  for (let i = 0; i < count; i++) {
    const u = (i / count + offset01) % 1.0;
    curve.getPointAt(u, _pos);
    curve.getPointAt((u + 0.005) % 1.0, _ahead);
    _dir.subVectors(_ahead, _pos).normalize();
    _quat.setFromUnitVectors(_upAxis, _dir);
    _mat4.compose(_pos, _quat, _scale);
    instanced.setMatrixAt(i, _mat4);
  }
  instanced.instanceMatrix.needsUpdate = true;
}

/** Places an InstancedMesh of sleek chevrons across multiple open flux curves. */
export function updateChevronsAcrossCurves(
  instanced: THREE.InstancedMesh,
  curves: readonly THREE.Curve<THREE.Vector3>[],
  perCurveCount: number,
  offset01: number
): void {
  _scale.set(1, 1, 1);
  let idx = 0;
  for (let c = 0; c < curves.length; c++) {
    const curve = curves[c];
    for (let k = 0; k < perCurveCount; k++) {
      const u = (k / perCurveCount + c * 0.13 + offset01) % 1.0;
      curve.getPointAt(u, _pos);
      curve.getPointAt(Math.min(0.999, u + 0.025), _ahead);
      _dir.subVectors(_ahead, _pos).normalize();
      _quat.setFromUnitVectors(_upAxis, _dir);
      _mat4.compose(_pos, _quat, _scale);
      instanced.setMatrixAt(idx++, _mat4);
    }
  }
  instanced.instanceMatrix.needsUpdate = true;
}
