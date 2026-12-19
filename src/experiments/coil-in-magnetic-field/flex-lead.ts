import * as THREE from 'three';
import { buildFlexLeadCurve, LEAD_SEGMENTS, type LeadSide } from './topology';

/**
 * Transport the actual Sculta wire rings. The GLB optimizer can weld, split
 * and reorder vertices, so identify the rings by their neutral centreline.
 * UVs, seams, end caps and the baked jacket finish stay on the same mesh.
 */
export class FlexLead {
  private readonly rings: {
    center: THREE.Vector3;
    tangent: THREE.Vector3;
    fraction: number;
    indices: number[];
    t: number;
  }[];
  private readonly offsets: THREE.Vector3[] = [];
  private readonly normals: THREE.Vector3[] = [];
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly toLocal: THREE.Matrix4;
  private readonly rotation = new THREE.Quaternion();
  private readonly center = new THREE.Vector3();
  private readonly point = new THREE.Vector3();

  constructor(private readonly mesh: THREE.Mesh, private readonly side: LeadSide) {
    mesh.updateWorldMatrix(true, false);
    this.toLocal = mesh.matrixWorld.clone().invert();
    const geometry = mesh.geometry;
    const pos = geometry.getAttribute('position');
    const nrm = geometry.getAttribute('normal');
    const curve = buildFlexLeadCurve(side, 0);
    const lengths = curve.getLengths(LEAD_SEGMENTS);
    this.rings = lengths.map((length, i) => ({
      center: curve.getPoint(i / LEAD_SEGMENTS),
      tangent: curve.getTangent(i / LEAD_SEGMENTS),
      fraction: length / lengths[LEAD_SEGMENTS],
      indices: [],
      t: i / LEAD_SEGMENTS,
    }));
    for (let i = 0; i < pos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const ring = this.rings.reduce((a, b) =>
        p.distanceToSquared(a.center) < p.distanceToSquared(b.center) ? a : b);
      ring.indices.push(i);
      this.offsets.push(p.sub(ring.center));
      this.normals.push(new THREE.Vector3().fromBufferAttribute(nrm, i).transformDirection(mesh.matrixWorld));
    }
    // Meshopt normalizes positions to the rest bounds. Moving out of those
    // bounds requires floating-point coordinates, even for a 1 mm displacement.
    this.position = new THREE.Float32BufferAttribute(pos.count * 3, 3).setUsage(THREE.DynamicDrawUsage);
    this.normal = new THREE.Float32BufferAttribute(pos.count * 3, 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('normal', this.normal);
    this.update(0);
  }

  update(theta: number): void {
    const curve = buildFlexLeadCurve(this.side, theta);
    curve.arcLengthDivisions = LEAD_SEGMENTS;
    for (const ring of this.rings) {
      const t = theta === 0 ? ring.t : curve.getUtoTmapping(ring.fraction, 0);
      curve.getPoint(t, this.center);
      curve.getTangent(t, this.point);
      this.rotation.setFromUnitVectors(ring.tangent, this.point);
      for (const i of ring.indices) {
        const p = this.point.copy(this.offsets[i]).applyQuaternion(this.rotation);
        p.add(this.center).applyMatrix4(this.toLocal);
        this.position.setXYZ(i, p.x, p.y, p.z);
        p.copy(this.normals[i]).applyQuaternion(this.rotation).transformDirection(this.toLocal);
        this.normal.setXYZ(i, p.x, p.y, p.z);
      }
    }
    this.position.needsUpdate = this.normal.needsUpdate = true;
    this.mesh.geometry.computeBoundingBox();
    this.mesh.geometry.computeBoundingSphere();
  }
}
