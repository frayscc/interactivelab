import type { StageHost } from '../core/StageHost';
import { autoRows, autoTest, consumeAutoTest, readResolution, resolutionLabel, variants } from './autoTest';
import { showSummary } from './summary';
import './monitor.css';

const header = '时间UTC,实验,版本,记录批次,窗口ms,绘制帧数,FPS,平均帧间隔ms,P95帧间隔ms,系统最忙3D引擎%,宽px,高px,目标FPS,质量,视图,末帧调用数,末帧三角面,场景,批次累计秒,设备代号,分辨率档位,缓存命中帧,缓存构建帧,缓存跳过帧,缓存命中率%,运动跳过帧,非活动跳过帧,超限跳过帧,不支持跳过帧,关闭跳过帧,WebGL设备,浏览器';
const round = (value: number) => value.toFixed(1);
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';

function machineLabel() {
  const fallback = 'PC-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
  try {
    // A short, CSV-safe alias. No system identifiers leave the machine.
    const label = sessionStorage.getItem('il.perf.machine')?.trim();
    if (label && /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,15}$/u.test(label)) return label;
    const session = sessionStorage.getItem('il.perf.session');
    if (session && /^PC-[a-f0-9]{8}$/.test(session)) return session;
    sessionStorage.setItem('il.perf.session', fallback);
  } catch { /* storage disabled */ }
  return fallback;
}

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
  const directory = new URL(location.href);
  const index = consumeAutoTest(directory);
  const key = index === null ? 'il.perf.cd.samples' : autoRows;
  const isD = studio && directory.searchParams.get('perf') === variants[1].perf;
  const version = studio ? variants[Number(isD)].label : '原版';
  const alternate = isD ? variants[0] : variants[1];
  const resolution = readResolution(directory.searchParams);
  const machine = machineLabel();
  directory.searchParams.set('lab', 'studio');
  directory.searchParams.delete('version');
  directory.searchParams.set('res', resolution);
  directory.searchParams.delete('exp');
  const other = new URL(directory);
  other.searchParams.set('exp', id);
  other.searchParams.set('perf', alternate.perf);

  const panel = document.createElement('details');
  panel.id = 'performance';
  panel.open = innerWidth >= 1200 && innerHeight >= 680;
  panel.innerHTML = `
    <summary title="展开或折叠性能面板 (F8)"><b>${version}</b><strong>— FPS</strong></summary>
    <div><span>平均帧间隔</span><b id="mean-time">—</b></div>
    <div><span>P95 帧间隔</span><b id="p95-time">—</b></div>
    <div title="Windows 整机最忙的 3D 引擎，含其他应用"><span>GPU · 系统 3D</span><b id="gpu-load">—</b></div>
    <small>可查看任务管理器 → GPU → 3D</small>
    <div><span>${resolutionLabel(resolution)} · 绘制</span><b id="buffer-size"></b></div>
    <div><span>静态缓存</span><b id="cache-status">—</b></div>
    <div class="scenario">
      <select id="scenario" aria-label="测试场景" title="仅标注本次记录，请手动执行对应操作">
        <option>综合</option><option>静止</option><option>旋转</option><option>运行</option>
      </select>
      <span id="machine-label"></span><b id="duration">0 s</b>
    </div>
    <div><button id="start-log">开始记录</button><button id="export-log">导出 CSV</button></div>
    <div><a id="compare-switch">切换至 ${alternate.label[0]}</a><a id="compare-home">对照目录</a></div>`;
  document.body.append(panel);
  const ui = <T extends HTMLElement = HTMLElement>(sel: string) => panel.querySelector<T>(sel)!;
  ui<HTMLAnchorElement>('#compare-switch').href = other.href;
  ui<HTMLAnchorElement>('#compare-home').href = directory.href;
  ui('#machine-label').textContent = machine;
  ui('#machine-label').title = '设备代号 · ' + machine;
  const scenario = ui<HTMLSelectElement>('#scenario');
  document.addEventListener('keydown', e => {
    if (e.key === 'F8' && index === null) {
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
    try { sessionStorage.setItem(key, rows.join('\n')); return true; }
    catch { download.title = '浏览器未保存跨页数据，请在切换前导出'; return false; }
  }
  let batch = '';
  let duration = 0;
  let start = 0;
  let count = 0;
  let lastDraw = 0;
  const intervals: number[] = [];
  const cache = {hit:0, build:0, motion:0, inactive:0, limit:0, unsupported:0, off:0};
  function clearWindow() {
    count = intervals.length = 0;
    cache.hit = cache.build = cache.motion = cache.inactive = cache.limit = cache.unsupported = cache.off = 0;
  }
  function reset() {
    start = lastDraw = 0;
    clearWindow();
  }
  record.onclick = () => {
    batch = batch ? '' : new Date().toISOString();
    panel.classList.toggle('recording', !!batch);
    record.textContent = batch ? '停止记录' : '开始记录';
    scenario.disabled = !!batch;
    if (!batch) { if (index === null) save(); }
    else {
      duration = 0;
      ui('#duration').textContent = '0 s';
    }
    reset();
  };
  document.addEventListener('visibilitychange', reset);
  window.addEventListener('pagehide', () => { if (batch) record.click(); });
  download.onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\uFEFF', header, '\r\n', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    link.download = 'InteractiveLab-CD-' + (index === null ? '' : 'auto-') + machine + '-' + Date.now() + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };

  const advance = index === null ? null : autoTest(host, index, panel, {
    begin: label => { scenario.value = label; record.click(); },
    end: () => { if (batch) record.click(); },
    duration: () => duration,
    commit: save,
    discard: restore,
    summary: () => showSummary(rows, machine, download),
  });

  // Sample only submitted frames. Skip the gap across an intentional idle
  // period, but retain long intervals while a render was actually needed.
  return (now: number, drawn: boolean) => {
    advance?.(now);
    if (!start) {
      start = now;
      lastDraw = drawn ? now : 0;
      return;
    }
    if (drawn) {
      if (lastDraw) intervals.push(now - lastDraw);
      lastDraw = now;
      count++;
      cache[host.cacheStatus]++;
    } else if (host.isIdle) lastDraw = 0;
    const elapsed = now - start;
    if (elapsed < 1000) return;
    const d = host.getDiagnostics();
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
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
    const mismatched = width !== host.renderer.domElement.width || height !== host.renderer.domElement.height;
    ui('#buffer-size').textContent = width + ' × ' + height + (mismatched ? ' · 受限' : '');
    const rate = count ? round(100 * cache.hit / count) : '';
    const skipped = count - cache.hit - cache.build;
    ui('#cache-status').textContent = !count ? '停绘' :
      cache.limit ? '尺寸超限' : cache.unsupported ? '不支持' :
      cache.hit ? '命中 ' + rate + '%' : cache.build ? '构建' :
      cache.motion ? '运动中' : cache.inactive ? '未启用' : '关闭';
    ui('#cache-status').title = `本秒命中 ${cache.hit} 帧，构建 ${cache.build} 帧，跳过 ${skipped} 帧`;
    if (batch) {
      duration += elapsed / 1000;
      ui('#duration').textContent = Math.round(duration) + ' s';
      const quality = studio ? 'classroom' : (id === 'electric-bell' && d.targetFps === 60 ? 'smooth' : 'original');
      rows.push([new Date().toISOString(), id, version, batch, round(elapsed), count, fps, avg, p95,
        busy === null ? '' : round(busy), width, height, d.targetFps, quality, round(host.getMorph()),
        count ? d.drawCalls : '', count ? d.triangles : '', scenario.value, round(duration), machine,
        resolution, cache.hit, cache.build, skipped, rate, cache.motion, cache.inactive, cache.limit,
        cache.unsupported, cache.off, quote(device), quote(navigator.userAgent)].join(','));
      download.disabled = false;
      download.title = '本标签页累计 ' + rows.length + ' 条，导出全部记录';
    }
    start = now;
    clearWindow();
  };
}
