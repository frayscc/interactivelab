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
const CURRENT_CHEVRON_COUNT = 32;
const FLUX_CHEVRONS_PER_LINE = 2;

interface FluxTier {
  xs: readonly number[];
  ys: readonly number[];
  group: THREE.Group;
  curvesDown: THREE.LineCurve3[];
  curvesUp: THREE.LineCurve3[];
  instanced: THREE.InstancedMesh;
}

const FLUX_TIER_SPECS: ReadonlyArray<{ xs: readonly number[]; ys: readonly number[] }> = [
  // Tier 0 (Weak < 0.70x): 2 x 2 = 4 sparse field lines
  { xs: [-68.0, -40.0], ys: [0.0, 16.0] },
  // Tier 1 (Normal 0.70..1.14x): 3 x 3 = 9 field lines
  { xs: [-74.0, -54.0, -34.0], ys: [-1.0, 8.0, 17.0] },
  // Tier 2 (Strong 1.15..1.59x): 4 x 3 = 12 dense field lines
  { xs: [-77.0, -61.5, -46.5, -31.0], ys: [-2.0, 8.0, 18.0] },
  // Tier 3 (Very Strong >= 1.60x): 5 x 4 = 20 very dense field lines
  { xs: [-78.0, -66.0, -54.0, -42.0, -30.0], ys: [-4.0, 4.0, 12.0, 20.0] },
];

const _pos = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _upAxis = new THREE.Vector3(0, 1, 0);

/**
 * 3D Physics Overlays & Dynamic Flexible Shunt Lead for `ampere-force`:
 *  1. Sleek InstancedMesh V-shaped current chevrons (speed & scale reflect I from sliding rheostat!)
 *  2. 4-tier dynamic magnetic field line density (4 -> 9 -> 12 -> 20 lines as B increases!)
 *  3. Proportional 3D Ampere Force arrow (F = B I L) + Constant Friction arrow (f)
 *  4. Real-time flexing copper shunt lead + silver solder beads on J2352 knife switch hinge
 */
export class AmpereForceOverlays {
  public readonly root = new THREE.Group();

  // Current chevrons
  private currentInstanced: THREE.InstancedMesh;
  private currentMat: THREE.MeshBasicMaterial;
  private currentOffset = 0;
  private lastLoopRodMm = -999;
  private lastLoopWiperMm = -999;
  private cachedRealLoop: THREE.CurvePath<THREE.Vector3>;
  private cachedSchemLoop: THREE.CurvePath<THREE.Vector3>;

  // 4-tier dynamic density magnetic field lines & chevrons
  private fluxTiers: FluxTier[] = [];
  private fluxLineMat: THREE.LineBasicMaterial;
  private fluxChevronGeo: THREE.BufferGeometry;
  private fluxChevronMat: THREE.MeshBasicMaterial;
  private fluxOffset = 0;

  // 3D Ampere Force Vector Arrow (Emerald Green #10b981, length proportional to |F_amp|)
  private forceArrowGroup = new THREE.Group();
  private forceShaft: THREE.Mesh;
  private forceHead: THREE.Mesh;

  // 3D Constant Friction Vector Arrow (Amber Orange #f97316, opposing velocity / static tendency)
  private frictionArrowGroup = new THREE.Group();
  private frictionShaft: THREE.Mesh;
  private frictionHead: THREE.Mesh;

  // Real-time flexible braided copper shunt wire on knife switch hinge + silver solder beads
  public readonly flexShuntGroup = new THREE.Group();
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

    const initWiper = D.xRhC + 0.5 * D.wiperHalfTravelMm;
    this.cachedRealLoop = buildRealisticCurrentLoop(D.xRod0, initWiper);
    this.cachedSchemLoop = buildSchematicCurrentLoop(D.xRod0, initWiper);
    this.lastLoopRodMm = D.xRod0;
    this.lastLoopWiperMm = initWiper;

    // 2. 4-Tier Dynamic Magnetic Field Lines (4 / 9 / 12 / 20 lines)
    this.fluxLineMat = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.44,
    });
    this.fluxChevronGeo = createSleekChevronGeometry(0.0044, 0.0016, 0.00052);
    this.fluxChevronMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0.88,
    });

    for (const spec of FLUX_TIER_SPECS) {
      const group = new THREE.Group();
      const curvesDown: THREE.LineCurve3[] = [];
      const curvesUp: THREE.LineCurve3[] = [];
      for (const xMm of spec.xs) {
        for (const yMm of spec.ys) {
          const pTop = s2t(xMm, yMm, 60.2);
          const pBot = s2t(xMm, yMm, 31.8);
          curvesDown.push(new THREE.LineCurve3(pTop, pBot));
          curvesUp.push(new THREE.LineCurve3(pBot, pTop));
          const geo = new THREE.BufferGeometry().setFromPoints([pTop, pBot]);
          group.add(new THREE.Line(geo, this.fluxLineMat));
        }
      }
      const totalArrows = spec.xs.length * spec.ys.length * FLUX_CHEVRONS_PER_LINE;
      const instanced = new THREE.InstancedMesh(this.fluxChevronGeo, this.fluxChevronMat, totalArrows);
      instanced.frustumCulled = false;
      group.add(instanced);
      group.visible = false;
      this.root.add(group);
      this.fluxTiers.push({ xs: spec.xs, ys: spec.ys, group, curvesDown, curvesUp, instanced });
    }

    // 3. 3D Ampere Force Vector Arrow (Emerald Green #10b981)
    const forceMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.45,
      roughness: 0.32,
      metalness: 0.15,
    });
    const shaftGeo = new THREE.CylinderGeometry(0.0012, 0.0012, 0.016, 16);
    shaftGeo.rotateZ(-Math.PI / 2);
    shaftGeo.translate(0.008, 0, 0);
    this.forceShaft = new THREE.Mesh(shaftGeo, forceMat);

    const headGeo = createSleekChevronGeometry(0.0082, 0.0034, 0.0016);
    headGeo.rotateZ(-Math.PI / 2);
    headGeo.translate(0.0175, 0, 0);
    this.forceHead = new THREE.Mesh(headGeo, forceMat);
    this.forceArrowGroup.add(this.forceShaft, this.forceHead);
    this.root.add(this.forceArrowGroup);

    // 3b. 3D Constant Friction Force Arrow (Amber-Orange #f97316, sits at rail contact level)
    const fricMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.38,
      roughness: 0.36,
      metalness: 0.12,
    });
    const fShaftGeo = new THREE.CylinderGeometry(0.00085, 0.00085, 0.010, 14);
    fShaftGeo.rotateZ(-Math.PI / 2);
    fShaftGeo.translate(0.005, 0, 0);
    this.frictionShaft = new THREE.Mesh(fShaftGeo, fricMat);

    const fHeadGeo = createSleekChevronGeometry(0.0058, 0.0024, 0.0012);
    fHeadGeo.rotateZ(-Math.PI / 2);
    fHeadGeo.translate(0.0112, 0, 0);
    this.frictionHead = new THREE.Mesh(fHeadGeo, fricMat);
    this.frictionArrowGroup.add(this.frictionShaft, this.frictionHead);
    this.root.add(this.frictionArrowGroup);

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
    this.solderFixed.position.copy(s2t(D.xSwHinge - 3.8, D.ySwC + 2.2, D.zBoard + 7.2));

    this.flexShuntMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.flexShuntMat);
    this.flexShuntMesh.castShadow = true;
    this.flexShuntGroup.add(this.flexShuntMesh, this.solderFixed, this.solderMoving);
    this.root.add(this.flexShuntGroup);
    this.updateFlexibleSwitchShunt(0);
  }

  private getFluxTierIndex(fieldStrength: number): number {
    if (fieldStrength < 0.70) return 0;
    if (fieldStrength < 1.15) return 1;
    if (fieldStrength < 1.60) return 2;
    return 3;
  }

  private updateFlexibleSwitchShunt(switchAngleRad: number): void {
    if (switchAngleRad === this.lastFlexAngle) return;
    this.lastFlexAngle = switchAngleRad;

    const p0 = s2t(D.xSwHinge - 3.8, D.ySwC + 2.2, D.zBoard + 7.2);
    const armLen = 5.2;
    const mx = D.xSwHinge + armLen * Math.cos(switchAngleRad);
    const mz = D.zMid + armLen * Math.sin(switchAngleRad);
    const my = D.ySwC + 0.95;
    const p3 = s2t(mx, my, mz);
    this.solderMoving.position.copy(p3);

    const p1 = s2t(D.xSwHinge - 3.2, D.ySwC + 4.4, D.zBoard + 10.2 + Math.sin(switchAngleRad) * 1.6);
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

    this.updateFlexibleSwitchShunt(physics.switchAngleRad);
    const shuntOpacity = Math.max(0, 1 - morphValue * 1.4);
    this.flexShuntGroup.visible = shuntOpacity > 0.02;

    const xRodMm = D.xRod0 + physics.xOffsetMm;
    const xWiperMm = D.xRhC + physics.getWiperOffsetMm();

    // 1. Current Chevrons (flow speed & visual size reflect real current I!)
    const currentMag = Math.abs(physics.currentAmp);
    const curVisible = showCurrent && currentMag > 0.05;
    this.currentInstanced.visible = curVisible;
    if (curVisible) {
      if (Math.abs(xRodMm - this.lastLoopRodMm) > 0.08 || Math.abs(xWiperMm - this.lastLoopWiperMm) > 0.08) {
        this.cachedRealLoop = buildRealisticCurrentLoop(xRodMm, xWiperMm);
        this.cachedSchemLoop = buildSchematicCurrentLoop(xRodMm, xWiperMm);
        this.lastLoopRodMm = xRodMm;
        this.lastLoopWiperMm = xWiperMm;
      }
      const activeLoop = morphValue > 0.55 ? this.cachedSchemLoop : this.cachedRealLoop;
      const dirSign = physics.currentAmp >= 0 ? 1 : -1;
      const currentSpeedFactor = 0.25 + (currentMag / 2.0) * 1.25;
      const speedScale = 0.18 * currentSpeedFactor * (0.35 + physics.simSpeed * 0.85);
      if (physics.playing) {
        this.currentOffset = (this.currentOffset + dtRealSec * speedScale * dirSign + 1.0) % 1.0;
        animating = true;
      }

      const s = 0.68 + Math.min(0.45, currentMag * 0.22);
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
    }

    // 2. Dynamic Density Magnetic Field Lines (4 / 9 / 12 / 20 lines)
    const magMidFlip = physics.magnetFlipT > 0.14 && physics.magnetFlipT < 0.86;
    const fluxVisible = showMagnet && !magMidFlip;
    const activeTier = this.getFluxTierIndex(physics.fieldStrength);

    for (let t = 0; t < this.fluxTiers.length; t++) {
      const tier = this.fluxTiers[t];
      const showTier = fluxVisible && t === activeTier;
      tier.group.visible = showTier;
      if (showTier) {
        // The permanent field remains visible at rest. Do not wake the GPU
        // solely to scroll a static direction marker after power is off.
        if (physics.playing && currentMag > 0.05) {
          this.fluxOffset = (this.fluxOffset + dtRealSec * (0.32 + physics.fieldStrength * 0.14)) % 1.0;
          animating = true;
        }
        const curves = physics.magnetFlipped ? tier.curvesUp : tier.curvesDown;
        updateChevronsAcrossCurves(tier.instanced, curves, FLUX_CHEVRONS_PER_LINE, this.fluxOffset);
      }
    }

    // 3. Proportional 3D Ampere Force Vector Arrow (length scales with |F_amp|!)
    const fAmpAbs = Math.abs(physics.ampereForceMn);
    const forceVisible = showMagnet && physics.forceDir !== 0 && fAmpAbs > 0.15 && !magMidFlip;
    this.forceArrowGroup.visible = forceVisible;
    if (forceVisible) {
      this.forceArrowGroup.position.copy(s2t(xRodMm, D.yRailC, D.zRod + 6.8));
      const lenScale = 0.48 + Math.min(1.45, fAmpAbs / 10.0);
      this.forceArrowGroup.scale.set(physics.forceDir > 0 ? lenScale : -lenScale, 1, 1);
    }

    // 3b. Constant Friction Force Arrow (shown while sliding or static-friction balanced!)
    const fFricAbs = Math.abs(physics.frictionForceMn);
    const fricVisible = showMagnet && fFricAbs > 0.15 && !magMidFlip;
    this.frictionArrowGroup.visible = fricVisible;
    if (fricVisible) {
      this.frictionArrowGroup.position.copy(s2t(xRodMm, D.yRailA, D.zRail + 1.2));
      const fLen = 0.55 + Math.min(0.65, fFricAbs / 3.0);
      this.frictionArrowGroup.scale.set(physics.frictionForceMn > 0 ? fLen : -fLen, 1, 1);
    }

    return animating;
  }

  public dispose(): void {
    this.currentInstanced.dispose();
    this.currentInstanced.geometry.dispose();
    this.currentMat.dispose();
    this.fluxLineMat.dispose();
    this.fluxChevronGeo.dispose();
    this.fluxChevronMat.dispose();
    for (const tier of this.fluxTiers) {
      tier.instanced.dispose();
      tier.group.traverse(o => {
        if ((o as THREE.Line).isLine) {
          (o as THREE.Line).geometry.dispose();
        }
      });
    }
    this.forceShaft.geometry.dispose();
    this.forceHead.geometry.dispose();
    (this.forceShaft.material as THREE.Material).dispose();
    this.frictionShaft.geometry.dispose();
    this.frictionHead.geometry.dispose();
    (this.frictionShaft.material as THREE.Material).dispose();
    this.flexShuntMesh.geometry.dispose();
    this.flexShuntMat.dispose();
    this.solderFixed.geometry.dispose();
    (this.solderFixed.material as THREE.Material).dispose();
  }
}
