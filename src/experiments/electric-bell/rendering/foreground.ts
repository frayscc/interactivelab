import * as T from 'three';
import { BELL_DIMENSIONS as D, s2t } from '../topology';

// Conservative swept volumes in CAD millimetres. Include the entire current
// path, open knife, spark, moving shadows and even the largest sound ring.
const radius = D.rBellOuter * 1.03 * 1.7 + 2;
const volumes = [
  new T.Box3(s2t(-125, 63, 11), s2t(49, -67, 44)),
  new T.Box3(s2t(-111, 40, 11), s2t(-76, -16, 68)),
  new T.Box3(s2t(34, 39, 11), s2t(124, -51, 52)),
  new T.Box3(s2t(D.xBell - radius, D.yBell + radius, D.zMid),
             s2t(D.xBell + radius, D.yBell - radius, D.zMid + 2)),
];

// Retain a native-pixel background in the compositor. Shrink the actual
// multisample buffer around the moving parts. CSS padding keeps the original
// hit area, OrbitControls coordinates and label projection intact.
export function foreground(renderer: T.WebGLRenderer) {
  const canvas = renderer.domElement;
  const plate = document.createElement('canvas');
  plate.setAttribute('aria-hidden', 'true');
  plate.style.cssText = 'position:absolute;inset:0;z-index:-1;width:100%;height:100%;pointer-events:none';
  const gl = renderer.getContext();
  const attributes = gl.getContextAttributes();
  const supported = attributes?.alpha && attributes.premultipliedAlpha;
  const margins = new T.Vector4(), live = new T.Vector4();
  let stable = 0, scale = 0, liveWidth = 0, liveHeight = 0;
  let active = false;

  function restore() {
    stable = 0;
    if (!active) return;
    active = false;
    plate.remove();
    scale = 0;
    delete canvas.dataset.bellScale;
    canvas.style.removeProperty('padding');
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  function capture(view: T.Matrix4, w: number, h: number) {
    const box = new T.Box3();
    for (const volume of volumes) box.union(volume.clone().applyMatrix4(view));
    const left = Math.max(0, Math.floor((box.min.x + 1) * w / 2) - 4);
    const bottom = Math.max(0, Math.floor((box.min.y + 1) * h / 2) - 4);
    const right = Math.max(0, Math.floor((1 - box.max.x) * w / 2) - 4);
    const top = Math.max(0, Math.floor((1 - box.max.y) * h / 2) - 4);
    const width = w - left - right, height = h - top - bottom;
    if (width < 1 || height < 1 || width * height > w * h * 0.75) return;
    const ctx = plate.getContext('2d', { alpha: false });
    if (!ctx) return;
    plate.width = w;
    plate.height = h;
    ctx.drawImage(canvas, 0, 0, w, h);
    canvas.after(plate);
    margins.set(left, bottom, right, top);
    active = true;
  }

  function resize(next: number) {
    const w = Math.round(plate.width * next), h = Math.round(plate.height * next);
    const x = w / plate.width, y = h / plate.height;
    const l = Math.floor(margins.x * x), r = Math.floor(margins.z * x);
    const b = Math.floor(margins.y * y), t = Math.floor(margins.w * y);
    const dx = window.innerWidth / w, dy = window.innerHeight / h;
    canvas.style.padding = [t * dy, r * dx, b * dy, l * dx].map(v => v + 'px').join(' ');
    const dpr = renderer.getPixelRatio();
    // Three floors sizes after applying DPR. Avoid losing a pixel at 125/150%.
    renderer.setSize((w - l - r + 0.001) / dpr, (h - b - t + 0.001) / dpr, false);
    liveWidth = canvas.width;
    liveHeight = canvas.height;
    live.set(-l, -b, w, h);
    scale = next;
    canvas.dataset.bellScale = String(Math.round(scale * 100));
  }

  return {
    restore,
    draw(view: T.Matrix4, viewport: T.Vector4, blit: () => void, reduced: boolean) {
      if (!active) {
        blit();
        // Avoid reallocating the canvas on short stops during camera motion.
        if (supported && ++stable === 8) capture(view, viewport.z, viewport.w);
        if (!active) return;
      }
      // The full-resolution plate and label projection never change.
      const next = reduced ? 0.8 : 1;
      if (scale !== next || canvas.width !== liveWidth || canvas.height !== liveHeight) resize(next);
      const ratio = renderer.getPixelRatio();
      viewport.copy(live);
      renderer.setViewport(live.x / ratio, live.y / ratio, live.z / ratio, live.w / ratio);
      const alpha = renderer.getClearAlpha();
      renderer.setClearAlpha(0);
      renderer.clear();
      renderer.setClearAlpha(alpha);
    },
  };
}
