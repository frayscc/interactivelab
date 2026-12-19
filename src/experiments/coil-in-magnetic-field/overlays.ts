import * as THREE from 'three';
import {
  createSleekChevronGeometry,
  updateChevronsAcrossCurves,
  updateChevronsAlongCurve,
} from '../../core/OverlayPrimitives';
import {
  COIL_DIMENSIONS,
  buildCurrentLoop,
  buildFlexLeadCurve,
  rotateCoilWorld,
  s2t,
} from './topology';
import type { CoilPhysics } from './physics';

const D = COIL_DIMENSIONS;
const CURRENT_CHEVRON_COUNT = 30;
const FLUX_CHEVRONS_PER_LINE = 2;

/**
 * 3D Physics Overlays & Real-Time Flexible Leads for `coil-in-magnetic-field`:
 *  1. Sleek InstancedMesh V-shaped current chevrons (follow rotating coil abcd & flex leads!)
 *  2. Horizontal magnetic field lines (Right N -> Left S) + sleek V-chevrons (InstancedMesh)
 *  3. Dual 3D Ampere Force Arrows on sides ab (ALWAYS UP) & cd (ALWAYS DOWN)
 *  4. Two real-time flexing coil leads (Post A <-> Lug a, Post D <-> Lug d) + 4 shiny silver solder beads
 *  5. Real-time flexing knife-switch hinge shunt lead + 2 shiny silver solder beads
 */
export class CoilOverlays {
  public readonly root = new THREE.Group();

  // 1. Current flow sleek chevrons
  private currentInstanced: THREE.InstancedMesh;
  private currentMat: THREE.MeshBasicMaterial;
  private currentOffset = 0;
  private lastLoopTheta = -999;
  private cachedRealLoop: THREE.CurvePath<THREE.Vector3>;
  private cachedSchemLoop: THREE.CurvePath<THREE.Vector3>;

  // 2. Horizontal Magnetic Field Lines (Right N -> Left S)
  private fluxGroup = new THREE.Group();
  private fluxCurves: THREE.LineCurve3[] = [];
  private fluxLineMat: THREE.LineBasicMaterial;
  private fluxInstanced: THREE.InstancedMesh;
  private fluxChevronMat: THREE.MeshBasicMaterial;
  private fluxOffset = 0;

  // 3. Dual 3D Force Arrows (ab = UP, cd = DOWN)
  private forceAbGroup = new THREE.Group();
  private forceCdGroup = new THREE.Group();
  private forceMat: THREE.MeshStandardMaterial;

  // 4. Real-time flexing coil leads (A & D) + 4 shiny silver solder joints
  public readonly flexGroup = new THREE.Group();
  private flexLeadAMesh: THREE.Mesh;
  private flexLeadDMesh: THREE.Mesh;
  private flexLeadAMat: THREE.MeshStandardMaterial;
  private flexLeadDMat: THREE.MeshStandardMaterial;
  private solderPostA: THREE.Mesh;
  private solderPostD: THREE.Mesh;
  private solderLugA: THREE.Mesh;
  private solderLugD: THREE.Mesh;
  private lastFlexTheta = -999;

  // 5. Real-time flexing knife-switch hinge braided copper shunt + 2 silver solder joints
  private swShuntMesh: THREE.Mesh;
  private swShuntMat: THREE.MeshStandardMaterial;
  private swSolderFixed: THREE.Mesh;
  private swSolderMoving: THREE.Mesh;
  private lastSwAngle = -999;

  constructor() {
    this.root.name = 'coil_in_magnetic_field_overlays';

    // 1. Current chevrons
    const curGeo = createSleekChevronGeometry(0.0048, 0.0018, 0.00062);
    this.currentMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.94,
    });
    this.currentInstanced = new THREE.InstancedMesh(curGeo, this.currentMat, CURRENT_CHEVRON_COUNT);
    this.currentInstanced.frustumCulled = false;
    this.root.add(this.currentInstanced);

    this.cachedRealLoop = buildCurrentLoop('realistic', 0);
    this.cachedSchemLoop = buildCurrentLoop('schematic', 0);
    this.lastLoopTheta = 0;

    // 2. Horizontal Magnetic Field Lines (3x3 = 9 lines from Right N to Left S)
    this.fluxLineMat = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.44,
    });
    const fluxGeo = createSleekChevronGeometry(0.0042, 0.0015, 0.0005);
    this.fluxChevronMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0.88,
    });

    const ys = [-4.0, 10.0, 24.0];
    const zs = [41.0, 54.0, 67.0];
    for (const yMm of ys) {
      for (const zMm of zs) {
        const pRightN = s2t(D.xCoilC + 25.5, yMm, zMm);
        const pLeftS = s2t(D.xCoilC - 25.5, yMm, zMm);
        this.fluxCurves.push(new THREE.LineCurve3(pRightN, pLeftS));
        const geo = new THREE.BufferGeometry().setFromPoints([pRightN, pLeftS]);
        this.fluxGroup.add(new THREE.Line(geo, this.fluxLineMat));
      }
    }
    this.fluxInstanced = new THREE.InstancedMesh(
      fluxGeo,
      this.fluxChevronMat,
      this.fluxCurves.length * FLUX_CHEVRONS_PER_LINE
    );
    this.fluxInstanced.frustumCulled = false;
    this.fluxGroup.add(this.fluxInstanced);
    this.root.add(this.fluxGroup);

    // 3. Dual 3D Force Arrows (Emerald Green #10b981): ab points UP (+Y), cd points DOWN (-Y)
    this.forceMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.45,
      roughness: 0.32,
      metalness: 0.14,
      transparent: true,
      opacity: 0.95,
    });

    const makeVerticalArrow = (up: boolean): THREE.Group => {
      const g = new THREE.Group();
      const dir = up ? 1 : -1;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.00105, 0.00105, 0.015, 16), this.forceMat);
      shaft.position.set(0, dir * 0.0085, 0);
      const headGeo = createSleekChevronGeometry(0.0076, 0.0032, 0.0014);
      if (!up) headGeo.rotateZ(Math.PI);
      const head = new THREE.Mesh(headGeo, this.forceMat);
      head.position.set(0, dir * 0.0175, 0);
      g.add(shaft, head);
      return g;
    };

    this.forceAbGroup = makeVerticalArrow(true);
    this.forceCdGroup = makeVerticalArrow(false);
    this.root.add(this.forceAbGroup, this.forceCdGroup);

    // 4. Real-time flexing coil leads (A = dark charcoal, D = insulated red) + 4 shiny silver solder beads
    this.flexLeadAMat = new THREE.MeshStandardMaterial({
      color: 0x262930,
      roughness: 0.48,
      metalness: 0.12,
    });
    this.flexLeadDMat = new THREE.MeshStandardMaterial({
      color: 0x9e2321,
      roughness: 0.46,
      metalness: 0.10,
    });
    const solderMat = new THREE.MeshStandardMaterial({
      color: 0xe8edf2,
      metalness: 0.94,
      roughness: 0.16,
    });
    const solderGeo = new THREE.SphereGeometry(0.00165, 16, 12);

    this.solderPostA = new THREE.Mesh(solderGeo, solderMat);
    this.solderPostA.position.copy(s2t(D.xPostA, D.yPosts, D.zPostTop));
    this.solderPostD = new THREE.Mesh(solderGeo, solderMat);
    this.solderPostD.position.copy(s2t(D.xPostD, D.yPosts, D.zPostTop));
    this.solderLugA = new THREE.Mesh(solderGeo, solderMat);
    this.solderLugD = new THREE.Mesh(solderGeo, solderMat);

    this.flexLeadAMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flexLeadAMat);
    this.flexLeadAMesh.castShadow = true;
    this.flexLeadDMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flexLeadDMat);
    this.flexLeadDMesh.castShadow = true;

    this.flexGroup.add(
      this.flexLeadAMesh,
      this.flexLeadDMesh,
      this.solderPostA,
      this.solderPostD,
      this.solderLugA,
      this.solderLugD
    );

    // 5. Real-time flexing knife-switch hinge shunt lead + 2 silver solder joints
    this.swShuntMat = new THREE.MeshStandardMaterial({
      color: 0xb87333,
      metalness: 0.85,
      roughness: 0.30,
    });
    const smallSolderGeo = new THREE.SphereGeometry(0.00125, 14, 10);
    this.swSolderFixed = new THREE.Mesh(smallSolderGeo, solderMat);
    this.swSolderMoving = new THREE.Mesh(smallSolderGeo, solderMat);
    this.swShuntMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.swShuntMat);
    this.swShuntMesh.castShadow = true;
    this.flexGroup.add(this.swShuntMesh, this.swSolderFixed, this.swSolderMoving);

    this.root.add(this.flexGroup);

    this.updateFlexCoilLeads(0);
    this.updateSwitchShunt(0);
  }

  private updateFlexCoilLeads(thetaRad: number): void {
    if (thetaRad === this.lastFlexTheta) return;
    this.lastFlexTheta = thetaRad;

    const curveA = buildFlexLeadCurve('a', thetaRad);
    const curveD = buildFlexLeadCurve('d', thetaRad);

    this.flexLeadAMesh.geometry.dispose();
    this.flexLeadAMesh.geometry = new THREE.TubeGeometry(curveA, 28, 0.00105, 10, false);

    this.flexLeadDMesh.geometry.dispose();
    this.flexLeadDMesh.geometry = new THREE.TubeGeometry(curveD, 28, 0.00105, 10, false);

    this.solderLugA.position.copy(curveA.v3);
    this.solderLugD.position.copy(curveD.v3);
  }

  private updateSwitchShunt(bladeAngleRad: number): void {
    if (bladeAngleRad === this.lastSwAngle) return;
    this.lastSwAngle = bladeAngleRad;

    const pFixed = s2t(D.xSwH - 4.2, D.ySwC + 2.2, D.zBoard + 7.2);
    const dx = 6.2;
    const mx = D.xSwH + dx * Math.cos(bladeAngleRad);
    const mz = D.zMid + dx * Math.sin(bladeAngleRad);
    const pMoving = s2t(mx, D.ySwC + 1.0, mz);

    const c1 = s2t(D.xSwH - 3.6, D.ySwC + 5.2, D.zBoard + 11.2);
    const c2 = s2t(mx - 2.0, D.ySwC + 4.8, mz - 1.5);
    const curve = new THREE.CubicBezierCurve3(pFixed, c1, c2, pMoving);

    this.swShuntMesh.geometry.dispose();
    this.swShuntMesh.geometry = new THREE.TubeGeometry(curve, 18, 0.00072, 8, false);
    this.swSolderFixed.position.copy(pFixed);
    this.swSolderMoving.position.copy(pMoving);
  }

  public sync(
    dtRealSec: number,
    physics: CoilPhysics,
    bladeAngleRad: number,
    morphValue: number,
    showCurrent: boolean,
    showMagnet: boolean
  ): boolean {
    let animated = false;
    const dt = Math.min(dtRealSec, 0.05);

    // Always keep flexible coil leads & knife switch shunt synced with mechanical angles
    this.updateFlexCoilLeads(physics.theta);
    this.updateSwitchShunt(bladeAngleRad);

    // Subtle schematic fade on the switch shunt (keep coil flex leads always visible in all 3 modes!)
    this.swShuntMesh.visible = morphValue < 0.85;
    this.swSolderFixed.visible = morphValue < 0.85;
    this.swSolderMoving.visible = morphValue < 0.85;

    // 1. Current chevrons
    const hasCurrent = showCurrent && physics.currentNorm > 0.06;
    this.currentInstanced.visible = hasCurrent;
    if (hasCurrent) {
      if (Math.abs(physics.theta - this.lastLoopTheta) > 0.005) {
        this.cachedRealLoop = buildCurrentLoop('realistic', physics.theta);
        this.cachedSchemLoop = buildCurrentLoop('schematic', physics.theta);
        this.lastLoopTheta = physics.theta;
      }
      if (physics.playing) {
        this.currentOffset = (this.currentOffset + dt * 0.22 * physics.simSpeed * physics.currentNorm) % 1.0;
        animated = true;
      }
      const loop = morphValue > 0.5 ? this.cachedSchemLoop : this.cachedRealLoop;
      updateChevronsAlongCurve(
        this.currentInstanced,
        loop,
        CURRENT_CHEVRON_COUNT,
        this.currentOffset,
        0.92 + 0.14 * physics.currentNorm
      );
    }

    // 2. Magnetic field lines (N -> S)
    this.fluxGroup.visible = showMagnet;
    if (showMagnet) {
      // The field of the permanent magnets stays visible on an open circuit.
      if (physics.playing && physics.currentNorm > 0.06) {
        this.fluxOffset = (this.fluxOffset + dt * 0.34 * Math.max(0.35, physics.simSpeed)) % 1.0;
        animated = true;
      }
      updateChevronsAcrossCurves(
        this.fluxInstanced,
        this.fluxCurves,
        FLUX_CHEVRONS_PER_LINE,
        this.fluxOffset
      );
    }

    // 3. Dual 3D Force Arrows on sides ab (ALWAYS UP) and cd (ALWAYS DOWN)
    const showForce = showMagnet && physics.currentNorm > 0.08;
    this.forceAbGroup.visible = showForce;
    this.forceCdGroup.visible = showForce;
    if (showForce) {
      const abMid = rotateCoilWorld(-D.rCoil, D.yCoilC, 0, physics.theta);
      const cdMid = rotateCoilWorld(D.rCoil, D.yCoilC, 0, physics.theta);
      this.forceAbGroup.position.copy(abMid);
      this.forceCdGroup.position.copy(cdMid);
      const s = 0.72 + 0.32 * physics.currentNorm;
      this.forceAbGroup.scale.set(s, s, s);
      this.forceCdGroup.scale.set(s, s, s);
    }

    return animated;
  }

  public dispose(): void {
    this.currentInstanced.dispose();
    this.fluxInstanced.dispose();
    this.currentInstanced.geometry.dispose();
    this.currentMat.dispose();
    for (const line of this.fluxGroup.children) {
      if (line instanceof THREE.Line) line.geometry.dispose();
    }
    this.fluxLineMat.dispose();
    this.fluxInstanced.geometry.dispose();
    this.fluxChevronMat.dispose();
    for (const group of [this.forceAbGroup, this.forceCdGroup]) {
      for (const arrow of group.children) (arrow as THREE.Mesh).geometry.dispose();
    }
    this.forceMat.dispose();
    this.flexLeadAMesh.geometry.dispose();
    this.flexLeadDMesh.geometry.dispose();
    this.flexLeadAMat.dispose();
    this.flexLeadDMat.dispose();
    this.swShuntMesh.geometry.dispose();
    this.swShuntMat.dispose();
    this.solderPostA.geometry.dispose();
    this.swSolderFixed.geometry.dispose();
    (this.solderPostA.material as THREE.Material).dispose();
  }
}
