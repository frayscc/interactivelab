import type { StageHost } from '../core/StageHost';
import './monitor.css';

const key = 'il.phase1.samples.v1';
const header = '时间UTC,实验,版本,记录批次,窗口ms,绘制帧数,FPS,平均帧间隔ms,P95帧间隔ms,系统最忙3D引擎%,宽px,高px,目标FPS,质量,视图,末次调用数,末次三角面,WebGL设备,浏览器';
const round = (value: number) => value.toFixed(1);
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';

// Only the offline launcher supplies PDH counters. No utilization estimate
// from FPS, no queries to another host and no extra WebGL submissions.
function gpuSampler() {
  let busy: number | null = null;
  let last = -Infinity;
  let polling = false;
  async function sample() {
    if (document.hidden || polling) return;
    polling = true;
    try {
      const res = await fetch('/__il/gpu', { cache: 'no-store', signal: AbortSignal.timeout(1500) });
      if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json')) return;
      const { busyPct } = await res.json();
      busy = Number.isFinite(busyPct) && busyPct >= 0 && busyPct <= 100 ? busyPct : null;
      last = performance.now();
    } catch {
      busy = null;
    }
    window.setTimeout(() => { polling = false; void sample(); }, 1000);
  }
  if (location.hostname === '127.0.0.1') {
    void sample();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void sample();
    });
  }
  return () => performance.now() - last < 2200 ? busy : null;
}

export function monitorPerformance(host: StageHost, id: string, studio: boolean) {
  const version = studio ? '课堂版' : '原版';
  const other = new URL(location.href);
  if (studio) other.searchParams.delete('lab');
  else other.searchParams.set('lab', 'studio');
  other.searchParams.set('version', studio ? 'original' : 'studio');
  const directory = new URL(location.href);
  directory.searchParams.set('lab', 'studio');
  directory.searchParams.set('version', studio ? 'studio' : 'original');
  directory.searchParams.delete('exp');

  const panel = document.createElement('details');
  panel.id = 'performance';
  panel.open = innerWidth >= 1200 && innerHeight >= 680;
  panel.innerHTML = `
    <summary title="展开或折叠性能面板 (F8)"><b>${version}</b><strong>— FPS</strong></summary>
    <div><span>平均帧间隔</span><b id="mean-time">—</b></div>
    <div><span>P95 帧间隔</span><b id="p95-time">—</b></div>
    <div title="Windows 整机最忙的 3D 引擎，含其他应用"><span>GPU · 系统 3D</span><b id="gpu-load">—</b></div>
    <small>可查看任务管理器 → GPU → 3D</small>
    <div><span>绘制尺寸</span><b id="buffer-size"></b></div>
    <div><button id="start-log">开始记录</button><button id="export-log">导出 CSV</button></div>
    <div><a id="compare-switch">切换${studio ? '原版' : '课堂版'}</a><a id="compare-home">对照目录</a></div>`;
  document.body.append(panel);
  const ui = <T extends HTMLElement = HTMLElement>(sel: string) => panel.querySelector<T>(sel)!;
  ui<HTMLAnchorElement>('#compare-switch').href = other.href;
  ui<HTMLAnchorElement>('#compare-home').href = directory.href;
  document.addEventListener('keydown', e => {
    if (e.key === 'F8') {
      e.preventDefault();
      panel.open = !panel.open;
    }
  });
  const gpu = gpuSampler();
  const gl = host.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const device = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  ui('#gpu-load').parentElement!.title += ' · ' + device;
  const record = ui<HTMLButtonElement>('#start-log');
  const download = ui<HTMLButtonElement>('#export-log');
  let rows: string[] = [];
  function restore() {
    try { rows = sessionStorage.getItem(key)?.split('\n').filter(Boolean) ?? []; } catch { /* restricted browser */ }
    download.disabled = rows.length === 0;
  }
  restore();
  window.addEventListener('pageshow', e => { if (e.persisted) restore(); });
  function save() {
    try { sessionStorage.setItem(key, rows.join('\n')); }
    catch { download.title = '浏览器未保存跨页数据，请在切换前导出'; }
  }
  let batch = '';
  let start = 0;
  let count = 0;
  let lastDraw = 0;
  const intervals: number[] = [];
  function reset() {
    start = count = lastDraw = intervals.length = 0;
  }
  record.onclick = () => {
    batch = batch ? '' : new Date().toISOString();
    panel.classList.toggle('recording', !!batch);
    record.textContent = batch ? '停止记录' : '开始记录';
    if (!batch) save();
    reset();
  };
  document.addEventListener('visibilitychange', reset);
  window.addEventListener('pagehide', () => { if (batch) record.click(); });
  download.onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF', header, '\r\n', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    link.download = 'InteractiveLab-' + Date.now() + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };

  // Sample only submitted frames. Skip the gap across an intentional idle
  // period, but retain long intervals while a render was actually needed.
  return (now: number, drawn: boolean) => {
    if (!start) {
      start = now;
      lastDraw = drawn ? now : 0;
      return;
    }
    if (drawn) {
      if (lastDraw) intervals.push(now - lastDraw);
      lastDraw = now;
      count++;
    } else if (host.isIdle) lastDraw = 0;
    const elapsed = now - start;
    if (elapsed < 1000) return;
    const d = host.getDiagnostics();
    const { width, height } = host.renderer.domElement;
    const fps = round(count * 1000 / elapsed);
    const busy = gpu();
    const n = intervals.length;
    const avg = n ? round(intervals.reduce((a, b) => a + b) / n) : '';
    const p95 = n ? round(intervals.sort((a,b) => a-b)[Math.ceil(n * .95) - 1]) : '';
    ui('strong').textContent = count ? fps + ' FPS' : '静止 · 0 FPS';
    ui('#mean-time').textContent = avg ? avg + ' ms' : '—';
    ui('#p95-time').textContent = p95 ? p95 + ' ms' : '—';
    ui('#gpu-load').textContent = busy === null ? '—' : round(busy) + '%';
    ui('small').hidden = busy !== null;
    ui('#buffer-size').textContent = width + ' × ' + height;
    if (batch) {
      const quality = document.querySelector<HTMLSelectElement>('.quality select')?.value ??
        (id === 'electric-bell' && d.targetFps === 60 ? 'smooth' : 'original');
      rows.push([new Date().toISOString(), id, version, batch, round(elapsed), count, fps, avg, p95,
        busy === null ? '' : round(busy), width, height, d.targetFps, quality, round(host.getMorph()),
        count ? d.drawCalls : '', count ? d.triangles : '', quote(device), quote(navigator.userAgent)].join(','));
      download.disabled = false;
      download.title = '本标签页累计 ' + rows.length + ' 条，导出全部记录';
    }
    start = now;
    count = intervals.length = 0;
  };
}
