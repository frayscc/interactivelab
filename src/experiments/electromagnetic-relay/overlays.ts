import * as THREE from 'three';
import {
  createSleekChevronGeometry,
  createSparkTexture,
  updateChevronsAcrossCurves,
  updateChevronsAlongCurve,
} from '../../core/OverlayPrimitives';
import {
  RELAY_DIMENSIONS,
  buildControlCircuitCurve,
  buildWorkingCircuitCurve,
  s2t,
} from './topology';

const D = RELAY_DIMENSIONS;

function createHaloTexture(innerRgba: string, midRgba: string, outerRgba: string): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.35, midRgba);
  g.addColorStop(1.0, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Electromagnetic Relay Physics Overlays (Zero-GC InstancedMesh):
 *  - Control Circuit current chevrons (amber-gold)
 *  - Working Circuit current chevrons (emerald-green for NC branch A / coral-red for NO branch C)
 *  - Vertical Electromagnet magnetic field (Top N red ring, Bottom S blue ring, arched 3D flux lines + chevrons + downward attraction force arrows)
 *  - Indicator lamp additive glow halos (Green & Red)
 *  - Contact switching spark sprite
 */
export class RelayOverlays {
  public readonly group = new THREE.Group();

  // 1. Control Circuit Current Chevrons
  private controlGroup = new THREE.Group();
  private controlRealCurve: THREE.CurvePath<THREE.Vector3>;
  private controlSchemCurve: THREE.CurvePath<THREE.Vector3>;
  private controlInstanced: THREE.InstancedMesh;
  private controlMat: THREE.MeshBasicMaterial;
  private readonly controlCount = 24;
  private controlFlowOffset = 0;

  // 2. Working Circuit Current Chevrons
  private workGroup = new THREE.Group();
  private workGreenRealCurve: THREE.CurvePath<THREE.Vector3>;
  private workGreenSchemCurve: THREE.CurvePath<THREE.Vector3>;
  private workRedRealCurve: THREE.CurvePath<THREE.Vector3>;
  private workRedSchemCurve: THREE.CurvePath<THREE.Vector3>;
  private workInstanced: THREE.InstancedMesh;
  private workMat: THREE.MeshBasicMaterial;
  private readonly workCount = 22;
  private workFlowOffset = 0;

  // 3. Electromagnet Magnetic Field (Top = N, Bottom = S)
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

  // 4. Lamp Glow Halos, Switching Spark & Flexible Braided Copper Shunt Wire (follows Moving Contact B!)
  private greenHalo: THREE.Sprite;
  private greenHaloMat: THREE.SpriteMaterial;
  private redHalo: THREE.Sprite;
  private redHaloMat: THREE.SpriteMaterial;
  private sparkSprite: THREE.Sprite;
  private sparkMat: THREE.SpriteMaterial;
  public readonly flexRealMesh: THREE.Mesh;
  private flexRealMat: THREE.MeshStandardMaterial;
  public readonly flexSolderTop: THREE.Mesh;
  private flexSolderBot: THREE.Mesh;
  private flexSolderMat: THREE.MeshStandardMaterial;
  private flexSchemMesh: THREE.Mesh;
  private flexSchemMat: THREE.MeshStandardMaterial;
  private lastFlexTheta = -999;

  constructor() {
    this.group.name = 'electromagnetic_relay_overlays';

    // 1. Control Circuit Current Chevrons (Amber-Gold)
    this.controlRealCurve = buildControlCircuitCurve('realistic');
    this.controlSchemCurve = buildControlCircuitCurve('schematic');
    const chevronGeo = createSleekChevronGeometry(0.0046, 0.0018, 0.00062);
    this.controlMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.94 });
    this.controlInstanced = new THREE.InstancedMesh(chevronGeo, this.controlMat, this.controlCount);
    this.controlInstanced.frustumCulled = false;
    this.controlGroup.add(this.controlInstanced);
    this.group.add(this.controlGroup);

    // 2. Working Circuit Current Chevrons (Green for NC / Red for NO)
    this.workGreenRealCurve = buildWorkingCircuitCurve('green', 'realistic');
    this.workGreenSchemCurve = buildWorkingCircuitCurve('green', 'schematic');
    this.workRedRealCurve = buildWorkingCircuitCurve('red', 'realistic');
    this.workRedSchemCurve = buildWorkingCircuitCurve('red', 'schematic');
    this.workMat = new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.94 });
    this.workInstanced = new THREE.InstancedMesh(chevronGeo, this.workMat, this.workCount);
    this.workInstanced.frustumCulled = false;
    this.workGroup.add(this.workInstanced);
    this.group.add(this.workGroup);

    // 3. Vertical Electromagnet Flux Lines (Top N -> arching outward -> Bottom S)
    this.fluxLineMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const angles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5, Math.PI * 0.25, Math.PI * 1.25];
    for (let i = 0; i < angles.length; i++) {
      const a = angles[i];
      const rOut = i < 4 ? 22.5 : 27.0;
      const dx = Math.cos(a) * rOut;
      const dy = Math.sin(a) * rOut;
      const curve = new THREE.CubicBezierCurve3(
        s2t(D.xCoil + Math.cos(a) * 4.2, D.yCoil + Math.sin(a) * 4.2, D.zPole + 0.5),
        s2t(D.xCoil + dx, D.yCoil + dy, D.zPole + 10.0),
        s2t(D.xCoil + dx, D.yCoil + dy, D.zSub + 1.0),
        s2t(D.xCoil + Math.cos(a) * 5.0, D.yCoil + Math.sin(a) * 5.0, D.zSub + 4.0)
      );
      this.fluxCurves.push(curve);
      this.magnetGroup.add(
        new THREE.Mesh(new THREE.TubeGeometry(curve, 24, i < 4 ? 0.00046 : 0.00038, 6, false), this.fluxLineMat)
      );
    }

    const fluxChevronGeo = createSleekChevronGeometry(0.0036, 0.0014, 0.00048);
    this.fluxArrowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0 });
    this.fluxInstanced = new THREE.InstancedMesh(fluxChevronGeo, this.fluxArrowMat, this.fluxCurves.length * 2);
    this.fluxInstanced.frustumCulled = false;
    this.magnetGroup.add(this.fluxInstanced);

    // Pole Rings (Horizontal around vertical core: Top N = Red, Bottom S = Blue)
    const ringGeo = new THREE.TorusGeometry(0.0074, 0.00075, 8, 28);
    ringGeo.rotateX(Math.PI / 2);
    this.poleRingMatN = new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0 });
    this.poleRingMatS = new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0 });
    const ringN = new THREE.Mesh(ringGeo, this.poleRingMatN);
    ringN.position.copy(s2t(D.xCoil, D.yCoil, D.zPole + 0.4));
    const ringS = new THREE.Mesh(ringGeo, this.poleRingMatS);
    ringS.position.copy(s2t(D.xCoil, D.yCoil, D.zSub + 4.5));
    this.magnetGroup.add(ringN, ringS);

    // Downward Magnetic Attraction Force Arrows above armature over electromagnet pole
    this.forceArrowMat = new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0 });
    const stemGeo = new THREE.CylinderGeometry(0.00065, 0.00065, 0.0052, 8);
    const tipGeo = createSleekChevronGeometry(0.0036, 0.0016, 0.0006);
    tipGeo.rotateZ(Math.PI); // pointing downward (-Y in Three.js)
    for (const dx of [-5.0, 5.0]) {
      const stem = new THREE.Mesh(stemGeo, this.forceArrowMat);
      stem.position.copy(s2t(D.xCoil + dx, D.yCoil, D.zPiv + 7.2));
      const head = new THREE.Mesh(tipGeo, this.forceArrowMat);
      head.position.copy(s2t(D.xCoil + dx, D.yCoil, D.zPiv + 3.8));
      this.forceArrowGroup.add(stem, head);
    }
    this.magnetGroup.add(this.forceArrowGroup);
    this.group.add(this.magnetGroup);

    // 4. Lamp Glow Halos
    this.greenHaloMat = new THREE.SpriteMaterial({
      map: createHaloTexture('rgba(167,243,208,0.92)', 'rgba(16,185,129,0.45)', 'rgba(16,185,129,0)'),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.greenHalo = new THREE.Sprite(this.greenHaloMat);
    this.greenHalo.position.copy(s2t(D.xLamp, D.yGreen, D.zBoard + 27.5));
    this.greenHalo.scale.set(0.044, 0.044, 1);
    this.group.add(this.greenHalo);

    this.redHaloMat = new THREE.SpriteMaterial({
      map: createHaloTexture('rgba(254,202,202,0.94)', 'rgba(239,68,68,0.48)', 'rgba(239,68,68,0)'),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.redHalo = new THREE.Sprite(this.redHaloMat);
    this.redHalo.position.copy(s2t(D.xLamp, D.yRed, D.zBoard + 27.5));
    this.redHalo.scale.set(0.044, 0.044, 1);
    this.group.add(this.redHalo);

    // 5. Contact Switching Spark
    this.sparkMat = new THREE.SpriteMaterial({
      map: createSparkTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkSprite = new THREE.Sprite(this.sparkMat);
    this.sparkSprite.position.copy(s2t(D.xCon, D.yCoil, D.zContactA));
    this.sparkSprite.scale.set(0.011, 0.011, 1);
    this.group.add(this.sparkSprite);

    // 6. Dynamic Flexible Braided Copper Shunt Wire (Moving Contact B -> Terminal B)
    //    Rebuilt smoothly whenever armature tilts so it flexes realistically with ZERO clipping!
    this.flexRealMat = new THREE.MeshStandardMaterial({
      color: 0xc2632b,
      metalness: 0.86,
      roughness: 0.32,
      transparent: false,
      opacity: 1,
    });
    this.flexSchemMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.14,
      roughness: 0.42,
      transparent: true,
      opacity: 0,
    });
    this.flexRealMesh = new THREE.Mesh(this.buildFlexRealGeometry(0), this.flexRealMat);
    this.flexRealMesh.castShadow = true;
    this.flexRealMesh.receiveShadow = true;

    // Realistic tin-silver solder fillet domes at both ends of the flexible braided copper shunt (ZERO gap!)
    this.flexSolderMat = new THREE.MeshStandardMaterial({
      color: 0xd4d8de,
      metalness: 0.92,
      roughness: 0.24,
      transparent: false,
      opacity: 1,
    });
    const solderGeo = new THREE.SphereGeometry(0.0019, 18, 12);
    this.flexSolderTop = new THREE.Mesh(solderGeo, this.flexSolderMat);
    this.flexSolderTop.scale.set(1.25, 0.72, 1.15);
    this.flexSolderTop.castShadow = true;
    const [tx0, ty0, tz0] = this.getMovingContactAttachMm(0);
    this.flexSolderTop.position.copy(s2t(tx0, ty0, tz0));

    this.flexSolderBot = new THREE.Mesh(solderGeo, this.flexSolderMat);
    this.flexSolderBot.scale.set(1.15, 0.85, 1.15);
    this.flexSolderBot.position.copy(s2t(36.0, -34.0, D.zSub + 7.5));

    this.flexSchemMesh = new THREE.Mesh(this.buildFlexSchemGeometry(0), this.flexSchemMat);
    this.flexSchemMesh.visible = false;
    this.group.add(this.flexRealMesh, this.flexSolderTop, this.flexSolderBot, this.flexSchemMesh);
  }

  /** Compute live world attachment point flush on the flat underside of moving contact B blade. */
  private getMovingContactAttachMm(theta: number): [number, number, number] {
    const dx = 26.2 - D.xPiv; // squarely on flat section of bronze contact blade (x=25.5..35.5)
    const dz = -0.5; // flush into blade underside (z_piv - 0.6) -> zero air gap!
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return [D.xPiv + dx * c + dz * s, D.yCoil, D.zPiv - dx * s + dz * c];
  }

  private buildFlexRealGeometry(theta: number): THREE.TubeGeometry {
    const [tx, ty, tz] = this.getMovingContactAttachMm(theta);
    const flexBulge = theta * 26.0; // natural slack bow outward & downward as moving contact drops
    const curve = new THREE.CubicBezierCurve3(
      s2t(tx, ty, tz),
      s2t(tx + 0.8 + flexBulge * 0.4, -10.5 - flexBulge * 0.6, tz - 14.5 - flexBulge * 0.8),
      s2t(29.8 + flexBulge * 0.3, -24.5 - flexBulge * 0.4, 29.0 - flexBulge * 0.5),
      s2t(36.0, -34.0, D.zSub + 7.5)
    );
    return new THREE.TubeGeometry(curve, 22, 0.00095, 10, false);
  }

  private buildFlexSchemGeometry(theta: number): THREE.TubeGeometry {
    const [tx, ty, tz] = this.getMovingContactAttachMm(theta);
    const flexBulge = theta * 20.0;
    const curve = new THREE.CubicBezierCurve3(
      s2t(24.5, D.yCoil, D.zMid),
      s2t(24.5 + flexBulge * 0.5, D.yCoil - flexBulge * 0.4, D.zMid + (tz - D.zMid) * 0.35),
      s2t(tx + flexBulge * 0.3, ty - flexBulge * 0.2, D.zMid + (tz - D.zMid) * 0.72),
      s2t(tx, ty, tz)
    );
    return new THREE.TubeGeometry(curve, 18, 0.00095, 8, false);
  }

  public update(
    dt: number,
    effectiveSpeed: number,
    isPlaying: boolean,
    morphValue: number,
    theta: number,
    controlCurrent: number,
    activeWorkBranch: 'none' | 'green' | 'red',
    magnetism: number,
    sparkIntensity: number,
    sparkAtContact: 'A' | 'C',
    showCurrent: boolean,
    showMagnet: boolean
  ): void {
    const simDt = isPlaying ? dt : 0;
    const isSchem = morphValue >= 0.5;

    // 0. Dynamic Flexible Braided Copper Shunt Wire + Solder Fillets (zero gap, zero clipping!)
    if (theta !== this.lastFlexTheta) {
      this.lastFlexTheta = theta;
      this.flexRealMesh.geometry.dispose();
      this.flexRealMesh.geometry = this.buildFlexRealGeometry(theta);
      const [tx, ty, tz] = this.getMovingContactAttachMm(theta);
      this.flexSolderTop.position.copy(s2t(tx, ty, tz));
      this.flexSolderTop.rotation.z = -theta;
      this.flexSchemMesh.geometry.dispose();
      this.flexSchemMesh.geometry = this.buildFlexSchemGeometry(theta);
    }
    const realAlpha = 1.0 - THREE.MathUtils.smoothstep(morphValue, 0.12, 0.78);
    const schemAlpha = THREE.MathUtils.smoothstep(morphValue, 0.24, 0.9);
    const realVis = realAlpha > 0.015;
    this.flexRealMesh.visible = realVis;
    this.flexSolderTop.visible = realVis;
    this.flexSolderBot.visible = realVis;
    this.flexRealMat.transparent = realAlpha < 0.995;
    this.flexRealMat.opacity = realAlpha;
    this.flexRealMat.depthWrite = realAlpha >= 0.995;
    this.flexSolderMat.transparent = realAlpha < 0.995;
    this.flexSolderMat.opacity = realAlpha;
    this.flexSolderMat.depthWrite = realAlpha >= 0.995;
    this.flexSchemMesh.visible = schemAlpha > 0.015;
    this.flexSchemMat.transparent = schemAlpha < 0.995;
    this.flexSchemMat.opacity = schemAlpha;
    this.flexSchemMat.depthWrite = schemAlpha >= 0.995;

    // Control circuit current chevrons
    const ctrlVis = showCurrent && controlCurrent > 0.05;
    this.controlGroup.visible = ctrlVis;
    if (ctrlVis) {
      const curve = isSchem ? this.controlSchemCurve : this.controlRealCurve;
      this.controlMat.opacity = Math.min(0.95, 0.25 + controlCurrent * 0.75);
      this.controlFlowOffset =
        (this.controlFlowOffset + simDt * (0.05 + effectiveSpeed * 0.30) * Math.max(0.25, controlCurrent)) % 1.0;
      updateChevronsAlongCurve(
        this.controlInstanced,
        curve,
        this.controlCount,
        this.controlFlowOffset,
        0.85 + controlCurrent * 0.22
      );
    }

    // Working circuit current chevrons (Green or Red)
    const workVis = showCurrent && activeWorkBranch !== 'none';
    this.workGroup.visible = workVis;
    if (workVis) {
      const curve =
        activeWorkBranch === 'green'
          ? isSchem
            ? this.workGreenSchemCurve
            : this.workGreenRealCurve
          : isSchem
            ? this.workRedSchemCurve
            : this.workRedRealCurve;
      this.workMat.color.setHex(activeWorkBranch === 'green' ? 0x10b981 : 0xef4444);
      this.workMat.opacity = 0.94;
      this.workFlowOffset = (this.workFlowOffset + simDt * (0.08 + effectiveSpeed * 0.42)) % 1.0;
      updateChevronsAlongCurve(this.workInstanced, curve, this.workCount, this.workFlowOffset, 1.05);
    }

    // Magnetic field lines, N/S rings & attraction arrows
    const magVis = showMagnet && magnetism > 0.04;
    this.magnetGroup.visible = magVis;
    if (magVis) {
      this.fluxLineMat.opacity = magnetism * 0.46;
      this.fluxArrowMat.opacity = magnetism * 0.90;
      this.poleRingMatN.opacity = magnetism * 0.88;
      this.poleRingMatS.opacity = magnetism * 0.88;
      this.forceArrowMat.opacity = magnetism * 0.82;

      this.fluxFlowOffset = (this.fluxFlowOffset + simDt * (0.14 + effectiveSpeed * 0.65)) % 1.0;
      this.forceAnimPhase += simDt * (4.0 + effectiveSpeed * 12.0);
      updateChevronsAcrossCurves(this.fluxInstanced, this.fluxCurves, 2, this.fluxFlowOffset);
      this.forceArrowGroup.position.y = Math.sin(this.forceAnimPhase) * 0.0011;
    }

    // Lamp Halos
    this.greenHalo.visible = activeWorkBranch === 'green';
    this.greenHaloMat.opacity = activeWorkBranch === 'green' ? 0.78 : 0;
    this.redHalo.visible = activeWorkBranch === 'red';
    this.redHaloMat.opacity = activeWorkBranch === 'red' ? 0.84 : 0;

    // Contact Spark
    this.sparkSprite.visible = sparkIntensity > 0.01;
    if (this.sparkSprite.visible) {
      const zSp = sparkAtContact === 'A' ? D.zContactA : D.zContactC;
      this.sparkSprite.position.copy(s2t(D.xCon, D.yCoil, zSp));
      this.sparkMat.opacity = sparkIntensity;
      const sc = 0.006 + sparkIntensity * 0.010;
      this.sparkSprite.scale.set(sc, sc, 1);
    }
  }

  public dispose(): void {
    this.controlInstanced.dispose();
    this.workInstanced.dispose();
    this.fluxInstanced.dispose();
    this.group.traverse(obj => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.dispose();
      }
    });
    this.greenHaloMat.map?.dispose();
    this.greenHaloMat.dispose();
    this.redHaloMat.map?.dispose();
    this.redHaloMat.dispose();
    this.sparkMat.map?.dispose();
    this.sparkMat.dispose();
  }
}
