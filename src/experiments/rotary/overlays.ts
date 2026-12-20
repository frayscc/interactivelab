import * as T from 'three';
import { createSleekChevronGeometry, updateChevronsAcrossCurves } from '../../core/OverlayPrimitives';
import type { VisualSyncOptions } from '../../core/types';
import { benchPaths as P, COIL_DIMENSIONS as D, s2t } from '../coil-in-magnetic-field/topology';
import type { RotaryPhysics, Load } from './physics';

const center = s2t(D.xCoilC, D.yCoilC, D.zAxis);
const up = new T.Vector3(0, 1, 0);
const mat = new T.Matrix4(), pos = new T.Vector3(), tangent = new T.Vector3();
const q = new T.Quaternion(), scale = new T.Vector3();

function sample(curve: T.Curve<T.Vector3>) { return curve.getSpacedPoints(18); }

function brushPath(side: number) {
  const x = D.xCoilC + 20.5 * side;
  const px = D.xCoilC + 10 * side;
  return [
    s2t(px, -37, 25.5), s2t(px, -28.5, 25.5), s2t(x, -28.5, 25.5), s2t(x, -28, 54),
  ];
}

// Positive flow begins at A, follows the switch to the source/load and
// returns to B. Only the coil, beyond the brush contacts, changes partners.
function cablePath(schematic: boolean, motor: boolean, load: Load = 'lamp') {
  const path = brushPath(-1).reverse();
  if (schematic) {
    path.push(s2t(-52,-37,27), s2t(-52,-54,27), s2t(48,-54,27),
      s2t(48,-34,27), s2t(108,-34,27), s2t(108,36,27), s2t(84.5,36,27));
  } else {
    path.push(...P.fromPost.flatMap(sample), s2t(55.5,-34,25.7), s2t(62,-34,27),
      s2t(82,-34,27), s2t(82,-25.5,25.7), ...P.returnWire.flatMap(sample), P.negativePost);
  }
  // Never draw a shortcut through either a battery or the lamp.
  const supply: T.Vector3[] = [];
  if (schematic) {
    supply.push(s2t(68.5,36,27), s2t(28,36,27), s2t(28,-37,27), s2t(-32,-37,27));
  } else {
    if (motor) {
      path.push(...sample(P.negativeLead), P.negativeTab);
      supply.push(P.positiveTab, ...sample(P.positiveLead));
    } else if (load === 'meter') {
      path.push(...sample(new T.CubicBezierCurve3(s2t(82.8,8.3,17.6),s2t(82.8,13,18.6),s2t(90.4,13,20.5),s2t(90.4,17.8,20.5))),s2t(90.4,22,20.5));
      supply.push(s2t(62.2,22,20.5),...sample(new T.CubicBezierCurve3(s2t(58,22,20.5),s2t(50,22,20.5),s2t(50,12.5,18.2),s2t(58,12.5,18.2))),
        ...sample(new T.CubicBezierCurve3(s2t(58,12.5,18.2),s2t(65,12.5,18.2),s2t(69.2,12.5,17.6),s2t(69.2,8.3,17.6))));
    } else if (load === 'led') {
      path.push(...sample(new T.CubicBezierCurve3(s2t(82.8,8.3,17.6),s2t(82.8,14.8,18.6),s2t(92.72,11.5,20.5),s2t(92.72,15,20.5))), s2t(92.72,22,20.5));
      supply.push(s2t(59.28,22,20.5),...sample(new T.CubicBezierCurve3(s2t(59.28,15,20.5),s2t(59.28,11.5,20.5),s2t(69.2,14.8,18.6),s2t(69.2,8.3,17.6))));
    } else {
      const lead = (side: number) => {
        const x = 76 + 13.5 * side, px = 76 + 6.8 * side;
        return [s2t(x,36,23.2), ...sample(new T.CubicBezierCurve3(s2t(x,29,23.2),
          s2t(x,18.6,23.2), s2t(px,16.8,17.6), s2t(px,8.3,17.6)))];
      };
      path.push(...lead(1).reverse());
      supply.push(...lead(-1));
    }
    supply.push(P.positivePost, ...P.supply.flatMap(sample));
  }
  return [new Route(path), new Route(supply.concat(brushPath(1)))];
}

// Precompute arc length once. A rigid transform moves the 36 × 40 mm coil,
// leaving the independent external routes stationary even at commutation.
class Route {
  private lengths = [0];
  private length = 0;
  constructor(readonly points: T.Vector3[]) {
    for (let i = 1; i < points.length; i++) {
      this.length += points[i].distanceTo(points[i-1]);
      this.lengths.push(this.length);
    }
  }
  fill(mesh: T.InstancedMesh, index: number, count: number, offset: number, current: number, size: number) {
    const sign = Math.sign(current);
    scale.setScalar(size);
    for (let n = 0; n < count; n++) {
      const d = this.length * ((n / count + offset + 1) % 1);
      let i = 1;
      while (i < this.lengths.length - 1 && this.lengths[i] <= d) i++;
      const a = this.points[i-1], b = this.points[i];
      pos.lerpVectors(a, b, (d - this.lengths[i-1]) / (this.lengths[i] - this.lengths[i-1]));
      tangent.subVectors(b, a).normalize().multiplyScalar(sign);
      q.setFromUnitVectors(up, tangent);
      mesh.setMatrixAt(index + n, mat.compose(pos, q, scale));
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
}

function arrows(count: number, color: number, lift: number) {
  const material = new T.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.98 });
  // Face the camera in both the main pass and magnifier. Keep depth testing
  // and the true local tangent, lifting just enough to clear the wire surface.
  material.onBeforeCompile = shader => {
    shader.uniforms.lift = { value: lift };
    shader.vertexShader = 'uniform float lift;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 mvPosition = modelViewMatrix * instanceMatrix[3];
      vec3 along = mat3(modelViewMatrix) * instanceMatrix[1].xyz;
      vec3 viewDir = normalize(-mvPosition.xyz);
      vec3 wing = cross(along, viewDir);
      wing = length(wing) > 0.001 ? normalize(wing) : normalize(mat3(modelViewMatrix) * instanceMatrix[0].xyz);
      mvPosition.xyz += along * position.y + wing * (position.x * length(along))
                      + viewDir * (lift + position.z * length(along));
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  const mesh = new T.InstancedMesh(createSleekChevronGeometry(0.0052, 0.002, 0.00055), material, count);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  return mesh;
}

export class RotaryOverlays {
  readonly root = new T.Group();
  private coil = arrows(13, 0xffda23, 0.00122);
  private wire = arrows(26, 0xffcf15, 0.0018);
  private brushes = arrows(2, 0xffcf15, 0.00235);
  private feeds = arrows(2, 0xffce19, 0.00112);
  private tips = arrows(2, 0x00a277, 0.001);
  private flux = arrows(12, 0x0079bc, 0);
  private magneticLines: T.LineSegments;
  private forceLines: T.LineSegments;
  private forces = new Float32Array(12);
  private winding = new Route(P.winding.map(([x,y,z]) => s2t(x, y - D.yCoilC, z)));
  private external: Route[][];
  private brushOffset = 0;
  private coilOffset = 0;

  constructor(motor: boolean) {
    this.coil.position.copy(center);
    this.feeds.position.copy(center);
    // Separate arrows on the two 4.4 mm carbon contacts make the change of
    // partners visible even when the main cable arrows are far from the rotor.
    scale.setScalar(0.66);
    q.setFromAxisAngle(new T.Vector3(0,0,1), Math.PI / 2);
    for (const side of [-1,1]) {
      const brush = s2t(D.xCoilC + side * 11.7, motor ? -36.5 : -36.9 + side * 4, D.zAxis);
      this.brushes.setMatrixAt(side < 0 ? 0 : 1, mat.compose(brush,q,scale));
    }
    // The two 2.6 mm radial feed-throughs rotate with the copper tracks. Their
    // current follows the winding sign, not the stationary brush sign.
    scale.setScalar(0.43);
    for (const side of [-1,1]) {
      const y = motor ? -32.7 : -36.9 + side * 4;
      this.feeds.setMatrixAt(side < 0 ? 0 : 1,mat.compose(s2t(5.3 * side,y - D.yCoilC,0),q,scale));
    }
    this.external = [cablePath(false, motor), cablePath(true, motor)];
    if (!motor) this.external.push(cablePath(false,false,'meter'),cablePath(false,false,'led'));
    const lines: T.LineCurve3[] = [];
    this.flux.material.opacity = 0.74;
    this.flux.geometry.scale(0.78, 0.78, 0.78);
    for (const z of [43,54,65]) for (const y of [0,20]) {
      lines.push(new T.LineCurve3(s2t(D.xCoilC+25.5,y,z), s2t(D.xCoilC-25.5,y,z)));
    }
    updateChevronsAcrossCurves(this.flux, lines, 2, 0.16);
    this.magneticLines = new T.LineSegments(
      new T.BufferGeometry().setFromPoints(lines.flatMap(c => [c.v1, c.v2])),
      new T.LineBasicMaterial({color: 0x0387c1, transparent: true, opacity: 0.45, toneMapped: false}),
    );
    this.forceLines = new T.LineSegments(
      new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(this.forces, 3)),
      new T.LineBasicMaterial({color: 0x00875b, toneMapped: false}),
    );
    this.forceLines.frustumCulled = false;
    this.root.add(this.coil, this.wire, this.brushes, this.feeds, this.tips, this.forceLines, this.magneticLines, this.flux);
  }

  sync(dt: number, p: RotaryPhysics, options: VisualSyncOptions) {
    const current = p.current;
    const visible = options.showCurrent && current !== 0;
    this.coil.visible = this.wire.visible = this.brushes.visible = this.feeds.visible = visible;
    this.flux.visible = this.magneticLines.visible = options.showMagnet;
    if (visible) {
      if (p.playing) {
        const elapsed = p.handCranking ? dt : dt * p.simSpeed;
        this.brushOffset = (this.brushOffset + elapsed * p.brushCurrent * 0.56) % 1;
        this.coilOffset = (this.coilOffset + elapsed * current * 0.82) % 1;
      }
      const route = this.external[options.morphValue > 0.5 ? 1 : p.load==='meter'?2:p.load==='led'?3:0];
      this.coil.rotation.z = p.theta;
      // Reverse the tangent in-place, preserving each contact's position.
      const matrices = this.brushes.instanceMatrix.array;
      matrices[4] = matrices[20] = -0.66 * Math.sign(p.brushCurrent);
      matrices[1] = matrices[17] = -matrices[4];
      this.brushes.instanceMatrix.needsUpdate = true;
      this.feeds.rotation.z = p.theta;
      const feeds = this.feeds.instanceMatrix.array;
      feeds[4] = feeds[20] = -0.43 * Math.sign(current);
      feeds[1] = feeds[17] = -feeds[4];
      this.feeds.instanceMatrix.needsUpdate = true;
      this.winding.fill(this.coil, 0, 13, this.coilOffset, current, 0.83);
      route[0].fill(this.wire, 0, 16, this.brushOffset, p.brushCurrent, 1);
      route[1].fill(this.wire, 16, 10, this.brushOffset, p.brushCurrent, 1);
    }

    // Motor: force I × B on each active side. Generator: velocity tangent
    // to each wire's circular trajectory, also when the circuit is open.
    const showVectors = options.showMagnet && (p.motor ? current !== 0 : p.omega !== 0);
    this.tips.visible = this.forceLines.visible = showVectors;
    if (showVectors) {
      const c = p.cos, s = Math.sin(p.theta);
      scale.setScalar(1.46);
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? 1 : -1;
        pos.copy(center);
        pos.x += side * D.rCoil * 0.001 * c;
        pos.y += side * D.rCoil * 0.001 * s;
        if (p.motor) tangent.set(0, side * Math.sign(current), 0);
        else tangent.set(-s, c, 0).multiplyScalar(side * Math.sign(p.omega));
        pos.toArray(this.forces, i * 6);
        pos.addScaledVector(tangent, 0.016).toArray(this.forces, i * 6 + 3);
        q.setFromUnitVectors(up, tangent);
        this.tips.setMatrixAt(i, mat.compose(pos, q, scale));
      }
      this.tips.instanceMatrix.needsUpdate = true;
      this.forceLines.geometry.getAttribute('position').needsUpdate = true;
    }
    return visible && p.playing;
  }

  reset() { this.coilOffset = this.brushOffset = 0; }

  dispose() {
    for (const object of this.root.children) {
      if (object instanceof T.InstancedMesh) object.dispose();
      if (object instanceof T.Mesh || object instanceof T.LineSegments) {
        object.geometry.dispose();
        object.material.dispose();
      }
    }
    this.root.removeFromParent();
  }
}
