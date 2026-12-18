import type { StageHost } from '../core/StageHost';
import type { CameraRig } from '../core/CameraRig';
import type { LabelProjector } from '../core/LabelProjector';
import type { ExperimentModule, ExperimentTelemetry } from '../core/types';
import { EXPERIMENT_CATALOG } from '../core/ExperimentRegistry';

/**
 * InteractiveLab Unified Apple Industrial Teaching Shell.
 * Experiment-agnostic UI coordinator that dynamically binds top bar, camera presets,
 * 2D schematic card, PIP magnifier, display/fault popover, and bottom dock to any ExperimentModule.
 */
export class LabShell {
  public showCurrent = true;
  public showMagnet = true;
  public showLabels = true;
  public showPip = false;
  public showSchematicCard = false;
  public presentationMode = false;

  private activeExperiment: ExperimentModule | null = null;
  private morphTarget = 0;
  private morphAnimating = false;
  private lastUiSyncMs = 0;
  private stepNotice: string | null = null;
  private stepNoticeUntilMs = 0;

  // Dirty-checked DOM state caches
  private lastPillTexts = ['', '', ''];
  private lastStage = -99;
  private lastCaption = '';
  private lastPlaying: boolean | null = null;
  private lastSwitch: boolean | null = null;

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
  private elCaption = document.getElementById('stage-caption')!;
  private elBtnSwitch = document.getElementById('btn-switch')!;
  private elSwitchLabel = document.getElementById('switch-label')!;
  private elPlayLabel = document.getElementById('play-label')!;
  private elPlayIcon = document.getElementById('icon-play-pause')!;
  private elSliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
  private elValSpeed = document.getElementById('val-speed')!;
  private elPitchReadout = document.getElementById('pitch-readout')!;
  private elSelectFault = document.getElementById('select-fault') as HTMLSelectElement;
  private elFaultNote = document.getElementById('fault-note')!;
  private elTray = document.getElementById('secondary-tray')!;
  private elBtnTray = document.getElementById('btn-tray')!;
  private elPipFrame = document.getElementById('pip-frame')!;
  private elPipTabs = document.getElementById('pip-tabs')!;
  private elPipTitle = document.getElementById('pip-target-name')!;
  private elPipZoom = document.getElementById('pip-zoom-badge')!;
  private elSchemCard = document.getElementById('schematic-card')!;
  private elBtnSchemPanel = document.getElementById('btn-schematic-panel')!;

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
    this.rig = rig;
    this.labels = labels;
    this.onSelectExperiment = onSelectExperiment;
    this.bindStaticEvents();
  }

  public bindExperiment(exp: ExperimentModule): void {
    this.activeExperiment = exp;
    this.stepNotice = null;
    this.lastPillTexts = ['', '', ''];
    this.lastStage = -99;
    this.lastCaption = '';
    this.lastPlaying = null;
    this.lastSwitch = null;

    const { meta } = exp;
    document.title = `${meta.title} · 3D 物理实验室`;
    this.elAppTitle.textContent = meta.title;
    this.renderExperimentSwitcher(meta.id);

    // 1. Dynamic Camera Presets
    this.rig.setPresets(meta.cameraPresets);
    this.elCamGroup.innerHTML = '';
    meta.cameraPresets.forEach((preset, idx) => {
      const btn = document.createElement('button');
      btn.className = `ghost-btn${idx === 0 ? ' active' : ''}`;
      btn.dataset.cam = preset.id;
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        this.rig.flyToPreset(preset.id);
        this.setActiveCameraBtn(preset.id);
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

    // 3. Dynamic Stage Track
    this.elStageTrack.innerHTML = '';
    this.elStageItems = [];
    for (const st of meta.stages) {
      const li = document.createElement('li');
      li.className = 'stage-item';
      li.id = `stage-${st.index}`;
      li.textContent = st.label;
      this.elStageTrack.appendChild(li);
      this.elStageItems.push(li);
    }

    // 4. Dynamic Fault Inquiry Dropdown
    this.elSelectFault.innerHTML = '';
    for (const f of meta.faultOptions) {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = f.optionText;
      this.elSelectFault.appendChild(opt);
    }
    this.syncFaultUI('none');

    // 5. Mount 2D Linked Schematic Panel
    exp.mountSchematic(
      this.elSchemCard,
      compId => this.selectComponent(compId, true),
      compId => this.hoverComponent(compId)
    );
    document.getElementById('btn-close-schem')?.addEventListener('click', () => this.toggleSchematicCard(false));

    // 6. Sync Initial Controls
    const tel = exp.getTelemetry();
    this.syncSpeedUI(tel.simSpeed);
    this.syncPlayUI(tel.playing);
    this.syncSwitchUI(tel.switchClosed);
    this.syncMorphUI(this.host.getMorph());
  }

  private renderExperimentSwitcher(activeId: string): void {
    this.elExpPopover.innerHTML = `
      <div class="exp-menu-header">初中物理 3D 实验室</div>
      <div class="exp-menu-list">
        ${EXPERIMENT_CATALOG.map(item => `
          <button class="exp-menu-item ${item.id === activeId ? 'active' : ''} ${item.status === 'planned' ? 'planned' : ''}"
                  data-exp-id="${item.id}" ${item.status === 'planned' ? 'disabled' : ''}>
            <span class="exp-item-title">${item.title}</span>
            <span class="exp-item-meta">${item.status === 'ready' ? item.chapter : '规划中'}</span>
          </button>
        `).join('')}
      </div>
    `;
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

  private bindStaticEvents(): void {
    window.addEventListener('pointerdown', () => this.activeExperiment?.unlockAudio(), { once: true });

    // Experiment Switcher Popover
    this.elBtnExpMenu.addEventListener('click', e => {
      e.stopPropagation();
      const willOpen = this.elExpPopover.classList.contains('hidden');
      this.elExpPopover.classList.toggle('hidden', !willOpen);
      this.elBtnExpMenu.setAttribute('aria-expanded', String(willOpen));
    });
    window.addEventListener('click', () => {
      if (!this.elExpPopover.classList.contains('hidden')) {
        this.elExpPopover.classList.add('hidden');
        this.elBtnExpMenu.setAttribute('aria-expanded', 'false');
      }
    });

    // Top Segmented Control (Physical / Cutaway / 3D Schematic)
    document.getElementById('mode-real')!.addEventListener('click', () => this.animateMorphTo(0));
    document.getElementById('mode-cutaway')!.addEventListener('click', () => this.animateMorphTo(0.52));
    document.getElementById('mode-schem')!.addEventListener('click', () => this.animateMorphTo(1));

    // Linked 2D Schematic Panel & Presentation Mode
    this.elBtnSchemPanel.addEventListener('click', () => this.toggleSchematicCard());
    document.getElementById('btn-present')!.addEventListener('click', () => this.togglePresentationMode());

    // Fault Inquiry Selector
    this.elSelectFault.addEventListener('change', () => {
      if (!this.activeExperiment) return;
      const mode = this.elSelectFault.value;
      this.activeExperiment.setFaultMode(mode);
      this.syncFaultUI(mode);
      this.syncPlayUI(this.activeExperiment.getTelemetry().playing);
      this.host.requestRender(8);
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
        this.activeExperiment?.unlockAudio();
        this.setSpeed(parseFloat(btn.dataset.speed!));
      });
    });

    // Secondary Inspector Popover
    this.elBtnTray.addEventListener('click', () => {
      const willOpen = this.elTray.classList.contains('hidden');
      this.elTray.classList.toggle('hidden', !willOpen);
      this.elBtnTray.classList.toggle('active', willOpen);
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
      if (!this.activeExperiment) return;
      this.activeExperiment.unlockAudio();
      const btn = e.currentTarget as HTMLElement;
      const next = !btn.classList.contains('active');
      btn.classList.toggle('active', next);
      this.activeExperiment.setAudioEnabled(next);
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
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.key.toLowerCase() === 's') {
        this.triggerSingleStep();
      } else if (e.key.toLowerCase() === 'r') {
        this.triggerFullReset();
      } else if (e.key.toLowerCase() === 'p') {
        this.togglePresentationMode();
      } else if (e.key.toLowerCase() === 'd') {
        this.toggleSchematicCard();
      } else if (this.activeExperiment && e.key >= '1' && e.key <= '9') {
        const idx = parseInt(e.key, 10) - 1;
        const preset = this.activeExperiment.meta.cameraPresets[idx];
        if (preset) {
          this.rig.flyToPreset(preset.id);
          this.setActiveCameraBtn(preset.id);
        }
      }
    });
  }

  public togglePlay(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.unlockAudio();
    this.activeExperiment.togglePlay();
    this.syncPlayUI(this.activeExperiment.getTelemetry().playing);
    this.host.requestRender(4);
  }

  public triggerSingleStep(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.unlockAudio();
    this.activeExperiment.triggerSingleStep();
    const tel = this.activeExperiment.getTelemetry();
    this.syncSwitchUI(tel.switchClosed);
    this.syncPlayUI(tel.playing);
    this.host.requestRender(8);
  }

  public triggerFullReset(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.reset();
    this.stepNotice = null;
    this.selectComponent(null);
    const tel = this.activeExperiment.getTelemetry();
    this.syncFaultUI(tel.faultMode);
    this.syncSwitchUI(tel.switchClosed);
    this.syncPlayUI(tel.playing);
    const firstPreset = this.activeExperiment.meta.cameraPresets[0];
    if (firstPreset) {
      this.rig.flyToPreset(firstPreset.id);
      this.setActiveCameraBtn(firstPreset.id);
    }
    this.host.requestRender(8);
  }

  public toggleSwitch(): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.unlockAudio();
    this.activeExperiment.toggleSwitch();
    this.syncSwitchUI(this.activeExperiment.getTelemetry().switchClosed);
    this.host.requestRender(12);
  }

  public toggleSchematicCard(force?: boolean): void {
    this.showSchematicCard = force !== undefined ? force : !this.showSchematicCard;
    this.elSchemCard.classList.toggle('hidden', !this.showSchematicCard);
    this.elBtnSchemPanel.classList.toggle('active', this.showSchematicCard);
    if (this.showSchematicCard) {
      this.activeExperiment?.syncSchematic(true);
    }
    requestAnimationFrame(() => this.labels.invalidateLayoutCache());
  }

  public selectComponent(id: string | null, focusCamera = false): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.setHighlightedComponent(id, true);
    this.activeExperiment.setSchematicHighlight(id);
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
    if (id) this.activeExperiment.setSchematicHighlight(id);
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

  public setActiveCameraBtn(presetId: string | null): void {
    this.elCamGroup.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cam === presetId);
    });
  }

  public setSpeed(val: number): void {
    if (!this.activeExperiment) return;
    this.activeExperiment.setSpeed(val);
    this.syncSpeedUI(this.activeExperiment.getTelemetry().simSpeed);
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
    this.elSwitchLabel.textContent = closed ? `${prefix}：闭合` : `${prefix}：断开`;
  }

  private syncSpeedUI(speed: number): void {
    this.elSliderSpeed.value = speed.toFixed(2);
    this.elValSpeed.textContent = `${speed.toFixed(2)}×`;
    const pitch = this.activeExperiment?.getAudioPitchMultiplier(speed) ?? 1.0;
    this.elPitchReadout.textContent =
      speed >= 0.98 ? '音调 1.00× (原声)' : `音调 ${pitch.toFixed(2)}× (慢放变调)`;

    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(btn => {
      btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.speed!) - speed) < 0.015);
    });
  }

  private syncFaultUI(faultMode: string): void {
    this.elSelectFault.value = faultMode;
    const fDef = this.activeExperiment?.meta.faultOptions.find(f => f.id === faultMode);
    if (fDef && fDef.id !== 'none') {
      this.elFaultNote.classList.remove('hidden');
      this.elFaultNote.textContent = `现象：${fDef.symptom} 原因：${fDef.cause}`;
    } else {
      this.elFaultNote.classList.add('hidden');
      this.elFaultNote.textContent = '';
    }
  }

  private syncMorphUI(m: number): void {
    document.getElementById('mode-real')!.classList.toggle('active', m < 0.22);
    document.getElementById('mode-cutaway')!.classList.toggle('active', m >= 0.22 && m <= 0.78);
    document.getElementById('mode-schem')!.classList.toggle('active', m > 0.78);
  }

  public syncTelemetry(nowMs: number, tel: ExperimentTelemetry): void {
    this.activeExperiment?.syncSchematic(this.showSchematicCard);
    this.syncPlayUI(tel.playing);
    this.syncSwitchUI(tel.switchClosed);

    if (nowMs - this.lastUiSyncMs < 65 && tel.activeStage === this.lastStage) return;
    this.lastUiSyncMs = nowMs;

    for (let i = 0; i < 3; i++) {
      const pill = tel.pills[i];
      if (pill.text !== this.lastPillTexts[i]) {
        this.lastPillTexts[i] = pill.text;
        this.elTextPills[i].textContent = pill.text;
        this.elDotPills[i].className = `status-dot${pill.dotClass ? ' ' + pill.dotClass : ''}`;
      }
    }

    if (tel.activeStage !== this.lastStage) {
      this.lastStage = tel.activeStage;
      const stages = this.activeExperiment?.meta.stages ?? [];
      for (let i = 0; i < this.elStageItems.length; i++) {
        const el = this.elStageItems[i];
        const spec = stages[i];
        el.classList.remove('active', 'active-strike');
        if (spec && spec.index === tel.activeStage && tel.faultMode === 'none') {
          el.classList.add(spec.isHighlightStrike ? 'active-strike' : 'active');
        }
      }
    }

    const cap = this.stepNotice && nowMs < this.stepNoticeUntilMs ? this.stepNotice : tel.caption;
    if (cap !== this.lastCaption) {
      this.lastCaption = cap;
      this.elCaption.textContent = cap;
    }
  }
}
