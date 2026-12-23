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
  private ticks = 0;
  private lastDraw = 0;
  private readonly intervals: number[] = [];
  private readonly timing = document.getElementById('bell-timing')!;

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
    this.start = this.lastDraw = this.ticks = this.intervals.length = 0;
    this.timing.textContent = '';
    this.meter.textContent = '测量中…';
  }

  // Count WebGL submissions, including skipped animation ticks in elapsed time.
  update(now: number, rendered: boolean): void {
    if (this.start) {
      this.ticks++;
      if (rendered) {
        if (this.lastDraw) this.intervals.push(now - this.lastDraw);
        this.lastDraw = now;
      }
    }
    if (this.start && now - this.start < 1000) return;
    const d = this.host.getDiagnostics();
    // Output resolution stays constant even when the WebGL layer covers
    // a subset of the display. Count browser callbacks separately from draws.
    const w = Math.floor(window.innerWidth * d.dpr), h = Math.floor(window.innerHeight * d.dpr);
    const size = w + ' × ' + h;
    if (d.isIdle) {
      if (this.start || !this.meter.textContent?.startsWith('静止')) {
        this.meter.textContent = '静止 · ' + size;
      }
      if (this.start) this.timing.textContent = '';
      this.start = this.lastDraw = 0;
      return;
    }
    if (this.start && now - this.start < 2000) {
      const fps = (d.frames - this.frames) * 1000 / (now - this.start);
      const hz = this.ticks * 1000 / (now - this.start);
      const times = this.intervals.sort((a, b) => a - b);
      const p95 = times[Math.ceil(times.length * 0.95) - 1];
      const layer = this.host.renderer.domElement.dataset.bellScale;
      this.timing.textContent = (layer ? '前景 ' + layer + '% · ' : '') + '回调 ' + hz.toFixed(0) + ' 次/秒' +
        (p95 ? ' · P95 ' + p95.toFixed(1) + ' ms' : '');
      this.meter.textContent = fps.toFixed(1) + ' FPS · ' + size;
    } else {
      this.timing.textContent = '';
      this.lastDraw = rendered ? now : 0;
      this.meter.textContent = '测量中…';
    }
    this.ticks = this.intervals.length = 0;
    this.start = now;
    this.frames = d.frames;
  }
}
