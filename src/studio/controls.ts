import type { StageHost } from '../core/StageHost';
import type { LabShell } from '../shell/LabShell';
import { icon, lessons } from './catalog';
import './controls.css';

const el = (id: string) => document.getElementById(id)!;
const down = icon('M6 9l6 6 6-6');

// Keep the original, bound controls. The classroom layout changes grouping
// and disclosure only. LabShell still owns every simulation and camera action.
export function installControls(id: string, host: StageHost, shell: LabShell) {
  const lesson = lessons.find(p => p.id === id)!;
  const root = document.body;
  root.classList.add('studio');
  root.dataset.lesson = id;
  const directory = new URL(location.href);
  directory.searchParams.delete('exp');
  directory.pathname = directory.pathname.replace(/\/exp\/[^/]+\/?$/i, '/');
  const left = document.querySelector('.bar-left')!;
  const tools = document.querySelector('.bar-right')!;
  const dock = document.querySelector('.controls-row')!;
  const menus: HTMLDetailsElement[] = [];
  left.insertAdjacentHTML('afterbegin', `
    <a class="back">${icon('M21 12H3m8-8-8 8 8 8')}目录</a>
    <h1>${lesson.title}</h1><span class="section">九全 · ${lesson.section}</span>`);
  left.querySelector('a')!.href = directory.href;
  left.querySelector('.exp-switcher-wrap')!.remove();
  el('live-status-pill').remove();
  el('bell-quality').remove();

  function menu(label: string, contents: HTMLElement) {
    const details = document.createElement('details');
    details.innerHTML = `<summary>${label}${down}</summary>`;
    details.append(contents);
    contents.classList.add('choices');
    contents.addEventListener('click', e => {
      if ((e.target as Element).closest('button')) details.open = false;
    });
    menus.push(details);
    return details;
  }
  const views = menu(icon('M12 2v5m0 10v5M2 12h5m10 0h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 12h.1') + '视角', el('cam-group'));
  views.className = 'view-menu';
  tools.prepend(views);
  // The two meter lessons load a separate movement model. Use their own
  // toggle to avoid morphing the entire bench into a duplicate circuit.
  const instrument = el('extra-actions-group').querySelector('[data-action="inside"]');
  const modes = document.querySelector<HTMLElement>('.segmented-control')!;
  const secondaryView = id === 'diffusion' ? '微观'
    : ['potentiometer', 'resistance-box', 'loudspeaker', 'dynamic-microphone'].includes(id) ? '内部结构'
    : ['electric-bell', 'coil-in-magnetic-field', 'dc-motor', 'ac-generator'].includes(id) ? '工作原理'
    : null;
  if (secondaryView) {
    el('mode-schem').textContent = secondaryView;
    if (id === 'diffusion') el('mode-real').textContent = '宏观';
    views.after(modes);
  } else {
    modes.classList.add('hidden');
    if (instrument) views.after(instrument);
  }
  if (id === 'diffusion' || id === 'resistance-box') el('btn-switch').classList.add('hidden');
  const diagramLabels: Record<string, string> = {
    'specific-heat': '读数核对', 'four-stroke-engine': '冲程图', 'engine-comparison': '冲程图',
    'ac-generator': '波形', loudspeaker: '波形', 'dynamic-microphone': '波形',
    'resistance-box': '阻值核对',
  };
  if (diagramLabels[id]) {
    el('btn-diagram').textContent = diagramLabels[id];
    el('diagram-title').textContent = lesson.title + ' · ' + diagramLabels[id];
  }
  if (['oersted', 'solenoid-field', 'ampere-rule', 'electroscope', 'static-electricity'].includes(id)) {
    el('btn-diagram').classList.add('hidden');
  }
  if (id === 'four-stroke-engine') {
    // The guided vehicle sequence is optional. Its chapter buttons remain
    // reachable during playback, including seek, step and keyboard shortcuts.
    const chapters = menu('导览镜头', el('stage-track'));
    chapters.className = 'chapter-menu';
    el('btn-play').before(chapters, el('intro-scrub'));
  }
  document.querySelector('.process-strip')!.remove();
  const present = el('btn-present');
  present.innerHTML = icon('M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6');
  present.setAttribute('aria-label', '课堂全屏');
  present.title = '课堂全屏 (P)';
  present.insertAdjacentHTML('beforebegin', `
    <button id="clean" title="隐藏工具和标注 (Esc)">${icon('M2 12Q12-4 22 12 12 28 2 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0')}净览</button>`);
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
  const sliders = el('extra-sliders-row');
  if (sliders.childElementCount > 1) {
    const params = menu('实验参数', sliders);
    params.className = 'params-menu';
    el('btn-switch').after(params);
  } else {
    el('btn-switch').after(sliders);
  }
  if (['coil-in-magnetic-field', 'ampere-force', 'dc-motor'].includes(id)) {
    el('toggle-magnet').querySelector('span')!.textContent = '磁场与受力';
  }
  if (['oersted', 'solenoid-field'].includes(id)) el('toggle-magnet').click();
  if (!['coil-in-magnetic-field', 'ampere-force', 'joule-current', 'joule-resistance',
    'specific-heat', 'diffusion', 'engine-comparison', 'resistance-factors'].includes(id)) {
    el('toggle-labels').click();
  }
  if (id === 'electric-bell') el('fault-row').querySelector('span')!.textContent = '等效故障';
  if (id === 'rheostat') sliders.querySelector('.param-readout')?.classList.add('hidden');

  const closeMenus = (target?: Node) => {
    for (const popup of menus) if (!target || !popup.contains(target)) popup.open = false;
    if (tray.getAttribute('aria-expanded') === 'true' &&
        (!target || (!tray.contains(target) && !el('secondary-tray').contains(target)))) tray.click();
  };
  document.addEventListener('click', e => closeMenus(e.target as Node), true);
  root.insertAdjacentHTML('beforeend', '<button id="leave-clean">退出净览</button>');
  function clean(on: boolean) {
    // Hide open panels without changing the camera or losing editing state.
    shell.cleanView = on;
    root.classList.toggle('clean', on);
    host.setPipEnabled(!on && shell.showPip && !el('pip-frame').classList.contains('hidden'));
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
