import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  createSleekChevronGeometry,
  createSparkTexture,
  updateChevronsAcrossCurves,
  updateChevronsAlongCurve,
} from '../../core/OverlayPrimitives';
import { BELL_DIMENSIONS, buildCircuitCurvePath, s2t } from './topology';

const D = BELL_DIMENSIONS;

/**
 * Electric Bell Physics Overlays built on InteractiveLab's shared zero-GC OverlayPrimitives.
 */
export class BellOverlays {
  public readonly group = new THREE.Group();

  private currentGroup = new THREE.Group();
  private realisticCurrentCurve: THREE.CurvePath<THREE.Vector3>;
  private schematicCurrentCurve: THREE.CurvePath<THREE.Vector3>;
  private currentInstanced: THREE.InstancedMesh;
  private currentMat: THREE.MeshBasicMaterial;
  private readonly currentCount = 28;
  private currentFlowOffset = 0;

  private magnetGroup = new THREE.Group();
  private fluxCurves: THREE.CubicBezierCurve3[] = [];
  private fluxLineMat: THREE.MeshBasicMaterial;
  private fluxInstanced: THREE.InstancedMesh;
  private fluxArrowMat: THREE.MeshBasicMaterial;
  private poleRingMatN: THREE.MeshBasicMaterial;
  private poleRingMatS: THREE.MeshBasicMaterial;
  private forceArrowGroup = new THREE.Group();
  private forceArrowMat: THREE.MeshBasicMaterial;
  private fluxFlowOffset = 0;
  private forceAnimPhase = 0;

  private sparkSprite: THREE.Sprite;
  private sparkMat: THREE.SpriteMaterial;
  private soundWaves: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; active: boolean }> = [];

  constructor() {
    this.group.name = 'electric_bell_overlays';

    // 1. Sleek Current Chevrons
    this.realisticCurrentCurve = buildCircuitCurvePath('realistic');
    this.schematicCurrentCurve = buildCircuitCurvePath('schematic');

    const chevronGeo = createSleekChevronGeometry(0.0048, 0.0019, 0.00065);
    this.currentMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.94 });
    this.currentInstanced = new THREE.InstancedMesh(chevronGeo, this.currentMat, this.currentCount);
    this.currentInstanced.frustumCulled = false;
    this.currentGroup.add(this.currentInstanced);
    this.group.add(this.currentGroup);

    // 2. Magnetic Flux & Poles (Left N -> Right S)
    this.fluxLineMat = new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0, depthWrite: false });
    const fluxSpecs = [
      { archY: 16.8, zOff: 0.0, r: 0.00052 },
      { archY: 21.0, zOff: 0.0, r: 0.00046 },
      { archY: 18.2, zOff: 5.0, r: 0.00042 },
      { archY: 18.2, zOff: -5.0, r: 0.00042 },
      { archY: 24.0, zOff: 2.8, r: 0.00038 },
      { archY: 24.0, zOff: -2.8, r: 0.00038 },
    ];
    const lines: THREE.BufferGeometry[] = [];
    for (const f of fluxSpecs) {
      const curve = new THREE.CubicBezierCurve3(
        s2t(D.xMagL, D.yPole + 0.4, D.zMid + f.zOff * 0.35),
        s2t(D.xMagL - 2.0, f.archY, D.zMid + f.zOff),
        s2t(D.xMagR + 2.0, f.archY, D.zMid + f.zOff),
        s2t(D.xMagR, D.yPole + 0.4, D.zMid + f.zOff * 0.35)
      );
      this.fluxCurves.push(curve);
      lines.push(new THREE.TubeGeometry(curve, 24, f.r, 6, false));
    }
    this.magnetGroup.add(new THREE.Mesh(mergeGeometries(lines), this.fluxLineMat));
    lines.forEach(line => line.dispose());

    const fluxChevronGeo = createSleekChevronGeometry(0.0038, 0.0014, 0.0005);
    this.fluxArrowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0 });
    this.fluxInstanced = new THREE.InstancedMesh(fluxChevronGeo, this.fluxArrowMat, this.fluxCurves.length * 2);
    this.fluxInstanced.frustumCulled = false;
    this.magnetGroup.add(this.fluxInstanced);

    const ringGeo = new THREE.TorusGeometry(0.0066, 0.00075, 8, 28);
    this.poleRingMatN = new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0 });
    this.poleRingMatS = new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0 });
    const ringN = new THREE.Mesh(ringGeo, this.poleRingMatN);
    ringN.position.copy(s2t(D.xMagL, D.yPole + 0.3, D.zMid));
    const ringS = new THREE.Mesh(ringGeo, this.poleRingMatS);
    ringS.position.copy(s2t(D.xMagR, D.yPole + 0.3, D.zMid));
    this.magnetGroup.add(ringN, ringS);

    this.forceArrowMat = new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0 });
    const stemGeo = new THREE.CylinderGeometry(0.00065, 0.00065, 0.0048, 8);
    stemGeo.rotateX(Math.PI / 2);
    const tipGeo = createSleekChevronGeometry(0.0036, 0.0016, 0.0006);
    tipGeo.rotateX(Math.PI / 2);
    stemGeo.deleteAttribute('uv');
    const arrow = mergeGeometries([stemGeo, tipGeo.translate(0, 0, 0.0037)]);
    stemGeo.dispose();
    tipGeo.dispose();
    const forces = new THREE.InstancedMesh(arrow, this.forceArrowMat, 2);
    forces.setMatrixAt(0, new THREE.Matrix4().makeTranslation(s2t(D.xMagL, 14.5, D.zMid + 8.5)));
    forces.setMatrixAt(1, new THREE.Matrix4().makeTranslation(s2t(D.xMagR, 14.5, D.zMid + 8.5)));
    this.forceArrowGroup.add(forces);
    this.magnetGroup.add(this.forceArrowGroup);
    this.group.add(this.magnetGroup);

    // 3. Contact Spark
    this.sparkMat = new THREE.SpriteMaterial({
      map: createSparkTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkSprite = new THREE.Sprite(this.sparkMat);
    this.sparkSprite.position.copy(s2t(D.xScrew, D.yContactRest, D.zMid + 1.0));
    this.sparkSprite.scale.set(0.010, 0.010, 1);
    this.group.add(this.sparkSprite);

    // 4. Sound Wave Rings
    const ringWaveGeo = new THREE.RingGeometry(D.rBellOuter * 0.00097, D.rBellOuter * 0.00103, 48);
    ringWaveGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd97706,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringWaveGeo, mat);
      mesh.position.copy(s2t(D.xBell, D.yBell, D.zMid + 1.2));
      mesh.visible = false;
      this.group.add(mesh);
      this.soundWaves.push({ mesh, mat, age: 99, active: false });
    }
  }

  public triggerSoundWave(): void {
    const slot = this.soundWaves.find(w => !w.active) ?? this.soundWaves[0];
    slot.active = true;
    slot.age = 0;
    slot.mesh.visible = true;
    slot.mesh.scale.setScalar(1);
    slot.mat.opacity = 0.68;
  }

  public reset(): void {
    for (const w of this.soundWaves) {
      w.active = false;
      w.age = 99;
      w.mesh.visible = false;
      w.mat.opacity = 0;
    }
    this.sparkSprite.visible = false;
    this.currentFlowOffset = 0;
    this.fluxFlowOffset = 0;
    this.forceAnimPhase = 0;
  }

  public hasActiveTransients(): boolean {
    return this.soundWaves.some(w => w.active);
  }

  public update(
    dt: number,
    effectiveSpeed: number,
    isPlaying: boolean,
    morphValue: number,
    currentLevel: number,
    magnetism: number,
    sparkIntensity: number,
    screwOffsetMm: number,
    showCurrent: boolean,
    showMagnet: boolean
  ): void {
    const simDt = isPlaying ? dt : 0;

    const curVis = showCurrent && currentLevel > 0.05;
    this.currentGroup.visible = curVis;
    if (curVis) {
      const curve = morphValue >= 0.5 ? this.schematicCurrentCurve : this.realisticCurrentCurve;
      this.currentMat.opacity = Math.min(0.95, 0.25 + currentLevel * 0.78);
      this.currentFlowOffset =
        (this.currentFlowOffset + simDt * (0.05 + effectiveSpeed * 0.34) * Math.max(0.25, currentLevel)) % 1.0;
      updateChevronsAlongCurve(
        this.currentInstanced,
        curve,
        this.currentCount,
        this.currentFlowOffset,
        0.85 + currentLevel * 0.25
      );
    }

    const magVis = showMagnet && magnetism > 0.04;
    this.magnetGroup.visible = magVis;
    if (magVis) {
      this.fluxLineMat.opacity = magnetism * 0.44;
      this.fluxArrowMat.opacity = magnetism * 0.90;
      this.poleRingMatN.opacity = magnetism * 0.86;
      this.poleRingMatS.opacity = magnetism * 0.86;
      this.forceArrowMat.opacity = magnetism * 0.80;

      this.fluxFlowOffset = (this.fluxFlowOffset + simDt * (0.14 + effectiveSpeed * 0.72)) % 1.0;
      this.forceAnimPhase += simDt * (4.0 + effectiveSpeed * 14.0);
      updateChevronsAcrossCurves(this.fluxInstanced, this.fluxCurves, 2, this.fluxFlowOffset);
      this.forceArrowGroup.position.z = Math.sin(this.forceAnimPhase) * 0.0010;
    }

    const showTransients = showCurrent || showMagnet;
    this.sparkSprite.visible = showTransients && isPlaying && sparkIntensity > 0.01;
    if (this.sparkSprite.visible) {
      this.sparkSprite.position.copy(s2t(D.xScrew, D.yContactRest + screwOffsetMm, D.zMid + 0.8));
      this.sparkMat.opacity = sparkIntensity;
      const sc = 0.006 + sparkIntensity * 0.010;
      this.sparkSprite.scale.set(sc, sc, 1);
    }

    for (const w of this.soundWaves) {
      if (!w.active) continue;
      w.age += dt * (isPlaying ? Math.max(0.28, effectiveSpeed * 2.1) : 3.5);
      if (!showTransients || w.age >= 1.0) {
        w.active = false;
        w.mesh.visible = false;
        w.mat.opacity = 0;
      } else {
        const ease = 1 - Math.pow(1 - w.age, 2);
        w.mesh.scale.setScalar(1 + ease * 0.70);
        w.mat.opacity = (1 - w.age) * 0.60;
      }
    }
  }

  public dispose(): void {
    this.group.traverse(obj => {
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.dispose();
      }
    });
    this.sparkMat.map?.dispose();
    this.sparkMat.dispose();
  }
}
