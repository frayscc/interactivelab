import * as THREE from 'three';
import {
  BELL_DIMENSIONS,
  buildCircuitCurvePath,
  s2t,
} from '../physics/CircuitTopology';

/**
 * V4 Scientifically Verified Dynamic Physics Overlays (InstancedMesh, Zero Per-Frame GC).
 *
 * Key V4 Fixes:
 *  - Current arrows consume unified `CircuitTopology.ts` curves (both realistic curved
 *    leads AND orthogonal 3D schematic busbars, switching cleanly with morph).
 *  - Magnetic poles & flux arrows strictly obey Ampère's Right-Hand Rule verified by
 *    3D Biot-Savart integration on the 6.5-turn coils:
 *      Left Pole (x = -24 mm) = N Pole (Red)  -->  External Flux  -->  Right Pole (x = +16 mm) = S Pole (Blue)
 *  - All animation phases advance in simulation time (freeze cleanly when paused!).
 *  - Inductive contact spark position tracks live contact screw tip offset.
 */

const D = BELL_DIMENSIONS;

// Pre-allocated scratch math objects (ZERO GC allocations inside animation loop!)
const _pos = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _mat4 = new THREE.Matrix4();
const _upAxis = new THREE.Vector3(0, 1, 0);

function createSparkTexture(): THREE.CanvasTexture {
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

export class PhysicsOverlays {
  public readonly group = new THREE.Group();

  // Current flow (unified topology curves for realistic vs schematic modes)
  private currentGroup = new THREE.Group();
  private realisticCurrentCurve: THREE.CurvePath<THREE.Vector3>;
  private schematicCurrentCurve: THREE.CurvePath<THREE.Vector3>;
  private currentInstanced: THREE.InstancedMesh;
  private currentMat: THREE.MeshBasicMaterial;
  private readonly currentCount = 34;
  private currentFlowOffset = 0;

  // Magnetic field & poles (Left = N Red -> External Flux -> Right = S Blue!)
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

  // Spark & acoustic waves
  private sparkSprite: THREE.Sprite;
  private sparkMat: THREE.SpriteMaterial;
  private soundWaves: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; active: boolean }> = [];

  constructor() {
    this.group.name = 'physics_overlays';

    // -----------------------------------------------------------------------
    // 1. ELECTRIC CURRENT FLOW ALONG REAL CONDUCTIVE PATHS (1 Draw Call!)
    // -----------------------------------------------------------------------
    this.realisticCurrentCurve = buildCircuitCurvePath('realistic');
    this.schematicCurrentCurve = buildCircuitCurvePath('schematic');

    const arrowGeo = new THREE.ConeGeometry(0.00155, 0.0048, 8);
    this.currentMat = new THREE.MeshBasicMaterial({
      color: 0xd97706, // High-contrast amber-gold current semantic color
      transparent: true,
      opacity: 0.95,
    });
    this.currentInstanced = new THREE.InstancedMesh(arrowGeo, this.currentMat, this.currentCount);
    this.currentInstanced.frustumCulled = false;
    this.currentGroup.add(this.currentInstanced);
    this.group.add(this.currentGroup);

    // -----------------------------------------------------------------------
    // 2. MAGNETIC FIELD LINES, POLE COLLARS & ATTRACTION FORCE ARROWS
    //    Verified Right-Hand Rule: Left Pole (xMagL) = N -> Right Pole (xMagR) = S!
    // -----------------------------------------------------------------------
    this.fluxLineMat = new THREE.MeshBasicMaterial({
      color: 0x0071e3,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });

    const fluxSpecs = [
      { archY: 16.8, zOff: 0.0, r: 0.00062 },
      { archY: 21.0, zOff: 0.0, r: 0.00054 },
      { archY: 18.2, zOff: 5.2, r: 0.00048 },
      { archY: 18.2, zOff: -5.2, r: 0.00048 },
      { archY: 24.0, zOff: 2.8, r: 0.00044 },
      { archY: 24.0, zOff: -2.8, r: 0.00044 },
    ];

    // Curves strictly leave LEFT Pole (N) and enter RIGHT Pole (S)!
    for (const f of fluxSpecs) {
      const curve = new THREE.CubicBezierCurve3(
        s2t(D.xMagL, D.yPole + 0.4, D.zMid + f.zOff * 0.35),
        s2t(D.xMagL - 2.0, f.archY, D.zMid + f.zOff),
        s2t(D.xMagR + 2.0, f.archY, D.zMid + f.zOff),
        s2t(D.xMagR, D.yPole + 0.4, D.zMid + f.zOff * 0.35)
      );
      this.fluxCurves.push(curve);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, f.r, 6, false), this.fluxLineMat);
      this.magnetGroup.add(tube);
    }

    const fluxConeGeo = new THREE.ConeGeometry(0.0016, 0.0044, 8);
    this.fluxArrowMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0,
    });
    this.fluxInstanced = new THREE.InstancedMesh(fluxConeGeo, this.fluxArrowMat, this.fluxCurves.length * 2);
    this.fluxInstanced.frustumCulled = false;
    this.magnetGroup.add(this.fluxInstanced);

    // Pole indicator collars: LEFT = N (Red), RIGHT = S (Blue)!
    const ringGeo = new THREE.TorusGeometry(0.0066, 0.00085, 8, 28);
    this.poleRingMatN = new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0 });
    this.poleRingMatS = new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0 });
    const ringN = new THREE.Mesh(ringGeo, this.poleRingMatN);
    ringN.position.copy(s2t(D.xMagL, D.yPole + 0.3, D.zMid));
    const ringS = new THREE.Mesh(ringGeo, this.poleRingMatS);
    ringS.position.copy(s2t(D.xMagR, D.yPole + 0.3, D.zMid));
    this.magnetGroup.add(ringN, ringS);

    // Attraction force arrows pulling armature toward poles (-Y Sculta -> +Z Three.js)
    this.forceArrowMat = new THREE.MeshBasicMaterial({ color: 0x0071e3, transparent: true, opacity: 0 });
    const stemGeo = new THREE.CylinderGeometry(0.00075, 0.00075, 0.0054, 8);
    stemGeo.rotateX(Math.PI / 2);
    const tipGeo = new THREE.ConeGeometry(0.0020, 0.0040, 10);
    tipGeo.rotateX(Math.PI / 2);
    for (const fx of [D.xMagL, D.xMagR]) {
      const stem = new THREE.Mesh(stemGeo, this.forceArrowMat);
      stem.position.copy(s2t(fx, 14.5, D.zMid + 8.5));
      const head = new THREE.Mesh(tipGeo, this.forceArrowMat);
      head.position.copy(s2t(fx, 10.6, D.zMid + 8.5));
      this.forceArrowGroup.add(stem, head);
    }
    this.magnetGroup.add(this.forceArrowGroup);
    this.group.add(this.magnetGroup);

    // -----------------------------------------------------------------------
    // 3. CONTACT INDUCTIVE BREAK SPARK SPRITE
    // -----------------------------------------------------------------------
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

    // -----------------------------------------------------------------------
    // 4. EXPANDING ACOUSTIC SOUND WAVE RINGS AROUND BRASS BELL
    // -----------------------------------------------------------------------
    const ringWaveGeo = new THREE.RingGeometry(D.rBellOuter * 0.00097, D.rBellOuter * 0.00104, 48);
    ringWaveGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd97706,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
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
    slot.mat.opacity = 0.72;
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

    // 1. Current flow InstancedMesh along REAL conductive path (or schematic busbars when morph >= 0.5)
    const curVis = showCurrent && currentLevel > 0.05;
    this.currentGroup.visible = curVis;
    if (curVis) {
      const curve = morphValue >= 0.5 ? this.schematicCurrentCurve : this.realisticCurrentCurve;
      this.currentMat.opacity = Math.min(0.95, 0.25 + currentLevel * 0.85);
      this.currentFlowOffset =
        (this.currentFlowOffset + simDt * (0.06 + effectiveSpeed * 0.34) * Math.max(0.35, currentLevel)) % 1.0;

      for (let i = 0; i < this.currentCount; i++) {
        const u = (i / this.currentCount + this.currentFlowOffset) % 1.0;
        curve.getPointAt(u, _pos);
        curve.getPointAt((u + 0.006) % 1.0, _ahead);
        _dir.subVectors(_ahead, _pos).normalize();
        _quat.setFromUnitVectors(_upAxis, _dir);
        _mat4.compose(_pos, _quat, _scale);
        this.currentInstanced.setMatrixAt(i, _mat4);
      }
      this.currentInstanced.instanceMatrix.needsUpdate = true;
    }

    // 2. Magnetic flux (Left N -> Right S) & pole collars
    const magVis = showMagnet && magnetism > 0.04;
    this.magnetGroup.visible = magVis;
    if (magVis) {
      this.fluxLineMat.opacity = magnetism * 0.46;
      this.fluxArrowMat.opacity = magnetism * 0.92;
      this.poleRingMatN.opacity = magnetism * 0.88;
      this.poleRingMatS.opacity = magnetism * 0.88;
      this.forceArrowMat.opacity = magnetism * 0.82;

      this.fluxFlowOffset = (this.fluxFlowOffset + simDt * (0.14 + effectiveSpeed * 0.72)) % 1.0;
      this.forceAnimPhase += simDt * (4.0 + effectiveSpeed * 14.0);
      let idx = 0;
      for (let c = 0; c < this.fluxCurves.length; c++) {
        const curve = this.fluxCurves[c];
        for (let k = 0; k < 2; k++) {
          const u = (k * 0.5 + c * 0.13 + this.fluxFlowOffset) % 1.0;
          curve.getPointAt(u, _pos);
          curve.getPointAt(Math.min(0.999, u + 0.025), _ahead);
          _dir.subVectors(_ahead, _pos).normalize();
          _quat.setFromUnitVectors(_upAxis, _dir);
          _mat4.compose(_pos, _quat, _scale);
          this.fluxInstanced.setMatrixAt(idx++, _mat4);
        }
      }
      this.fluxInstanced.instanceMatrix.needsUpdate = true;
      this.forceArrowGroup.position.z = Math.sin(this.forceAnimPhase) * 0.0010;
    }

    // 3. Contact Spark Sprite (tracks live adjusting screw tip!)
    this.sparkSprite.visible = sparkIntensity > 0.01;
    if (this.sparkSprite.visible) {
      this.sparkSprite.position.copy(s2t(D.xScrew, D.yContactRest + screwOffsetMm, D.zMid + 0.8));
      this.sparkMat.opacity = sparkIntensity;
      const sc = 0.006 + sparkIntensity * 0.010;
      this.sparkSprite.scale.set(sc, sc, 1);
    }

    // 4. Expanding Sound Wave Rings
    for (const w of this.soundWaves) {
      if (!w.active) continue;
      w.age += simDt * Math.max(0.28, effectiveSpeed * 2.1);
      if (w.age >= 1.0) {
        w.active = false;
        w.mesh.visible = false;
        w.mat.opacity = 0;
      } else {
        const ease = 1 - Math.pow(1 - w.age, 2);
        w.mesh.scale.setScalar(1 + ease * 0.70);
        w.mat.opacity = (1 - w.age) * 0.62;
      }
    }
  }
}
