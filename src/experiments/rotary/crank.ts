import * as T from 'three';
import type { RotaryPhysics } from './physics';
import { COIL_DIMENSIONS as D, s2t } from '../coil-in-magnetic-field/topology';

// The CAD grip spans 57.3–75.45 mm along the shaft at a radius of 21 mm.
// Only the invisible picking envelope is enlarged for classroom touchscreens.
const centre = s2t(D.xCoilC, 66.375, D.zAxis);
const radius = 0.021;

export class CrankHandle {
  readonly componentId = 'crank';
  readonly hitbox = new T.Mesh(new T.BoxGeometry(0.016,0.016,0.022), new T.MeshBasicMaterial({visible:false}));
  private plane = new T.Plane();
  private u = new T.Vector3();
  private v = new T.Vector3();
  private hit = new T.Vector3();
  private lastAngle = NaN;
  private lastTime = 0;

  constructor(private p: RotaryPhysics) { this.sync(); }

  sync() {
    this.hitbox.position.copy(centre);
    this.hitbox.position.x += radius * this.p.cos;
    this.hitbox.position.y += radius * Math.sin(this.p.theta);
  }

  private angle(ray: T.Ray) {
    if (!ray.intersectPlane(this.plane,this.hit)) return NaN;
    this.hit.sub(centre);
    if (this.hit.lengthSq() < 0.005 ** 2) return NaN; // undefined direction near the shaft
    return Math.atan2(this.hit.dot(this.v), this.hit.dot(this.u));
  }

  onStart(ray: T.Ray, timeMs: number) {
    this.p.beginCrank();
    const normal = this.plane.normal.subVectors(ray.origin,centre).normalize();
    if (Math.abs(normal.z) > 0.16) {
      normal.set(0,0,1);
      this.u.set(1,0,0);
      this.v.set(0,1,0);
    } else {
      // A circle viewed edge-on collapses to a line. In this case interpret
      // circular gestures in the screen plane, respecting the viewing side.
      this.u.set(0,1,0);
      if (Math.abs(normal.y) > 0.99) this.u.set(1,0,0);
      this.u.cross(normal).normalize();
      this.v.crossVectors(normal,this.u).multiplyScalar(normal.z < 0 ? -1 : 1);
    }
    this.plane.setFromNormalAndCoplanarPoint(normal,centre);
    this.lastAngle = this.angle(ray);
    this.lastTime = timeMs;
  }

  onMove(ray: T.Ray, timeMs: number) {
    if (!this.p.handCranking) return;
    const angle = this.angle(ray);
    const delta = angle - this.lastAngle;
    // Taking the short arc at ±π keeps the shaft continuous through any
    // number of revolutions, including an immediate change of direction.
    if (Number.isFinite(delta)) {
      this.p.turnCrank(Math.atan2(Math.sin(delta), Math.cos(delta)), (timeMs - this.lastTime) / 1000);
    }
    this.lastAngle = angle;
    this.lastTime = timeMs;
  }

  onEnd() { this.p.endCrank(); }

  dispose() {
    this.hitbox.removeFromParent();
    this.hitbox.geometry.dispose();
    this.hitbox.material.dispose();
  }
}
