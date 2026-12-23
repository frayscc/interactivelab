import type { StageHost } from '../core/StageHost';

const storageKey = 'interactivelab.electric-bell.quality';

export class BellQuality {
  private readonly panel = document.getElementById('bell-quality')!;
  private readonly meter = document.getElementById('bell-performance')!;
  private readonly smooth = document.getElementById('bell-smooth')!;
  private readonly high = document.getElementById('bell-high')!;
  private preferSmooth = true;
  private start = 0;
  private frames = 0;

  constructor(private readonly host: StageHost) {
    try {
      this.preferSmooth = localStorage.getItem(storageKey) !== 'high';
    } catch { /* Storage may be disabled on managed desktops. */ }
    this.smooth.onclick = () => this.select(true);
    this.high.onclick = () => this.select(false);
  }

  private select(smooth: boolean): void {
    this.preferSmooth = smooth;
    this.bind(true);
    try {
      localStorage.setItem(storageKey, smooth ? 'smooth' : 'high');
    } catch { /* Keep the choice in memory for this session. */ }
  }

  bind(isBell: boolean): void {
    this.panel.classList.toggle('hidden', !isBell);
    this.host.setSmoothMotion(isBell && this.preferSmooth);
    if (!isBell) return;
    for (const button of [this.smooth, this.high]) {
      const selected = (button === this.smooth) === this.preferSmooth;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    this.resetMeter();
  }

  resetMeter(): void {
    this.start = 0;
    this.meter.textContent = '测量中…';
  }

  // Count WebGL submissions, including skipped animation ticks in elapsed time.
  update(now: number): void {
    if (this.start && now - this.start < 1000) return;
    const d = this.host.getDiagnostics();
    const canvas = this.host.renderer.domElement;
    const size = canvas.width + ' × ' + canvas.height;
    if (d.isIdle) {
      if (this.start || !this.meter.textContent?.startsWith('静止')) {
        this.meter.textContent = '静止 · ' + size;
      }
      this.start = 0;
      return;
    }
    if (this.start && now - this.start < 2000) {
      const fps = (d.frames - this.frames) * 1000 / (now - this.start);
      this.meter.textContent = fps.toFixed(1) + ' FPS · ' + size;
    } else {
      this.meter.textContent = '测量中…';
    }
    this.start = now;
    this.frames = d.frames;
  }
}
