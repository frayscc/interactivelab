import type { StageHost } from '../core/StageHost';
import { pilots } from './catalog';

const ticket = 'il.perf.cd.pending';
export const autoRows = 'il.perf.cd.auto';
export const resolutions = ['1080p', '1440p', 'native'] as const;
export const variants = [
  {perf:'adaptive', label:'C 高分缓存版'},
  {perf:'efficient', label:'D 节能课堂版'},
] as const;
export function readResolution(params: URLSearchParams) {
  return resolutions.find(res => res === params.get('res')) ?? 'native';
}
export function resolutionLabel(res: typeof resolutions[number]) {
  return res === 'native' ? '原生' : res;
}
const rounds = resolutions.flatMap(res => pilots.flatMap(({id}) =>
  variants.map(({perf}) => ({id, perf, res}))));
export const total = rounds.length;

function navigate(index: number, first = false) {
  const url = new URL(location.href);
  const {id, perf, res} = rounds[index];
  url.searchParams.set('exp', id);
  url.searchParams.set('perf', perf);
  url.searchParams.set('res', res);
  url.searchParams.set('auto', crypto.getRandomValues(new Uint32Array(2)).join('-'));
  sessionStorage.setItem(ticket, url.href);
  if (first) location.assign(url);
  else location.replace(url);
}

export function startAutoTest() {
  try {
    sessionStorage.removeItem(autoRows);
    navigate(0, true);
  } catch {
    alert('无法保存跨页记录。请允许本机页面使用会话存储后再试。');
  }
}

// Consume a one-use ticket. Pasting a URL, refreshing, or using Back must
// never start camera motion or switch on an experiment.
export function consumeAutoTest(url: URL): number | null {
  if (!url.searchParams.has('auto')) return null;
  let authorized = false;
  try {
    authorized = sessionStorage.getItem(ticket) === url.href;
    sessionStorage.removeItem(ticket);
  } catch { /* no session storage */ }
  url.searchParams.delete('auto');
  history.replaceState(null, '', url);
  if (!authorized || url.searchParams.get('lab') !== 'studio' || url.searchParams.get('bench') !== '1') return null;
  const index = rounds.findIndex(({ id, perf, res }) => id === url.searchParams.get('exp') &&
    perf === url.searchParams.get('perf') && res === url.searchParams.get('res'));
  return index < 0 ? null : index;
}

interface Recorder {
  begin: (label: string) => void;
  end: () => void;
  duration: () => number;
  commit: () => boolean;
  discard: () => void;
  summary: () => void;
}

export function autoTest(host: StageHost, index: number, panel: HTMLDetailsElement, log: Recorder) {
  const { id, res } = rounds[index];
  const slider = host.dragHandle && 'onChange' in host.dragHandle ? host.dragHandle : null;
  const power = document.querySelector<HTMLButtonElement>('#btn-switch')!;
  const setPower = (on: boolean) => {
    if (power.classList.contains('off') === on) power.click();
  };
  const origin = host.camera.position.clone();
  const target = host.controls.target.clone();
  const offset = origin.clone().sub(target);
  const camera = host.camera.position;
  const exit = document.querySelector<HTMLAnchorElement>('#compare-home')!;
  const download = panel.querySelector<HTMLButtonElement>('#export-log')!;
  const status = document.createElement('p');
  const stop = document.createElement('button');
  status.id = 'auto-status';
  stop.id = 'auto-stop';
  stop.textContent = '停止对照';
  stop.title = '停止对照并保留已完成轮次 (Esc)';
  download.parentElement!.before(status);
  download.before(stop);
  panel.open = true;
  panel.classList.add('auto');
  const progress = (text: string) => { status.textContent = `${index+1}/${total} · ${resolutionLabel(res)} · ${text}`; };
  progress('预热');
  const guard = document.createElement('div');
  guard.id = 'auto-guard';
  document.body.append(guard);

  let phase: 'warm'|'idle'|'turning'|'settle'|'running' = 'warm';
  let start = -1;
  let stable = -1;
  let recording = false;
  let finished = false;
  let paused = false;
  function end() {
    if (recording) log.end();
    recording = false;
  }
  function begin(label: string, seconds: number) {
    progress(`${label} ${seconds} 秒`);
    log.begin(label);
    recording = true;
  }
  function restore() {
    camera.copy(origin);
    host.controls.target.copy(target);
    host.requestRender(4);
    setPower(false);
  }
  function finish(text: string, discard = true) {
    if (finished) return;
    finished = true;
    end();
    if (discard) log.discard();
    restore();
    guard.remove();
    unlock();
    window.removeEventListener('keydown', keyboard, true);
    status.textContent = text;
    stop.remove();
    panel.open = true;
    panel.classList.add('complete');
    exit.textContent = '返回对照目录';
  }
  function keyboard(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'F5') return;
    if (e.key === 'Escape') stop.click();
    if (e.key !== 'Tab' && !(e.target === stop && ['Enter',' '].includes(e.key))) e.preventDefault();
    e.stopImmediatePropagation();
  }
  stop.onclick = () => finish(`已停止 · 完成 ${index}/${total} 轮`);
  window.addEventListener('keydown', keyboard, true);
  // Block focus/keyboard changes to the apparatus as well as pointer events.
  const interactive = document.querySelectorAll<HTMLElement>('#top-bar,#bottom-dock,#stage-container');
  interactive.forEach(el => { el.inert = true; });
  const unlock = () => interactive.forEach(el => { el.inert = false; });
  function resume() {
    if (finished) return;
    if (document.hidden) {
      paused = true;
      end();
      log.discard();
      restore();
      progress('回到前台后重测本轮');
    } else if (paused) {
      navigate(index);
    }
  }
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', event => {
    if (event.persisted && !finished) location.reload();
  });
  const startWidth = innerWidth, startHeight = innerHeight, startDpr = devicePixelRatio;
  setPower(false);
  if (document.hidden) resume();

  // Called from the existing frame loop. Every timed phase ends on a full
  // CSV window, not on an independently scheduled timer or a GPU readback.
  return (now: number) => {
    if (finished) return;
    if (paused || document.hidden) return;
    if (innerWidth !== startWidth || innerHeight !== startHeight || devicePixelRatio !== startDpr) {
      return finish('窗口尺寸已变，请固定窗口后重测');
    }
    if (start < 0) start = now;
    const t = (now - start) / 1000;
    if (phase === 'warm' || phase === 'settle') {
      if (!host.isIdle) stable = -1;
      else if (stable < 0) stable = now;
      if (t > 20) return finish('未能静止，已停止本轮');
      if (stable < 0 || now - stable < 800 || t < (phase === 'warm' ? 2.5 : 1.2)) return;
      if (phase === 'warm') {
        origin.copy(camera);
        target.copy(host.controls.target);
        offset.copy(origin).sub(target);
        begin('静止', 4);
        phase = 'idle';
      } else {
        if (id === 'current-voltage' && !slider) return finish('未找到滑片，已停止本轮');
        setPower(true);
        phase = 'running';
        progress('运行预热');
        start = now;
      }
    } else if (phase === 'idle') {
      if (!host.isIdle) return finish('静止期间画面变化，已停止本轮');
      if (log.duration() < 4) return;
      end();
      phase = 'turning';
      progress('旋转预热');
      start = now;
    } else if (phase === 'turning') {
      const angle = .6 * Math.sin(t * Math.PI / 2);
      const c = Math.cos(angle), s = Math.sin(angle);
      camera.set(target.x + offset.x * c + offset.z * s, origin.y, target.z + offset.z * c - offset.x * s);
      host.requestRender(1);
      if (t >= 2 && !recording) begin('旋转', 8);
      if (recording && log.duration() >= 8) {
        end();
        restore();
        progress('恢复全景');
        phase = 'settle';
        start = now;
        stable = -1;
      }
    } else {
      if (id === 'current-voltage') slider?.onChange(.5 + .38 * Math.sin(t * Math.PI / 2));
      if (t >= 2 && !recording) begin('运行', 10);
      if (!recording || log.duration() < 10) return;
      end();
      if (!log.commit()) return finish('存储空间不足，请先导出', false);
      if (index + 1 === total) {
        finish(`全部 ${total} 轮完成，请导出记录`, false);
        log.summary();
        return;
      }
      finished = true;
      navigate(index + 1);
    }
  };
}
