import * as T from 'three';
import type { MatterPhysics } from './physics';

function particleInk(blue: boolean, lead = false) {
  const dot = document.createElement('canvas');
  dot.width = dot.height = 28;
  const ctx = dot.getContext('2d')!;
  const color = ctx.createRadialGradient(10, 9, 1, 14, 14, 13);
  color.addColorStop(0, lead ? '#ffffff' : blue ? '#b2ebff' : '#fff6b7');
  color.addColorStop(0.46, lead ? '#92a1b4' : blue ? '#32a8ec' : '#eeac40');
  color.addColorStop(1, lead ? '#354c64' : blue ? '#0064b2' : '#ac6526');
  ctx.beginPath();
  ctx.arc(14, 14, 12, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
  return dot;
}

/**
 * A magnified schematic of the contact line. It lives in the 3D view alongside
 * the apparatus, tracking the same contact state as the full-size model.
 * The diagram deliberately exaggerates interatomic distances.
 */
export class ContactDetail {
  private readonly canvas = document.createElement('canvas');
  private readonly paint: CanvasRenderingContext2D;
  private readonly texture: T.CanvasTexture;
  private readonly lens: T.Sprite;
  private readonly pointer = new T.Line(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0x0e73bc, transparent: true, depthWrite: false, depthTest: false }),
  );
  private readonly anchor = new T.BufferAttribute(new Float32Array(6), 3);
  private readonly liquidInk = particleInk(true);
  private readonly solidInk = particleInk(false);
  private frame = -1;
  private fault = '';
  private readonly leadInk = particleInk(false, true);
  constructor(scene: T.Scene, kind: 'lead-cohesion' | 'water-adhesion') {
    this.canvas.width = this.canvas.height = 512;
    this.paint = this.canvas.getContext('2d')!;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = T.LinearFilter;
    this.lens = new T.Sprite(
      new T.SpriteMaterial({
        map: this.texture,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.lens.scale.set(0.124, 0.124, 1);
    if (kind === 'lead-cohesion') this.lens.position.set(0.115, 0.115, 0.004);
    else this.lens.position.set(-0.117, 0.119, 0.009);
    this.lens.name = kind + '_cross_section';
    this.pointer.geometry.setAttribute('position', this.anchor);
    this.pointer.frustumCulled = false;
    const { x, y, z } = this.lens.position;
    this.anchor.setXYZ(0, x, y, z);
    this.lens.visible = this.pointer.visible = false;
    this.lens.renderOrder = 9;
    this.pointer.renderOrder = 8;
    scene.add(this.pointer, this.lens);
  }
  private particle(x: number, y: number, blue: boolean) {
    this.paint.drawImage(blue ? this.liquidInk : this.solidInk, x - 14, y - 14);
  }
  private draw(p: MatterPhysics) {
    const ctx = this.paint;
    const t = p.elapsed,
      waterY = 300;
    const gap = 18 + p.plateTravel;
    const bottom = waterY - Math.min(170, Math.min(2.5, gap) * 29 + Math.max(0, gap - 2.5) * 6.2);
    ctx.clearRect(0, 0, 512, 512);
    ctx.save();
    ctx.beginPath();
    ctx.arc(256, 256, 244, 0, 2 * Math.PI);
    ctx.fillStyle = '#f8fbff';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3889c9';
    ctx.stroke();
    ctx.clip();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#264160';
    ctx.font = '600 32px system-ui,sans-serif';
    if (p.kind === 'lead-cohesion') {
      this.drawLead(p);
      ctx.restore();
      this.texture.needsUpdate = true;
      return;
    }
    ctx.fillText('玻璃板底面', 256, 65);
    ctx.fillStyle = '#fff1d2';
    ctx.fillRect(82, bottom - 55, 348, 55);
    for (let i = 0; i < 12; i++) {
      this.particle(102 + i * 28, bottom - 40, false);
      this.particle(102 + i * 28, bottom - 14, false);
    }
    ctx.fillStyle = '#935219';
    ctx.fillRect(82, bottom - 1, 348, 3);
    if (p.wet) {
      ctx.beginPath();
      ctx.moveTo(0, waterY);
      ctx.lineTo(61, waterY);
      if (p.contact) {
        ctx.quadraticCurveTo(115, waterY, 115, bottom);
        ctx.lineTo(397, bottom);
        ctx.quadraticCurveTo(397, waterY, 451, waterY);
      }
      ctx.lineTo(512, waterY);
      ctx.lineTo(512, 512);
      ctx.lineTo(0, 512);
      ctx.fillStyle = '#d9efff';
      ctx.fill();
      for (let i = 0; i < 14; i++) {
        const x = 74 + 28 * i;
        const localBottom = p.contact && i >= 2 && i <= 11 ? bottom : waterY;
        const spread = (waterY + 70 - localBottom - 14) / 2;
        if (p.contact && i >= 2 && i <= 11) {
          ctx.beginPath();
          ctx.moveTo(x, localBottom + 12);
          ctx.lineTo(x, waterY + 70);
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = '#4a93c3';
          ctx.stroke();
        }
        for (let j = 0; j < 3; j++) {
          const phase = 16 * t + i * 2.3 + j;
          this.particle(
            x + 2.2 * Math.cos(phase),
            localBottom + 14 + spread * j + 1.8 * Math.sin(phase * 0.78),
            true,
          );
        }
        if (t >= 7.25 && i % 3 === 1 && i < 12) this.particle(x, bottom + 13, true);
      }
      if (p.film > 0.08) {
        ctx.strokeStyle = '#0068b4';
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.lineWidth = 8;
        for (const x of [59, 453]) {
          const start = bottom - 15,
            stop = start + 42 + p.film * 10;
          ctx.beginPath();
          ctx.moveTo(x, start);
          ctx.lineTo(x, stop);
          ctx.moveTo(x - 13, stop - 14);
          ctx.lineTo(x, stop);
          ctx.lineTo(x + 13, stop - 14);
          ctx.stroke();
        }
      }
    }
    ctx.fillStyle = '#104c80';
    ctx.fillText(
      !p.wet
        ? '空盘对照'
        : p.film > 0.08
          ? '水膜向下拉'
          : p.contact
            ? '水润湿玻璃'
            : t >= 7.25
              ? '水膜已断开'
              : '尚未接触',
      256,
      436,
    );
    ctx.restore();
    this.texture.needsUpdate = true;
  }
  private drawLead(p: MatterPhysics) {
    const ctx = this.paint;
    const dirty = p.fault === 'dirty';
    const upper = 196;
    const lower = 328 - ((dirty ? 82 : 106) * p.slugLift) / 9;
    ctx.fillText('铅柱接触面', 256, 65);
    ctx.fillStyle = '#fee5da';
    ctx.fillRect(86, 119, 340, 89);
    ctx.fillStyle = '#d8eaff';
    ctx.fillRect(86, lower - 12, 340, 89);
    for (let i = 0; i < 12; i++) {
      const x = 102 + i * 28;
      const jitter = 1.1 * Math.cos(18 * p.elapsed + i);
      const irregular = (1 - p.polish) * ((i * 7 + 3) % 9) * 1.74;
      for (let j = 0; j < 3; j++) {
        const offset = irregular + j * 26 + jitter;
        ctx.drawImage(this.leadInk, x - 14, upper - offset - 14);
        ctx.drawImage(this.leadInk, x - 14, lower + offset - 14);
      }
      if (p.polish < 1) {
        const r = (1 - p.polish) * (5 + (i % 4));
        ctx.fillStyle = '#825737';
        for (const y of [upper + 17 - irregular, lower - 17 + irregular]) {
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (p.lap > 0) {
      const start = 9 * p.lap - 360;
      ctx.fillStyle = '#647383';
      ctx.fillRect(start, 230, 360, 65);
      ctx.fillStyle = '#333e48';
      ctx.fillRect(start, 212, 360, 18);
      ctx.fillRect(start, 295, 360, 18);
      ctx.fillStyle = '#fff';
      ctx.fillText('打磨', start + 180, 273);
    }
    if (p.bonded) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#087947';
      ctx.lineWidth = 7;
      for (const x of [55, 457]) {
        for (const side of [-1, 1]) {
          const tip = 209 + side * 9;
          ctx.beginPath();
          ctx.moveTo(x, 209 + side * 54);
          ctx.lineTo(x, tip);
          ctx.moveTo(x - 11, tip + side * 12);
          ctx.lineTo(x, tip);
          ctx.lineTo(x + 11, tip + side * 12);
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#086741';
      ctx.fillText('铅原子相互吸引', 256, 371);
      ctx.fillStyle = '#264160';
      ctx.fillText(p.loaded ? '挂重后仍结合' : '压紧后结合', 256, 422);
    } else {
      ctx.fillStyle = '#264160';
      ctx.fillText(dirty ? '杂质阻隔接触' : p.polish === 1 ? '表面变平整' : '去除表面杂质', 256, 449);
    }
  }
  sync(camera: T.Camera, p: MatterPhysics, micro: boolean) {
    // In close-ups the real contact and the in-place particle slice already
    // fill the viewport. Hide the inset outside the frontal overview.
    const eye = camera.position;
    const visible = micro && eye.z > 0.26 && Math.abs(eye.x) < 0.23;
    this.lens.visible = this.pointer.visible = visible;
    const time = p.playing ? Math.floor(p.elapsed * 30) / 30 : p.elapsed;
    if (!visible || (time === this.frame && p.fault === this.fault)) return;
    this.frame = time;
    this.fault = p.fault;
    if (p.kind === 'lead-cohesion') this.anchor.setXYZ(1, 0.011, 0.127, 0.001);
    else this.anchor.setXYZ(1, -0.045, (60 + p.plateTravel) * 0.001, 0.009);
    this.anchor.needsUpdate = true;
    this.draw(p);
  }
  dispose() {
    this.lens.removeFromParent();
    this.lens.material.dispose();
    this.texture.dispose();
    this.pointer.removeFromParent();
    this.pointer.material.dispose();
    this.pointer.geometry.dispose();
  }
}
