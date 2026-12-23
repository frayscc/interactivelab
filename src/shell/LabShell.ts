import { BellQuality } from './BellQuality';
import type { StageHost } from '../core/StageHost';
import type { CameraRig } from '../core/CameraRig';
import type { LabelProjector } from '../core/LabelProjector';
import type { CameraPresetSpec, ExperimentModule, ExperimentTelemetry } from '../core/types';
import { Notebook } from '../experiments/ohm/notebook';
import { EXPERIMENT_CATALOG } from '../core/ExperimentRegistry';

// Projected vertical limits in the classroom overview, before zoom and offset.
// Include raised lids, switches and the near edge of the base. Legacy cameras
// retain their original framing for the comparison tools.
const classroomBounds: Partial<Record<string, readonly [number, number]>> = {
  'resistance-box': [0.10, 1.05],
  potentiometer: [0.19, 0.99],
  'fuel-gauge': [0.21, 1.01],
  'specific-heat': [0.18, 1.00],
  diffusion: [0.28, 1.02],
  'engine-comparison': [0.23, 1.00],
  'four-stroke-engine': [0.23, 1.00],
  'electromagnetic-relay': [0.27, 0.98],
};

/**
 * InteractiveLab classroom and comparison controls.
 * Experiment-agnostic UI coordinator that dynamically binds top bar, camera presets,
 * 2D schematic card, PIP magnifier, display/fault popover, and bottom dock to any ExperimentModule.
 */
export class LabShell {
  public cleanView = false;
  private studio = false;
  public showCurrent = true;
  public showMagnet = true;
  public showLabels = true;
  public showPip = false;
  public presentationMode = false;

  private activeExperiment: ExperimentModule | null = null;
  private audioEnabled = true;
  private audioTarget: ExperimentModule | null = null;
  private morphTarget = 0;
  private morphAnimating = false;
  private lastUiSyncMs = 0;
  private stepNotice: string | null = null;
  private stepNoticeUntilMs = 0;

  // Dirty-checked DOM state caches
  private lastPillTexts = ['', '', ''];
  private separateView = false;
  private practiceMode = false;
  private lastStage = -99;
  private lastCaption = '';
  private lastPlaying: boolean | null = null;
  private lastSwitch: boolean | null = null;
  private readonly timer = document.createElement('span');
  private readonly warning = document.createElement('span');

  // Element handles
  private elAppTitle = document.getElementById('app-title-text')!;
  private elBtnExpMenu = document.getElementById('btn-exp-switcher')!;
  private elExpPopover = document.getElementById('exp-switcher-popover')!;
  private elDotPills = [
    document.getElementById('status-dot-contact')!,
    document.getElementById('status-dot-cur')!,
    document.getElementById('status-dot-mag')!,
  ];
  private elTextPills = [
    document.getElementById('status-text-contact')!,
    document.getElementById('status-text-cur')!,
    document.getElementById('status-text-mag')!,
  ];
  private elCamGroup = document.getElementById('cam-group')!;
  private elStageTrack = document.getElementById('stage-track')!;
  private elStageItems: HTMLElement[] = [];
  private inIntro = false;
  private introRange = document.getElementById('intro-range') as HTMLInputElement;
  private elCaption = document.getElementById('stage-caption')!;
  private elBtnSwitch = document.getElementById('btn-switch')!;
  private elSwitchLabel = document.getElementById('switch-label')!;
  private elExtraActions = document.getElementById('extra-actions-group')!;
  private extraActionBtns = new Map<string, HTMLButtonElement>();
  private lastActionStates = new Map<string, string>();
  private elExtraSlidersRow = document.getElementById('extra-sliders-row')!;
  private extraSliderEls = new Map<string, { input: HTMLInputElement; readout: HTMLElement }>();
  private lastSliderStates = new Map<string, string>();
  private elPlayLabel = document.getElementById('play-label')!;
  private elPlayIcon = document.getElementById('icon-play-pause')!;
  private elSliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
  private elValSpeed = document.getElementById('val-speed')!;
  private elPitchReadout = document.getElementById('pitch-readout')!;
  private readonly bellQuality: BellQuality;
  private elTray = document.getElementById('secondary-tray')!;
  private elBtnTray = document.getElementById('btn-tray')!;
  private elPipFrame = document.getElementById('pip-frame')!;
  private elPipTabs = document.getElementById('pip-tabs')!;
  private elPipTitle = document.getElementById('pip-target-name')!;
  private elPipZoom = document.getElementById('pip-zoom-badge')!;
  private diagram = document.querySelector<SVGSVGElement>('#schem-svg')!;
  private diagramBtn = document.getElementById('btn-diagram')!;
  private diagramCard = document.getElementById('diagram-card')!;
  private notebook = new Notebook(() => this.setDiagramOpen(false), () => this.frameApparatus());
  private notebookCard = document.getElementById('notebook')!;
  private diagramOpen = false;
  private diagramDirty = false;
  private lastDiagramMs = 0;
  private faultSelect = document.querySelector<HTMLSelectElement>('#fault-select')!;

  private host: StageHost;
  private rig: CameraRig;
  private labels: LabelProjector;
  private onSelectExperiment: (expId: string) => void;

  constructor(
    host: StageHost,
    rig: CameraRig,
    labels: LabelProjector,
    onSelectExperiment: (expId: string) => void
  ) {
    this.host = host;
    this.bellQuality = new BellQuality(host);
    this.rig = rig;
    this.labels = labels;
    this.onSelectExperiment = onSelectExperiment;
    this.bindStaticEvents();
    const observer = new ResizeObserver(() => this.frameApparatus());
    observer.observe(document.getElementById('top-bar')!);
    observer.observe(document.getElementById('bottom-dock')!);
    observer.observe(this.notebookCard);
    window.addEventListener('resize', () => this.frameApparatus());
  }

  // Keep the orbit pivot on the physical mechanism. Offset the projection
  // to allow for both the fixed header and the variable-height control dock.
  private frameApparatus(): void {
    const camera = this.host.camera;
    const meta = this.activeExperiment?.meta;
    const bounds = this.studio && meta
      ? meta.modelUrl.endsWith('/circuit-bench.glb') ? [0.15, 0.95]
        : classroomBounds[meta.id] ?? meta.overviewBounds ?? [0.215, 0.92]
      : meta?.overviewBounds;
    const top = document.getElementById('top-bar')!.getBoundingClientRect().bottom;
    const dock = document.getElementById('bottom-dock')!;
    const bottom = dock.getBoundingClientRect().top;
    if (this.studio) {
      // Leave the actual area between toolbars to the apparatus and popovers.
      document.body.style.setProperty('--bar-end', (top + 10) + 'px');
      document.body.style.setProperty('--open-height', Math.max(110, bottom - top - 20) + 'px');
    }
    this.elTray.style.bottom = (window.innerHeight - bottom + 10) + 'px';
    const recording = !this.notebookCard.classList.contains('hidden');
    const side = this.practiceMode ? document.querySelector<HTMLElement>('.reading-practice') :
      this.diagramOpen && (this.studio || this.activeExperiment?.meta.modelUrl.endsWith('/circuit-bench.glb')) ? this.diagramCard : null;
    if (recording) {
      this.notebookCard.style.top = (top + 10) + 'px';
      this.notebookCard.style.maxHeight = (bottom - top - 20) + 'px';
    }
    if (bounds || recording) {
      const w = window.innerWidth, h = window.innerHeight;
      const [start, end] = bounds ?? [0.16, 0.84];
      const inset = recording ? this.notebookCard.offsetWidth + 20 : side ? side.offsetWidth + 24 : 0;
      // On portrait displays the notebook is an overlay. A full-width
      // side reservation would otherwise collapse the camera's zoom to zero.
      const reserve = inset > w * .6 ? 0 : inset;
      const available = Math.max(h * 0.35, bottom - top - 30);
      camera.zoom = Math.min(1, available / ((end - start) * h), (w - reserve) / (1.46 * h));
      const shift = ((start + end - 1) * camera.zoom * h + h - top - bottom) / 2;
      camera.setViewOffset(w, h, -reserve / 2, shift, w, h);
    } else if (camera.view?.enabled) {
      camera.zoom = 1;
      camera.clearViewOffset();
    }
    this.labels.invalidateLayoutCache();
    this.host.requestRender(3);
  }

  // Prepare sound before the model download. A gesture on the loading screen
  // must target the incoming experiment, even if the old UI is still visible.
  public prepareAudio(exp: ExperimentModule): void {
    this.audioTarget = exp;
    exp.setAudioEnabled(this.audioEnabled);
    if (this.audioEnabled) exp.unlockAudio();
  }

  public bindExperiment(exp: ExperimentModule, studio = false): void {
    this.studio = studio;
    this.activeExperiment = exp;
    this.bellQuality.bind(!studio && exp.meta.id === 'electric-bell');
    this.stepNotice = null;
    this.lastPillTexts = ['', '', ''];
    this.lastStage = -99;
    this.separateView=false;
    this.practiceMode=false;
    this.elTray.classList.add('hidden');
    this.elBtnTray.classList.remove('active');
    this.elBtnTray.setAttribute('aria-expanded','false');
    document.body.classList.remove('reading-mode');
    document.body.classList.remove('inside-instrument');
    document.body.classList.toggle('circuit-lesson',exp.meta.modelUrl.endsWith('/circuit-bench.glb'));
    this.lastCaption = '';
    this.lastPlaying = null;
    this.lastSwitch = null;

    const { meta } = exp;
    if (studio) {
      // Start on the working apparatus. The optional engine tour can still
      // be opened from the dock and scrubbed or stepped through normally.
      if (exp.introduction?.active) exp.introduction.seek(1);
      if (meta.id === 'specific-heat' || meta.id.startsWith('joule-')) {
        this.timer.className = 'lesson-timer';
        this.timer.setAttribute('role', 'timer');
        this.elBtnSwitch.after(this.timer);
      }
      if ('controlWarning' in exp) {
        this.warning.className = 'control-warning';
        this.warning.setAttribute('role', 'alert');
        document.querySelector('.bar-left')!.append(this.warning);
      }
    }
    document.title = `${meta.title} · 3D 物理实验室`;
    this.elAppTitle.textContent = meta.title;
    if (!studio) this.renderExperimentSwitcher(meta.id);
    this.notebook.bind(exp);
    const engine = meta.chapter === '内能的利用';
    const current = engine || !!exp.observations || meta.modelUrl.endsWith('/circuit-bench.glb') || ['电与磁', '电功率', '欧姆定律'].includes(meta.chapter)
      || ['led-polarity', 'fuel-gauge'].includes(meta.id);
    const flow = document.getElementById('toggle-current')!;
    flow.classList.toggle('hidden', !current);
    flow.querySelector('span')!.textContent = engine ? '气流方向' : '电流方向';
    document.getElementById('toggle-magnet')!.classList.toggle('hidden', meta.chapter !== '电与磁');
    this.setDiagramOpen(false);
    this.diagram.replaceChildren();
    this.diagramBtn.classList.toggle('hidden', !exp.syncDiagram);
    document.getElementById('diagram-title')!.textContent = meta.title + ' · 原理图';
    const faults = meta.faults ?? [];
    this.faultSelect.replaceChildren(...faults.map(f => new Option(f.label, f.id)));
    document.getElementById('fault-row')!.classList.toggle('hidden', !faults.length);
    this.elBtnTray.querySelector('span')!.textContent = faults.length ? '显示与故障' : '显示设置';
    this.elBtnSwitch.title = meta.switchLabels ? meta.switchLabels.join(' / ') : '闭合或断开开关（也可点击 3D 闸刀）';

    // 1. Dynamic Camera Presets
    this.rig.setPresets(meta.cameraPresets);
    this.elCamGroup.innerHTML = '';
    meta.cameraPresets.forEach((preset, idx) => {
      const btn = document.createElement('button');
      btn.className = `ghost-btn${idx === 0 ? ' active' : ''}`;
      btn.dataset.cam = preset.id;
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        this.selectPreset(preset);
      });
      this.elCamGroup.appendChild(btn);
    });
    if (meta.cameraPresets[0]) {
      this.host.setCameraPoseImmediate(meta.cameraPresets[0]);
    }

    // 2. Dynamic PIP Targets
    this.elPipTabs.innerHTML = '';
    meta.pipTargets.forEach((pip, idx) => {
      const tab = document.createElement('button');
      tab.className = `pip-tab${idx === 0 ? ' active' : ''}`;
      tab.dataset.pip = pip.id;
      tab.textContent = pip.tabLabel;
      tab.addEventListener('click', () => {
        this.host.setPipTarget(pip);
        this.elPipTitle.textContent = pip.title;
        this.elPipZoom.textContent = pip.zoom;
        this.elPipTabs.querySelectorAll('.pip-tab').forEach(t => t.classList.toggle('active', t === tab));
      });
      this.elPipTabs.appendChild(tab);
    });
    if (meta.pipTargets[0]) {
      this.host.setPipTarget(meta.pipTargets[0]);
      this.elPipTitle.textContent = meta.pipTargets[0].title;
      this.elPipZoom.textContent = meta.pipTargets[0].zoom;
    }

    this.bindStages(exp);

    // 3b. Optional Experiment-Specific Classroom Actions (e.g. Polarity / Magnet Flip)
    this.elExtraActions.innerHTML = '';
    this.extraActionBtns.clear();
    this.lastActionStates.clear();
    const extraActions = meta.extraActions ?? [];
    this.elExtraActions.style.display = extraActions.length ? '' : 'none';
    for (const act of extraActions) {
      // Adjustment to a target voltage is a student action.
      if (studio && ['rated', 'balance', 'sensor'].includes(act.id)) continue;
      const btn = document.createElement('button');
      btn.className = 'secondary-btn';
      btn.dataset.action = act.id;
      btn.title = act.title ?? act.label;
      btn.textContent = act.label;
      btn.addEventListener('click', () => {
        if(act.id==='wiring'){
          this.notebook.close();this.setDiagramOpen(false);
          this.morphAnimating=false;this.host.setMorph(0);this.syncMorphUI(0);
          this.selectPreset(meta.cameraPresets[0]);
        }
        this.activeExperiment?.triggerAction?.(act.id);
        this.host.requestRender(24);
      });
      this.elExtraActions.appendChild(btn);
      this.extraActionBtns.set(act.id, btn);
    }

    // 3c. Optional Experiment-Specific Parameter Sliders (e.g. Sliding Rheostat & Magnetic Field)
    this.elExtraSlidersRow.innerHTML = '';
    this.extraSliderEls.clear();
    this.lastSliderStates.clear();
    const extraSliders = meta.extraSliders ?? [];
    this.elExtraSlidersRow.classList.toggle('hidden', extraSliders.length === 0);
    for (const sl of extraSliders) {
      const wrap = document.createElement('label');
      wrap.className = 'param-slider-item';
      wrap.title = sl.title ?? sl.label;

      const lbl = document.createElement('span');
      lbl.className = 'ctrl-label';
      lbl.textContent = sl.label;

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(sl.min);
      input.max = String(sl.max);
      input.step = String(sl.step);
      input.value = String(sl.value);
      input.dataset.slider = sl.id;
      if (sl.reversed) input.dir = 'rtl';
      input.setAttribute('aria-label', sl.label);

      const readout = document.createElement('span');
      readout.className = 'tabular-val param-readout';
      readout.textContent = '';

      input.addEventListener('input', () => {
        this.activeExperiment?.setSliderValue?.(sl.id, parseFloat(input.value));
        this.host.requestRender(16);
      });

      wrap.append(lbl, input, readout);
      this.elExtraSlidersRow.appendChild(wrap);
      this.extraSliderEls.set(sl.id, { input, readout });
    }

    // 4. Sync Initial Controls
    const tel = exp.getTelemetry();
    this.syncSpeedUI(tel.simSpeed);
    this.syncPlayUI(tel.playing);
    this.syncSwitchUI(tel.switchClosed);
    this.syncMorphUI(this.host.getMorph());
    this.frameApparatus();
  }

  // Guided scenes reuse the classroom controls, but their chapter stops and
  // progress are independent of the physical cycle and the crank-angle input.
  private bindStages(exp: ExperimentModule): void {
    const guide = exp.introduction?.active ? exp.introduction : null;
    this.inIntro = !!guide;
    document.body.classList.toggle('in-intro', this.inIntro);
    this.lastStage = -1;
    this.elStageTrack.replaceChildren();
    this.elStageTrack.setAttribute('aria-label', guide ? '导览镜头' : '工作循环阶段');
    this.elStageItems = [];
    for (const st of guide?.stages ?? (this.studio ? [] : exp.meta.stages)) {
      const li = document.createElement('li');
      const item = guide ? document.createElement('button') : li;
      item.className = 'stage-item';
      item.id = 'stage-' + st.index;
      item.textContent = st.label;
      if (guide) {
        li.append(item);
        item.addEventListener('click', () => {
          guide.goTo(st.index);
          this.host.requestRender(4);
        });
      }
      this.elStageTrack.append(li);
      this.elStageItems.push(item);
    }
    if (guide) {
      this.rig.setPresets(exp.meta.cameraPresets);
      this.morphAnimating = false;
      this.host.setMorph(0);
      this.syncMorphUI(0);
      this.selectComponent(null);
      this.setDiagramOpen(false);
      this.elTray.classList.add('hidden');
      this.elBtnTray.classList.remove('active');
      this.elBtnTray.setAttribute('aria-expanded','false');
    }
    this.elPipFrame.classList.toggle('hidden', this.inIntro || !this.showPip);
    this.host.setPipEnabled(!this.inIntro && this.showPip);
    this.frameApparatus();
  }

  private renderExperimentSwitcher(activeId: string): void {
    const chapters = new Map<string, typeof EXPERIMENT_CATALOG[number][]>();
    for (const item of EXPERIMENT_CATALOG) {
      const number = item.section.split('.')[0];
      const heading = `第 ${number} 章　${item.chapter.replace('电压与电阻', '电压 电阻')}`;
      if (!chapters.has(heading)) chapters.set(heading, []);
      chapters.get(heading)!.push(item);
    }
    this.elExpPopover.innerHTML = `
      <div class="exp-menu-header">九年级全一册
        <select class="exp-chapter-select" aria-label="跳转到教材章节">
          <option value="">跳转章节</option>
          ${[...chapters.keys()].map((title, i) => `<option value="${i}">${title}</option>`).join('')}
        </select>
      </div>
      <div class="exp-menu-list">
        ${[...chapters].map(([title, items]) => `
          <section class="exp-chapter" aria-label="${title}">
            <h3>${title}<small>${items.length} 项</small></h3>
            ${items.map(item => `
              <button class="exp-menu-item ${item.id === activeId ? 'active' : ''}" role="menuitem"
                aria-current="${item.id === activeId}" data-exp-id="${item.id}">
                <span class="exp-item-title">${item.title}</span>
                <span class="exp-item-meta">${item.section}</span>
              </button>`).join('')}
          </section>`).join('')}
      </div>
    `;
    const jump = this.elExpPopover.querySelector('select')!;
    jump.onchange = () => {
      if (!jump.value) return;
      this.elExpPopover.querySelectorAll('.exp-chapter')[Number(jump.value)]?.scrollIntoView({ block: 'start' });
      jump.value = '';
    };
    this.elExpPopover.querySelectorAll<HTMLButtonElement>('.exp-menu-item:not([disabled])').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.expId;
        this.elExpPopover.classList.add('hidden');
        this.elBtnExpMenu.setAttribute('aria-expanded', 'false');
        if (id && id !== this.activeExperiment?.meta.id) {
          this.onSelectExperiment(id);
        }
      });
    });
  }

  private setDiagramOpen(open: boolean): void {
    if (open) this.notebook.close();
    this.diagramOpen = open;
    this.diagramBtn.classList.toggle('active', open);
    this.diagramBtn.setAttribute('aria-expanded', String(open));
    this.diagramCard.classList.toggle('hidden', !open);
    this.frameApparatus();
    if (open) this.activeExperiment?.syncDiagram?.(this.diagram);
    this.labels.invalidateLayoutCache();
    this.host.requestRender(2);
  }

  private bindStaticEvents(): void {
    this.diagramBtn.addEventListener('click', () => this.setDiagramOpen(!this.diagramOpen));
    document.getElementById('diagram-close')!.addEventListener('click', () => this.setDiagramOpen(false));
    this.faultSelect.addEventListener('change', () => {
      this.activeExperiment?.setFault?.(this.faultSelect.value);
      this.host.requestRender(12);
    });
    // Mouse activation occurs on press, touch/pen activation on release.
    // Keep these listeners for interruptions and devices that reject autoplay.
    const resume = () => {
      if (this.audioEnabled) this.audioTarget?.unlockAudio();
    };
    window.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') resume(); }, true);
    window.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') resume(); }, true);
    window.addEventListener('keydown', e => { if (!e.repeat) resume(); }, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });

    // Experiment Switcher Popover
    this.elExpPopover.addEventListener('click', e => e.stopPropagation());
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !this.elExpPopover.classList.contains('hidden')) {
        this.elExpPopover.classList.add('hidden');
        this.elBtnExpMenu.setAttribute('aria-expanded', 'false');
        this.elBtnExpMenu.focus();
      }
    });
    this.elBtnExpMenu.addEventListener('click', e => {
      e.stopPropagation();
      const willOpen = this.elExpPopover.classList.contains('hidden');
      this.elExpPopover.classList.toggle('hidden', !willOpen);
      this.elBtnExpMenu.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) this.elExpPopover.querySelector('.exp-menu-item.active')?.scrollIntoView({block: 'center'});
    });
    window.addEventListener('click', () => {
      if (!this.elExpPopover.classList.contains('hidden')) {
        this.elExpPopover.classList.add('hidden');
        this.elBtnExpMenu.setAttribute('aria-expanded', 'false');
      }
    });

    // Optional second teaching view
    document.getElementById('mode-real')!.addEventListener('click', () => this.animateMorphTo(0));
    document.getElementById('mode-schem')!.addEventListener('click', () => this.animateMorphTo(1));

    // Presentation Mode
    document.getElementById('btn-present')!.addEventListener('click', () => this.togglePresentationMode());

    this.host.controls.addEventListener('start', () => {
      if (this.inIntro) this.activeExperiment?.setPlaying(false);
    });
    this.introRange.addEventListener('input', () => {
      this.activeExperiment?.introduction?.seek(this.introRange.valueAsNumber / 1000);
      this.host.requestRender(4);
    });

    // Core Controls
    this.elBtnSwitch.addEventListener('click', () => this.toggleSwitch());
    document.getElementById('btn-play')!.addEventListener('click', () => this.togglePlay());
    document.getElementById('btn-step')!.addEventListener('click', () => this.triggerSingleStep());
    document.getElementById('btn-reset')!.addEventListener('click', () => this.triggerFullReset());

    // Slow-Motion Speed Controls
    this.elSliderSpeed.addEventListener('input', () => {
      this.setSpeed(parseFloat(this.elSliderSpeed.value));
    });
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.setSpeed(parseFloat(btn.dataset.speed!));
      });
    });

    // Secondary Inspector Popover
    this.elBtnTray.addEventListener('click', () => {
      const willOpen = this.elTray.classList.contains('hidden');
      this.elTray.classList.toggle('hidden', !willOpen);
      this.elBtnTray.classList.toggle('active', willOpen);
      if (willOpen && !this.studio) this.bellQuality.resetMeter();
      this.elBtnTray.setAttribute('aria-expanded', String(willOpen));
      requestAnimationFrame(() => this.labels.invalidateLayoutCache());
    });

    // Display Overlay Toggles
    document.getElementById('toggle-current')!.addEventListener('click', e => {
      this.showCurrent = !this.showCurrent;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showCurrent);
      this.host.requestRender(3);
    });

    document.getElementById('toggle-magnet')!.addEventListener('click', e => {
      this.showMagnet = !this.showMagnet;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showMagnet);
      this.host.requestRender(3);
    });

    document.getElementById('toggle-labels')!.addEventListener('click', e => {
      this.showLabels = !this.showLabels;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showLabels);
      this.host.requestRender(2);
    });

    document.getElementById('toggle-audio')!.addEventListener('click', e => {
      this.audioEnabled = !this.audioEnabled;
      const btn = e.currentTarget as HTMLElement;
      btn.classList.toggle('active', this.audioEnabled);
      btn.setAttribute('aria-pressed', String(this.audioEnabled));
      this.audioTarget?.setAudioEnabled(this.audioEnabled);
      resume();
    });

    document.getElementById('toggle-pip')!.addEventListener('click', e => {
      this.showPip = !this.showPip;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showPip);
      this.elPipFrame.classList.toggle('hidden', !this.showPip);
      this.host.setPipEnabled(this.showPip);
      requestAnimationFrame(() => this.labels.invalidateLayoutCache());
    });

    // Keyboard Shortcuts
    window.addEventListener('keydown', e => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.key.toLowerCase() === 's') {
        this.triggerSingleStep();
      } else if (e.key.toLowerCase() === 'r') {
        this.triggerFullReset();
      } else if (e.key.toLowerCase() === 'p') {
        this.togglePresentationMode();
      } else if (this.activeExperiment && e.key >= '1' && e.key <= '9') {
        const idx = parseInt(e.key, 10) - 1;
        if (this.inIntro) {
          this.activeExperiment.introduction?.goTo(idx);
          this.host.requestRender(4);
          return;
        }
        if (this.separateView || document.querySelector('.patch-layer')) return;
        const preset = this.activeExperiment.meta.cameraPresets[idx];
        if (preset) {
          this.selectPreset(preset);
        }
      }
    });
  }

  public togglePlay(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.togglePlay();
    this.syncPlayUI(this.activeExperiment.getTelemetry().playing);
    this.host.requestRender(4);
  }

  public triggerSingleStep(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.triggerSingleStep();
    const tel = this.activeExperiment.getTelemetry();
    this.syncSwitchUI(tel.switchClosed);
    this.syncPlayUI(tel.playing);
    this.host.requestRender(8);
  }

  public triggerFullReset(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.reset();
    this.syncSpeedUI(this.activeExperiment.getTelemetry().simSpeed);
    this.stepNotice = null;
    this.selectComponent(null);
    const tel = this.activeExperiment.getTelemetry();
    this.syncSwitchUI(tel.switchClosed);
    this.syncPlayUI(tel.playing);
    const firstPreset = this.activeExperiment.meta.cameraPresets[0];
    if (firstPreset && !this.inIntro) {
      this.selectPreset(firstPreset);
    }
    this.host.requestRender(8);
  }

  public toggleSwitch(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.toggleSwitch();
    this.syncSwitchUI(this.activeExperiment.getTelemetry().switchClosed);
    this.host.requestRender(12);
  }

  public selectComponent(id: string | null, focusCamera = false): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.setHighlightedComponent(id, true);
    this.labels.setHighlightedComponent(id);
    if (id && focusCamera) {
      const pose = this.activeExperiment.getComponentFocusPose(id);
      if (pose) {
        this.rig.flyToPose(pose);
        this.setActiveCameraBtn(null);
      }
    }
    this.host.requestRender(3);
  }

  public hoverComponent(id: string | null): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.setHighlightedComponent(id, false);
    this.labels.setHighlightedComponent(id);
    this.host.requestRender(2);
  }

  public showStepBlockedNotice(reason: string): void {
    this.stepNotice = `单步演示已暂停：${reason}`;
    this.stepNoticeUntilMs = performance.now() + 4500;
    this.lastCaption = '';
    if (this.activeExperiment) {
      this.syncPlayUI(this.activeExperiment.getTelemetry().playing);
    }
  }

  public togglePresentationMode(): void {
    this.presentationMode = !this.presentationMode;
    document.body.classList.toggle('presentation-mode', this.presentationMode);
    document.getElementById('btn-present')!.classList.toggle('active', this.presentationMode);
    if (this.presentationMode && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (!this.presentationMode && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    requestAnimationFrame(() => this.labels.invalidateLayoutCache());
  }

  private selectPreset(preset: CameraPresetSpec): void {
    this.rig.flyToPreset(preset.id);
    this.setActiveCameraBtn(preset.id);
    if (preset.morph !== undefined) this.animateMorphTo(preset.morph);
  }

  public setActiveCameraBtn(presetId: string | null): void {
    this.elCamGroup.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cam === presetId);
    });
  }

  public setSpeed(val: number): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.setSpeed(val);
    this.syncSpeedUI(this.activeExperiment.getTelemetry().simSpeed);
    this.host.requestRender(2);
  }

  public animateMorphTo(target: number): void {
    this.morphTarget = target;
    this.morphAnimating = true;
    this.host.requestRender(35);
  }

  public updateMorphAnimation(dt: number): boolean {
    if (!this.morphAnimating) return false;
    const cur = this.host.getMorph();
    const diff = this.morphTarget - cur;
    if (Math.abs(diff) < 0.002) {
      this.host.setMorph(this.morphTarget);
      this.syncMorphUI(this.morphTarget);
      this.morphAnimating = false;
      return false;
    }
    const next = cur + diff * Math.min(1, dt * 8.0);
    this.host.setMorph(next);
    this.syncMorphUI(next);
    return true;
  }

  public syncPlayUI(playing: boolean): void {
    if (playing === this.lastPlaying) return;
    this.lastPlaying = playing;
    this.elPlayLabel.textContent = playing ? '暂停' : '开始';
    this.elPlayIcon.innerHTML = playing
      ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'
      : '<polygon points="6 4 20 12 6 20 6 4"/>';
  }

  private syncSwitchUI(closed: boolean): void {
    if (closed === this.lastSwitch) return;
    this.lastSwitch = closed;
    const prefix = this.activeExperiment?.meta.switchLabelPrefix ?? '开关 S';
    this.elBtnSwitch.classList.toggle('off', !closed);
    this.elSwitchLabel.textContent = this.activeExperiment?.meta.switchLabels?.[closed ? 1 : 0]
      ?? (closed ? `${prefix}：闭合` : `${prefix}：断开`);
  }

  private syncSpeedUI(speed: number): void {
    this.elSliderSpeed.value = speed.toFixed(2);
    this.elValSpeed.textContent = `${speed.toFixed(2)}×`;
    const pitch = this.activeExperiment?.getAudioPitchMultiplier(speed) ?? 1.0;
    this.elPitchReadout.textContent =
      pitch > 1.02
        ? `音调 ${pitch.toFixed(2)}× (倍速变调)`
        : pitch >= 0.98
          ? '音调 1.00× (原声)'
          : `音调 ${pitch.toFixed(2)}× (慢放变调)`;

    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(btn => {
      btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.speed!) - speed) < 0.015);
    });
  }

  private syncMorphUI(m: number): void {
    const isReal = m < 0.5;
    const isSchem = !isReal;
    const elR = document.getElementById('mode-real')!;
    const elS = document.getElementById('mode-schem')!;
    elR.classList.toggle('active', isReal);
    elR.setAttribute('aria-selected', String(isReal));
    elS.classList.toggle('active', isSchem);
    elS.setAttribute('aria-selected', String(isSchem));
  }

  public syncTelemetry(nowMs: number, tel: ExperimentTelemetry, rendered: boolean): void {
    if (!this.studio && this.activeExperiment?.meta.id === 'electric-bell' && !this.elTray.classList.contains('hidden')) {
      this.bellQuality.update(nowMs, rendered);
    }
    if(this.activeExperiment && this.practiceMode !== !!this.activeExperiment.practiceMode){
      this.practiceMode=!!this.activeExperiment.practiceMode;
      document.body.classList.toggle('reading-mode',this.practiceMode);
      if(this.practiceMode){
        this.notebook.close();this.setDiagramOpen(false);
        this.morphAnimating=false;this.host.setMorph(0);this.syncMorphUI(0);
      }
      this.frameApparatus();
    }
    if(this.activeExperiment && this.separateView !== !!this.activeExperiment.separateView){
      this.separateView=!!this.activeExperiment.separateView;
      document.body.classList.toggle('inside-instrument',this.separateView);
      this.elTray.classList.add('hidden');
      this.elBtnTray.classList.remove('active');
      this.elBtnTray.setAttribute('aria-expanded','false');
      this.rig.setPresets(this.separateView?[]:this.activeExperiment.meta.cameraPresets);
      this.morphAnimating=false;
      this.host.setMorph(0);
      this.syncMorphUI(0);
      this.setDiagramOpen(this.separateView);
      this.host.setPipEnabled(!this.separateView&&this.showPip);
      this.elPipFrame.classList.toggle('hidden',this.separateView||!this.showPip);
      this.frameApparatus();
    }
    const guide = this.activeExperiment?.introduction;
    if (this.activeExperiment && this.inIntro !== !!guide?.active) {
      this.bindStages(this.activeExperiment);
      if (!this.inIntro) this.setActiveCameraBtn('overview');
    }
    if (guide?.active) {
      const value = Math.round(1000 * guide.progress);
      if (this.introRange.valueAsNumber !== value) this.introRange.valueAsNumber = value;
    }
    this.syncPlayUI(tel.playing);
    this.syncSwitchUI(tel.switchClosed);
    if (this.diagramOpen) {
      this.diagramDirty ||= rendered;
      if (this.diagramDirty && (nowMs - this.lastDiagramMs >= 48 || !tel.playing)) {
        this.activeExperiment?.syncDiagram?.(this.diagram);
        this.lastDiagramMs = nowMs;
        this.diagramDirty = false;
      }
    }

    const manualMove = !tel.playing && tel.hasActiveVisuals && rendered;
    if (!manualMove && nowMs - this.lastUiSyncMs < 65 && tel.activeStage === this.lastStage) return;
    this.lastUiSyncMs = nowMs;
    if (this.studio) {
      const exp = this.activeExperiment;
      if (this.timer.isConnected) {
        let reading = tel.pills[0].text;
        if (exp && 'getHeatLog' in exp && typeof exp.getHeatLog === 'function') {
          const heat = exp.getHeatLog();
          reading = heat.equalRise
            ? '水 ' + heat.waterTime.toFixed(1) + ' s · 油 ' + heat.oilTime.toFixed(1) + ' s'
            : heat.elapsed.toFixed(1) + ' s';
        }
        if (this.timer.textContent !== reading) this.timer.textContent = reading;
      }
      if (this.warning.isConnected) {
        const message = exp?.controlWarning ?? '';
        if (this.warning.textContent !== message) this.warning.textContent = message;
      }
      document.body.classList.toggle('faulted', !!tel.faultId && !['normal', 'none'].includes(tel.faultId));
    }
    this.notebook.sync();
    if (tel.faultId && this.faultSelect.value !== tel.faultId) this.faultSelect.value = tel.faultId;
    if (Number(this.elSliderSpeed.value) !== tel.simSpeed) this.syncSpeedUI(tel.simSpeed);

    if (!this.studio) {
      for (let i = 0; i < 3; i++) {
        const pill = tel.pills[i];
        if (pill.text !== this.lastPillTexts[i]) {
          this.lastPillTexts[i] = pill.text;
          this.elTextPills[i].textContent = pill.text;
          this.elDotPills[i].className = `status-dot${pill.dotClass ? ' ' + pill.dotClass : ''}`;
        }
      }
      const cap = this.stepNotice && nowMs < this.stepNoticeUntilMs ? this.stepNotice : tel.caption;
      if (cap !== this.lastCaption) {
        this.lastCaption = cap;
        this.elCaption.textContent = cap;
      }
    }

    if (tel.activeStage !== this.lastStage) {
      this.lastStage = tel.activeStage;
      const stages = guide?.active ? guide.stages : this.activeExperiment?.meta.stages ?? [];
      for (let i = 0; i < this.elStageItems.length; i++) {
        const el = this.elStageItems[i];
        const spec = stages[i];
        if (this.inIntro) el.setAttribute('aria-current', spec?.index === tel.activeStage ? 'step' : 'false');
        el.classList.remove('active', 'active-strike');
        if (spec && spec.index === tel.activeStage) {
          el.classList.add(spec.isHighlightStrike ? 'active-strike' : 'active');
        }
      }
    }

    if (tel.actionStates) {
      for (const [id, st] of Object.entries(tel.actionStates)) {
        const key = `${st.label}|${st.active ? '1' : '0'}|${!!st.disabled}`;
        if (this.lastActionStates.get(id) !== key) {
          this.lastActionStates.set(id, key);
          const btn = this.extraActionBtns.get(id);
          if (btn) {
            btn.textContent = st.label;
            btn.classList.toggle('active', st.active);
            btn.disabled = !!st.disabled;
          }
        }
      }
    }

    if (tel.sliderStates) {
      for (const [id, st] of Object.entries(tel.sliderStates)) {
        const key = `${st.value.toFixed(3)}|${st.readout}`;
        if (this.lastSliderStates.get(id) !== key) {
          this.lastSliderStates.set(id, key);
          const pair = this.extraSliderEls.get(id);
          if (pair) {
            if (document.activeElement !== pair.input) {
              pair.input.value = String(st.value);
            }
            pair.readout.textContent = st.readout;
          }
        }
      }
    }
  }
}
