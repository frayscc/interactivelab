import * as THREE from 'three';
import {
  createSleekChevronGeometry,
  updateChevronsAcrossCurves,
} from '../../core/OverlayPrimitives';
import {
  AMPERE_DIMENSIONS,
  buildRealisticCurrentLoop,
  buildSchematicCurrentLoop,
  s2t,
} from './topology';
import type { AmpereForcePhysics } from './physics';

const D = AMPERE_DIMENSIONS;
const CURRENT_CHEVRON_COUNT = 28;
const FLUX_COLS_X = [-68.0, -48.0, -28.0] as const;
const FLUX_ROWS_Y = [-3.0, 6.0, 15.0] as const;
const FLUX_CHEVRONS_PER_LINE = 2;

const _pos = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _upAxis = new THREE.Vector3(0, 1, 0);

/**
 * 3D Physics Overlays & Dynamic Flexible Shunt Lead for `ampere-force`:
 *  1. Sleek InstancedMesh V-shaped current chevrons (reverse direction on battery polarity swap!)
 *  2. Vertical magnetic field lines + animated sleek V-shaped chevrons (flip direction on magnet swap!)
 *  3. Bold 3D Ampere Force vector arrow (F = I L x B) tracking the rolling conductor rod
 *  4. Real-time flexing copper shunt lead + shiny silver solder beads on the J2352 knife switch hinge
 */
export class AmpereForceOverlays {
  public readonly root = new THREE.Group();

  // Current chevrons
  private currentInstanced: THREE.InstancedMesh;
  private currentMat: THREE.MeshBasicMaterial;
  private currentOffset = 0;
  private lastLoopRodMm = -999;
  private cachedRealLoop: THREE.CurvePath<THREE.Vector3>;
  private cachedSchemLoop: THREE.CurvePath<THREE.Vector3>;

  // Magnetic field lines & chevrons
  private fluxGroup = new THREE.Group();
  private fluxCurvesDown: THREE.LineCurve3[] = [];
  private fluxCurvesUp: THREE.LineCurve3[] = [];
  private fluxInstanced: THREE.InstancedMesh;
  private fluxOffset = 0;

  // 3D Ampere force arrow (F = I L x B)
  private forceArrowGroup = new THREE.Group();
  private forceShaft: THREE.Mesh;
  private forceHead: THREE.Mesh;

  // Real-time flexible braided copper shunt wire on knife switch hinge + silver solder beads
  private flexShuntGroup = new THREE.Group();
  private flexShuntMesh: THREE.Mesh;
  private flexShuntMat: THREE.MeshStandardMaterial;
  private solderFixed: THREE.Mesh;
  private solderMoving: THREE.Mesh;
  private lastFlexAngle = -999;

  constructor() {
    this.root.name = 'ampere_force_overlays';

    // 1. Current flow sleek V-chevrons (InstancedMesh, zero GC)
    const curGeo = createSleekChevronGeometry(0.0052, 0.0019, 0.00065);
    this.currentMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.94,
      depthTest: true,
    });
    this.currentInstanced = new THREE.InstancedMesh(curGeo, this.currentMat, CURRENT_CHEVRON_COUNT);
    this.currentInstanced.frustumCulled = false;
    this.root.add(this.currentInstanced);

    this.cachedRealLoop = buildRealisticCurrentLoop(D.xRod0);
    this.cachedSchemLoop = buildSchematicCurrentLoop(D.xRod0);
    this.lastLoopRodMm = D.xRod0;

    // 2. Vertical Magnetic Field Lines (3x3 uniform grid in horseshoe air gap z = 32..60 mm)
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.42,
    });
    for (const xMm of FLUX_COLS_X) {
      for (const yMm of FLUX_ROWS_Y) {
        const pTop = s2t(xMm, yMm, 60.2);
        const pBot = s2t(xMm, yMm, 31.8);
        this.fluxCurvesDown.push(new THREE.LineCurve3(pTop, pBot));
        this.fluxCurvesUp.push(new THREE.LineCurve3(pBot, pTop));
        const geo = new THREE.BufferGeometry().setFromPoints([pTop, pBot]);
        this.fluxGroup.add(new THREE.Line(geo, lineMat));
      }
    }
    const fluxChevronGeo = createSleekChevronGeometry(0.0046, 0.0017, 0.00055);
    const fluxChevronMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0.88,
    });
    const totalFluxArrows = FLUX_COLS_X.length * FLUX_ROWS_Y.length * FLUX_CHEVRONS_PER_LINE;
    this.fluxInstanced = new THREE.InstancedMesh(fluxChevronGeo, fluxChevronMat, totalFluxArrows);
    this.fluxInstanced.frustumCulled = false;
    this.fluxGroup.add(this.fluxInstanced);
    this.root.add(this.fluxGroup);

    // 3. 3D Ampere Force Vector Arrow (Emerald Green #10b981)
    const forceMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.45,
      roughness: 0.32,
      metalness: 0.15,
    });
    // Oriented along +X in local group space (flip scale.x = -1 for -X)
    const shaftGeo = new THREE.CylinderGeometry(0.00125, 0.00125, 0.018, 16);
    shaftGeo.rotateZ(-Math.PI / 2);
    shaftGeo.translate(0.009, 0, 0);
    this.forceShaft = new THREE.Mesh(shaftGeo, forceMat);

    const headGeo = createSleekChevronGeometry(0.0085, 0.0036, 0.0018);
    headGeo.rotateZ(-Math.PI / 2);
    headGeo.translate(0.0195, 0, 0);
    this.forceHead = new THREE.Mesh(headGeo, forceMat);

    this.forceArrowGroup.add(this.forceShaft, this.forceHead);
    this.root.add(this.forceArrowGroup);

    // 4. Real-time flexible braided copper shunt wire on knife switch hinge + silver solder beads
    this.flexShuntMat = new THREE.MeshStandardMaterial({
      color: 0xb87333,
      metalness: 0.85,
      roughness: 0.32,
    });
    const solderMat = new THREE.MeshStandardMaterial({
      color: 0xe8edf2,
      metalness: 0.94,
      roughness: 0.16,
    });
    const solderGeo = new THREE.SphereGeometry(0.00135, 14, 10);
    this.solderFixed = new THREE.Mesh(solderGeo, solderMat);
    this.solderMoving = new THREE.Mesh(solderGeo, solderMat);
    this.solderFixed.position.copy(s2t(50.2, D.ySwC + 2.2, D.zBoard + 7.2));

    this.flexShuntMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flexShuntMat);
    this.flexShuntMesh.castShadow = true;
    this.flexShuntGroup.add(this.flexShuntMesh, this.solderFixed, this.solderMoving);
    this.root.add(this.flexShuntGroup);
    this.updateFlexibleSwitchShunt(0);
  }

  private updateFlexibleSwitchShunt(switchAngleRad: number): void {
    if (Math.abs(switchAngleRad - this.lastFlexAngle) < 0.001) return;
    this.lastFlexAngle = switchAngleRad;

    // Stationary solder point on hinge brass base plate (back-left side of clevis)
    const p0 = s2t(50.2, D.ySwC + 2.2, D.zBoard + 7.2);

    // Moving solder point on switch blade side (local offset dx=5.0mm from hinge pivot (54, -30, 27))
    // Switch opens UPWARD (+Z in Sculta / +Y in Three.js) by switchAngleRad around Y-Sculta / Z-Three
    const armLen = 5.2;
    const mx = D.xSwHinge + armLen * Math.cos(switchAngleRad);
    const mz = D.zMid + armLen * Math.sin(switchAngleRad);
    const my = D.ySwC + 0.95; // Flush against back face of 1.5mm blade!
    const p3 = s2t(mx, my, mz);
    this.solderMoving.position.copy(p3);

    // Smooth natural S-loop flexing cleanly outside the clevis ear (y = ySwC + 4.2)
    const p1 = s2t(50.8, D.ySwC + 4.4, D.zBoard + 10.2 + Math.sin(switchAngleRad) * 1.6);
    const p2 = s2t(
      D.xSwHinge + armLen * 0.65 * Math.cos(switchAngleRad),
      D.ySwC + 4.2,
      D.zMid - 1.2 + armLen * 0.55 * Math.sin(switchAngleRad)
    );

    const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    const nextGeo = new THREE.TubeGeometry(curve, 18, 0.00058, 8, false);
    this.flexShuntMesh.geometry.dispose();
    this.flexShuntMesh.geometry = nextGeo;
  }

  public sync(
    dtRealSec: number,
    physics: AmpereForcePhysics,
    morphValue: number,
    showCurrent: boolean,
    showMagnet: boolean
  ): boolean {
    let animating = false;

    // Always keep flexible switch shunt synced with blade angle & fade out in schematic mode
    this.updateFlexibleSwitchShunt(physics.switchAngleRad);
    const shuntOpacity = Math.max(0, 1 - morphValue * 1.4);
    this.flexShuntGroup.visible = shuntOpacity > 0.02;

    const xRodMm = D.xRod0 + physics.xOffsetMm;

    // 1. Current Chevrons
    const currentMag = Math.abs(physics.currentAmp);
    const curVisible = showCurrent && currentMag > 0.08;
    this.currentInstanced.visible = curVisible;
    if (curVisible) {
      if (Math.abs(xRodMm - this.lastLoopRodMm) > 0.08) {
        this.cachedRealLoop = buildRealisticCurrentLoop(xRodMm);
        this.cachedSchemLoop = buildSchematicCurrentLoop(xRodMm);
        this.lastLoopRodMm = xRodMm;
      }
      const activeLoop = morphValue > 0.55 ? this.cachedSchemLoop : this.cachedRealLoop;
      const dirSign = physics.currentAmp >= 0 ? 1 : -1;
      const speedScale = 0.22 * (0.35 + physics.simSpeed * 0.85);
      this.currentOffset = (this.currentOffset + dtRealSec * speedScale * dirSign + 1.0) % 1.0;

      // Update chevrons along activeLoop with exact signed direction!
      const s = 0.85 + Math.min(0.25, currentMag * 0.12);
      _scale.set(s, s, s);
      for (let i = 0; i < CURRENT_CHEVRON_COUNT; i++) {
        const u = (i / CURRENT_CHEVRON_COUNT + this.currentOffset) % 1.0;
        const uNext = (u + 0.006 * dirSign + 1.0) % 1.0;
        activeLoop.getPointAt(u, _pos);
        activeLoop.getPointAt(uNext, _ahead);
        _dir.subVectors(_ahead, _pos).normalize();
        _quat.setFromUnitVectors(_upAxis, _dir);
        _mat4.compose(_pos, _quat, _scale);
        this.currentInstanced.setMatrixAt(i, _mat4);
      }
      this.currentInstanced.instanceMatrix.needsUpdate = true;
      animating = true;
    }

    // 2. Magnetic Field Lines & Chevrons
    const magMidFlip = physics.magnetFlipT > 0.14 && physics.magnetFlipT < 0.86;
    const fluxVisible = showMagnet && !magMidFlip;
    this.fluxGroup.visible = fluxVisible;
    if (fluxVisible) {
      this.fluxOffset = (this.fluxOffset + dtRealSec * 0.42) % 1.0;
      const curves = physics.magnetFlipped ? this.fluxCurvesUp : this.fluxCurvesDown;
      updateChevronsAcrossCurves(this.fluxInstanced, curves, FLUX_CHEVRONS_PER_LINE, this.fluxOffset);
      animating = true;
    }

    // 3. Ampere Force Vector Arrow (F = I L x B)
    const forceVisible = showMagnet && physics.forceDir !== 0 && !magMidFlip;
    this.forceArrowGroup.visible = forceVisible;
    if (forceVisible) {
      // Position directly above the center of conductor rod ab
      this.forceArrowGroup.position.copy(s2t(xRodMm, D.yRailC, D.zRod + 6.8));
      this.forceArrowGroup.scale.set(physics.forceDir > 0 ? 1 : -1, 1, 1);
    }

    return animating;
  }

  public dispose(): void {
    this.currentInstanced.geometry.dispose();
    this.currentMat.dispose();
    this.fluxInstanced.geometry.dispose();
    (this.fluxInstanced.material as THREE.Material).dispose();
    this.forceShaft.geometry.dispose();
    this.forceHead.geometry.dispose();
    (this.forceShaft.material as THREE.Material).dispose();
    this.flexShuntMesh.geometry.dispose();
    this.flexShuntMat.dispose();
    this.solderFixed.geometry.dispose();
    (this.solderFixed.material as THREE.Material).dispose();
  }
}
