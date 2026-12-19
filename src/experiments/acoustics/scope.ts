import * as T from 'three';
import type { AcousticPhysics } from './physics';

/** The LCD uses the original CAD face, with a single mip-free dynamic texture. */
export class SignalScope {
  private readonly texture: T.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private lastKey = '';

  constructor(mesh: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>) {
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute('position');
    const uv = new T.Float32BufferAttribute(pos.count * 2, 2);
    const point = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      uv.setXY(i, (point.x - 0.049) / 0.062, (-point.z + 0.074) / 0.034);
    }
    mesh.geometry.setAttribute('uv', uv);
    const canvas = document.createElement('canvas');
    canvas.width = 372;
    canvas.height = 240;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new T.CanvasTexture(canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = T.LinearFilter;
    mesh.material = new T.MeshStandardMaterial({
      name: 'audio_lcd',
      color: 0x090f18,
      roughness: 0.37,
      metalness: 0.08,
      emissive: 0xffffff,
      emissiveMap: this.texture,
      emissiveIntensity: 1.08,
    });
  }

  update(p: AcousticPhysics) {
    const key = [p.time, p.rateLabel, p.fault, p.amplitude, p.switchClosed].join('/');
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.texture.needsUpdate = true;
    const ctx = this.ctx;
    ctx.fillStyle = '#071724';
    ctx.fillRect(0, 0, 372, 240);
    ctx.font = 'bold 24px system-ui';
    ctx.fillStyle = '#ecc372';
    ctx.fillText(p.microphone ? '膜片位移' : '纸盆位移', 16, 32);
    ctx.fillStyle = '#54e6eb';
    ctx.fillText(p.microphone ? '感应电压' : '音圈电流', 16, 141);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7ab4c6';
    ctx.font = '17px system-ui';
    ctx.fillText(p.microphone ? '红端相对黑端' : '正向从红端流入', 355, 141);
    ctx.fillStyle = '#e2eef7';
    ctx.font = 'bold 24px system-ui';
    ctx.fillText(!p.switchClosed ? '待机' : p.rateLabel, 355, 32);
    ctx.textAlign = 'left';
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = '#235064';
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) {
      ctx.moveTo(16 + i * 34, 44);
      ctx.lineTo(16 + i * 34, 110);
      ctx.moveTo(16 + i * 34, 154);
      ctx.lineTo(16 + i * 34, 220);
    }
    for (let i = 0; i <= 4; i++) {
      ctx.moveTo(16, 44 + i * 16.5);
      ctx.lineTo(356, 44 + i * 16.5);
      ctx.moveTo(16, 154 + i * 16.5);
      ctx.lineTo(356, 154 + i * 16.5);
    }
    ctx.stroke();
    this.trace(p, 77, false, '#ffbe58');
    this.trace(p, 187, true, '#52faff');
  }

  private trace(p: AcousticPhysics, y: number, electric: boolean, color: string) {
    const ctx = this.ctx;
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i <= 170; i++) {
      const ordinate = y - 30 * p.trace(i / 170, electric);
      ctx.lineTo(16 + i * 2, ordinate);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(16 + 340 * p.cursor, y - 30 * p.trace(p.cursor, electric), 5, 0, 2 * Math.PI);
    ctx.fill();
  }
}
