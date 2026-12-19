import * as THREE from 'three';
import {
  createSleekChevronGeometry,
  updateChevronsAcrossCurves,
  updateChevronsAlongCurve,
} from '../../core/OverlayPrimitives';
import {
  COIL_DIMENSIONS,
  buildCurrentLoop,
  rotateCoilWorld,
  s2t,
} from './topology';
import type { CoilPhysics } from './physics';

const D = COIL_DIMENSIONS;
const CURRENT_CHEVRON_COUNT = 30;
const FLUX_CHEVRONS_PER_LINE = 2;

/**
 * 3D Physics Overlays for `coil-in-magnetic-field`:
 *  1. Sleek InstancedMesh V-shaped current chevrons (follow rotating coil abcd & flex leads!)
 *  2. Horizontal magnetic field lines (Right N -> Left S) + sleek V-chevrons (InstancedMesh)
 *  3. Dual 3D Ampere Force Arrows on sides ab (ALWAYS UP) & cd (ALWAYS DOWN)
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

  constructor() {
    this.root.name = 'coil_in_magnetic_field_overlays';

    // 1. Current chevrons
    const curGeo = createSleekChevronGeometry(0.0048, 0.0018, 0.00062);
    this.currentMat = new THREE.MeshBasicMaterial({
      color: 0xffcd22,
      toneMapped: false,
      transparent: true,
      opacity: 0.94,
    });
    // The path follows the conductor centreline. Offset only its annotation
    // to the near surface and face its wings toward each camera (also PIP).
    // Keep the exact 3D tangent and depth testing, so poles still occlude it.
    this.currentMat.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        vec4 mvPosition = modelViewMatrix * instanceMatrix[3];
        vec3 along = mat3(modelViewMatrix) * instanceMatrix[1].xyz;
        vec3 view = normalize(-mvPosition.xyz);
        vec3 width = cross(along, view);
        float size = length(along);
        width = length(width) > 0.0001 ? normalize(width) : normalize(mat3(modelViewMatrix) * instanceMatrix[0].xyz);
        vec3 face = normalize(cross(width, along));
        mvPosition.xyz += along * position.y + width * position.x * size
                        + face * (0.00122 + position.z * size);
        gl_Position = projectionMatrix * mvPosition;
      `);
    };
    this.currentInstanced = new THREE.InstancedMesh(curGeo, this.currentMat, CURRENT_CHEVRON_COUNT);
    // Draw after the transparent insulating sleeves, still depth-tested
    // against actual metal and the magnetic poles.
    this.currentInstanced.renderOrder = 2;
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
  }

  public sync(
    dtRealSec: number,
    physics: CoilPhysics,
    morphValue: number,
    showCurrent: boolean,
    showMagnet: boolean
  ): boolean {
    let animated = false;
    const dt = Math.min(dtRealSec, 0.05);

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
  }
}
