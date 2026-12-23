import type { StageHost } from '../core/StageHost';
import type { LabShell } from '../shell/LabShell';
import { icon, pilots } from './catalog';
import './controls.css';

const el = (id: string) => document.getElementById(id)!;
const down = icon('M6 9l6 6 6-6');

// Keep the original, bound controls. The classroom layout changes grouping
// and disclosure only. LabShell still owns every simulation and camera action.
export function installControls(id: string, host: StageHost, shell: LabShell) {
  const lesson = pilots.find(p => p.id === id)!;
  const root = document.body;
  root.classList.add('studio');
  root.dataset.lesson = id;
  const directory = new URL(location.href);
  directory.searchParams.delete('exp');
  const left = document.querySelector('.bar-left')!;
  const tools = document.querySelector('.bar-right')!;
  const dock = document.querySelector('.controls-row')!;
  const status = document.querySelector('.process-strip')!;
  left.insertAdjacentHTML('afterbegin', `
    <a class="back">${icon('M21 12H3m8-8-8 8 8 8')}目录</a>
    <h1>${lesson.title}</h1><span class="section">九全 · ${lesson.section}</span>`);
  left.querySelector('a')!.href = directory.href;
  left.querySelector('.exp-switcher-wrap')!.remove();
  status.prepend(el('live-status-pill'));
  if (id === 'electric-bell') {
    status.insertAdjacentHTML('beforeend', '<p class="cycle-hint">触点反复闭合、断开，小锤连续敲击铃碗。</p>');
  }

  function menu(label: string, contents: HTMLElement) {
    const details = document.createElement('details');
    details.innerHTML = `<summary>${label}${down}</summary>`;
    details.append(contents);
    contents.classList.add('choices');
    contents.addEventListener('click', e => {
      if ((e.target as Element).closest('button')) details.open = false;
    });
    return details;
  }
  const views = menu(icon('M12 2v5m0 10v5M2 12h5m10 0h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 12h.1') + '视角', el('cam-group'));
  tools.prepend(views, document.querySelector('.segmented-control')!);
  const present = el('btn-present');
  present.innerHTML = icon('M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6');
  present.setAttribute('aria-label', '课堂全屏');
  present.title = '课堂全屏 (P)';
  present.insertAdjacentHTML('beforebegin', `
    <button id="clean" title="隐藏工具和标注 (Esc)">${icon('M2 12Q12-4 22 12 12 28 2 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0')}净览</button>
    <label class="quality"><select aria-label="画质"><option value="classroom">画质 · 课堂</option>
      <option value="detail">画质 · 精细</option></select>${down}</label>`);
  const quality = tools.querySelector('select')!;
  quality.onchange = () => host.setStudioQuality(quality.value === 'detail' ? 'detail' : 'classroom');
  const audio = el('toggle-audio');
  audio.setAttribute('aria-label', '实验音效');
  audio.title = '实验音效';
  present.before(audio);

  const speed = menu('', document.querySelector('.speed-group')!);
  speed.querySelector('summary')!.prepend(speed.querySelector('#val-speed')!);
  speed.querySelector('summary')!.title = '播放速度';
  const tray = el('btn-tray');
  tray.before(speed, el('btn-notebook'));
  el('btn-notebook').textContent = '实验记录';
  el('btn-step').querySelector('span')!.textContent = '单步';
  dock.querySelector('.ctrl-group')!.prepend(el('extra-actions-group'));
  el('btn-switch').after(el('extra-sliders-row'));
  el('bell-quality').classList.remove('hidden');
  el('bell-quality').querySelector('.tray-section-title')!.textContent = '渲染';
  el('bell-quality').querySelector('.tray-toggles')!.remove();
  el('secondary-tray').append(el('bell-quality'));
  if (id === 'coil-in-magnetic-field') {
    el('toggle-magnet').querySelector('span')!.textContent = '磁场与受力';
  } else {
    el('toggle-labels').click();
  }

  if (id !== 'electric-bell') {
    const steps = document.createElement('button');
    steps.className = 'toggle-chip';
    steps.innerHTML = icon('M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1') + '实验步骤';
    steps.setAttribute('aria-pressed', 'false');
    steps.onclick = () => {
      const enabled = root.classList.toggle('show-steps');
      steps.classList.toggle('active', enabled);
      steps.setAttribute('aria-pressed', String(enabled));
    };
    document.querySelector('#secondary-tray .tray-toggles')!.append(steps);
  } else {
    el('fault-row').querySelector('span')!.textContent = '等效故障';
  }

  const closeMenus = (target?: Node) => {
    for (const popup of [views, speed]) if (!target || !popup.contains(target)) popup.open = false;
    if (tray.getAttribute('aria-expanded') === 'true' &&
        (!target || (!tray.contains(target) && !el('secondary-tray').contains(target)))) tray.click();
  };
  document.addEventListener('click', e => closeMenus(e.target as Node), true);
  root.insertAdjacentHTML('beforeend', '<button id="leave-clean">退出净览</button>');
  function clean(on: boolean) {
    if (on) {
      for (const button of ['btn-notebook', 'btn-diagram']) {
        if (el(button).getAttribute('aria-expanded') === 'true') el(button).click();
      }
    }
    shell.cleanView = on;
    root.classList.toggle('clean', on);
    host.setPipEnabled(!on && shell.showPip);
    host.requestRender(4);
    el(on ? 'leave-clean' : 'clean').focus({ preventScroll: true });
  }
  el('clean').onclick = () => clean(true);
  el('leave-clean').onclick = () => clean(false);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    closeMenus();
    if (shell.cleanView) clean(false);
  });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && shell.presentationMode) shell.togglePresentationMode();
  });
}
