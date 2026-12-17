import {
  BellPhysics,
  STAGE_METADATA,
  type BellPhysicsSnapshot,
  type PhysicsStageIndex,
} from '../physics/BellPhysics';
import {
  FAULT_DEFINITIONS,
  type ComponentId,
  type FaultModeId,
} from '../physics/CircuitTopology';
import { BellAudio } from '../physics/BellAudio';
import type { BellSceneEngine, PipTargetKey } from '../rendering/BellSceneEngine';
import type { CameraDirector, CameraPresetKey } from '../interaction/CameraDirector';
import type { LabelProjector } from './LabelProjector';
import type { SchematicPanel } from './SchematicPanel';

/**
 * V4 UI & Application State Coordinator.
 * - Strictly separates switch / mechanical contact / circuit loop / magnetism telemetry.
 * - Zero state conflicts across Play/Pause/Step/Reset/Slow-Mo/Keyboard shortcuts.
 * - Coordinates bidirectional 3D <-> 2D Schematic highlighting & camera focus.
 * - Drives Screw/Air-Gap micro-adjustment & Fault Inquiry experiments.
 */
export class AppController {
  public showCurrent = true;
  public showMagnet = true;
  public showLabels = true;
  public showPip = false;
  public showSchematicCard = false;
  public presentationMode = false;

  private morphTarget = 0;
  private morphAnimating = false;
  private lastUiSyncMs = 0;
  private stepNotice: string | null = null;
  private stepNoticeUntilMs = 0;

  // Dirty-checked DOM state caches
  private lastContactText = '';
  private lastCurText = '';
  private lastMagText = '';
  private lastStage: PhysicsStageIndex | -2 = -2;
  private lastCaption = '';

  // Element handles
  private elDotContact = document.getElementById('status-dot-contact')!;
  private elTextContact = document.getElementById('status-text-contact')!;
  private elDotCur = document.getElementById('status-dot-cur')!;
  private elTextCur = document.getElementById('status-text-cur')!;
  private elDotMag = document.getElementById('status-dot-mag')!;
  private elTextMag = document.getElementById('status-text-mag')!;
  private elCaption = document.getElementById('stage-caption')!;
  private elStageItems = [0, 1, 2, 3, 4].map(i => document.getElementById(`stage-${i}`)!);
  private elBtnSwitch = document.getElementById('btn-switch')!;
  private elSwitchLabel = document.getElementById('switch-label')!;
  private elPlayLabel = document.getElementById('play-label')!;
  private elPlayIcon = document.getElementById('icon-play-pause')!;
  private elSliderSpeed = document.getElementById('slider-speed') as HTMLInputElement;
  private elValSpeed = document.getElementById('val-speed')!;
  private elPitchReadout = document.getElementById('pitch-readout')!;
  private elSliderMorph = document.getElementById('slider-morph') as HTMLInputElement;
  private elValMorph = document.getElementById('val-morph')!;
  private elSliderScrew = document.getElementById('slider-screw') as HTMLInputElement;
  private elValScrew = document.getElementById('val-screw')!;
  private elSliderRheostat = document.getElementById('slider-rheostat') as HTMLInputElement;
  private elValRheostat = document.getElementById('val-rheostat')!;
  private elSliderAirGap = document.getElementById('slider-airgap') as HTMLInputElement;
  private elValAirGap = document.getElementById('val-airgap')!;
  private elSelectFault = document.getElementById('select-fault') as HTMLSelectElement;
  private elFaultNote = document.getElementById('fault-note')!;
  private elTray = document.getElementById('secondary-tray')!;
  private elBtnTray = document.getElementById('btn-tray')!;
  private elPipFrame = document.getElementById('pip-frame')!;
  private elSchemCard = document.getElementById('schematic-card')!;
  private elBtnSchemPanel = document.getElementById('btn-schematic-panel')!;

  private engine: BellSceneEngine;
  private physics: BellPhysics;
  private audio: BellAudio;
  private director: CameraDirector;
  private labels: LabelProjector;
  private schematic: SchematicPanel;

  constructor(
    engine: BellSceneEngine,
    physics: BellPhysics,
    audio: BellAudio,
    director: CameraDirector,
    labels: LabelProjector,
    schematic: SchematicPanel
  ) {
    this.engine = engine;
    this.physics = physics;
    this.audio = audio;
    this.director = director;
    this.labels = labels;
    this.schematic = schematic;

    this.bindEvents();
    this.syncSpeedUI(this.physics.simSpeed);
    this.syncPlayUI();
    this.syncSwitchUI();
    this.syncExperimentUI();
  }

  private bindEvents(): void {
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });

    // Top Segmented Control (Physical / Cutaway / 3D Schematic)
    document.getElementById('mode-real')!.addEventListener('click', () => this.animateMorphTo(0));
    document.getElementById('mode-cutaway')!.addEventListener('click', () => this.animateMorphTo(0.52));
    document.getElementById('mode-schem')!.addEventListener('click', () => this.animateMorphTo(1));

    // Linked 2D Schematic Panel Toggle
    this.elBtnSchemPanel.addEventListener('click', () => this.toggleSchematicCard());
    document.getElementById('btn-close-schem')?.addEventListener('click', () => this.toggleSchematicCard(false));

    // Continuous Morph Slider
    this.elSliderMorph.addEventListener('input', () => {
      this.morphAnimating = false;
      const v = parseFloat(this.elSliderMorph.value);
      this.engine.setMorph(v);
      this.syncMorphUI(v);
    });

    // Sliding Rheostat P Slider (0..20 Ohm -> Ohm's law current & magnetism control!)
    this.elSliderRheostat.addEventListener('input', () => {
      const norm = parseFloat(this.elSliderRheostat.value);
      this.physics.setRheostatNorm(norm);
      this.syncExperimentUI();
      this.engine.requestRender(8);
    });

    // P2.6 Screw Position & Air-Gap Interactive Sliders
    this.elSliderScrew.addEventListener('input', () => {
      const mm = parseFloat(this.elSliderScrew.value);
      this.physics.setScrewOffsetMm(mm);
      this.syncExperimentUI();
      this.engine.requestRender(6);
    });
    this.elSliderAirGap.addEventListener('input', () => {
      const mm = parseFloat(this.elSliderAirGap.value);
      this.physics.setAirGapOffsetMm(mm);
      this.syncExperimentUI();
      this.engine.requestRender(6);
    });

    // P2.7 Fault Inquiry Selector
    this.elSelectFault.addEventListener('change', () => {
      const mode = this.elSelectFault.value as FaultModeId;
      this.physics.setFaultMode(mode);
      this.syncExperimentUI();
      this.syncPlayUI();
      this.engine.requestRender(8);
    });

    // Camera Presets
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cam as CameraPresetKey;
        this.director.flyTo(key);
        this.setActiveCameraBtn(key);
      });
    });

    // Classroom Presentation Mode (16:9 Fullscreen)
    document.getElementById('btn-present')!.addEventListener('click', () => this.togglePresentationMode());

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
        this.audio.unlock();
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

    // Auxiliary Overlay Toggles
    document.getElementById('toggle-current')!.addEventListener('click', e => {
      this.showCurrent = !this.showCurrent;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showCurrent);
      this.engine.requestRender(3);
    });

    document.getElementById('toggle-magnet')!.addEventListener('click', e => {
      this.showMagnet = !this.showMagnet;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showMagnet);
      this.engine.requestRender(3);
    });

    document.getElementById('toggle-labels')!.addEventListener('click', e => {
      this.showLabels = !this.showLabels;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showLabels);
      this.engine.requestRender(2);
    });

    document.getElementById('toggle-audio')!.addEventListener('click', e => {
      this.audio.unlock();
      this.audio.enabled = !this.audio.enabled;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.audio.enabled);
    });

    document.getElementById('toggle-pip')!.addEventListener('click', e => {
      this.showPip = !this.showPip;
      (e.currentTarget as HTMLElement).classList.toggle('active', this.showPip);
      this.elPipFrame.classList.toggle('hidden', !this.showPip);
      this.engine.setPipEnabled(this.showPip);
      requestAnimationFrame(() => this.labels.invalidateLayoutCache());
    });

    // PIP Target Tabs
    document.querySelectorAll<HTMLButtonElement>('[data-pip]').forEach(tab => {
      tab.addEventListener('click', () => {
        const key = tab.dataset.pip as PipTargetKey;
        const info = this.engine.setPipTarget(key);
        document.getElementById('pip-target-name')!.textContent = info.name;
        document.getElementById('pip-zoom-badge')!.textContent = info.zoom;
        document.querySelectorAll('[data-pip]').forEach(t => t.classList.toggle('active', t === tab));
      });
    });

    // Unified Keyboard Shortcuts (always invoke exact same handlers -> zero UI/state drift!)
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
      } else if (e.key === '1') {
        this.director.flyTo('overview'); this.setActiveCameraBtn('overview');
      } else if (e.key === '2') {
        this.director.flyTo('battery'); this.setActiveCameraBtn('battery');
      } else if (e.key === '3') {
        this.director.flyTo('rheostat'); this.setActiveCameraBtn('rheostat');
      } else if (e.key === '4') {
        this.director.flyTo('contact'); this.setActiveCameraBtn('contact');
      } else if (e.key === '5') {
        this.director.flyTo('magnet'); this.setActiveCameraBtn('magnet');
      } else if (e.key === '6') {
        this.director.flyTo('hammer'); this.setActiveCameraBtn('hammer');
      }
    });
  }

  public togglePlay(): void {
    this.audio.unlock();
    this.physics.setPlaying(!this.physics.playing);
    this.syncPlayUI();
    this.engine.requestRender(4);
  }

  public triggerSingleStep(): void {
    this.audio.unlock();
    this.physics.stepToNextStage();
    this.syncSwitchUI();
    this.syncPlayUI();
    this.engine.requestRender(8);
  }

  public triggerFullReset(): void {
    this.physics.setFaultMode('none');
    this.physics.setRheostatNorm(0);
    this.physics.setScrewOffsetMm(0);
    this.physics.setAirGapOffsetMm(0);
    this.physics.setSwitch(true);
    this.physics.reset();
    this.stepNotice = null;
    this.selectComponent(null);
    this.syncExperimentUI();
    this.syncSwitchUI();
    this.syncPlayUI();
    this.director.flyTo('overview');
    this.setActiveCameraBtn('overview');
    this.engine.requestRender(8);
  }

  public toggleSwitch(): void {
    this.audio.unlock();
    this.physics.setSwitch(!this.physics.switchClosed);
    this.audio.playContactTick(false, Math.max(0.4, this.physics.simSpeed));
    this.syncSwitchUI();
    this.engine.requestRender(12);
  }

  public toggleSchematicCard(force?: boolean): void {
    this.showSchematicCard = force !== undefined ? force : !this.showSchematicCard;
    this.elSchemCard.classList.toggle('hidden', !this.showSchematicCard);
    this.elBtnSchemPanel.classList.toggle('active', this.showSchematicCard);
    if (this.showSchematicCard) {
      this.schematic.sync(this.physics.getSnapshot());
    }
    requestAnimationFrame(() => this.labels.invalidateLayoutCache());
  }

  public selectComponent(id: ComponentId | null, focusCamera = false): void {
    this.engine.setHighlightedComponent(id, true);
    this.schematic.setHighlightedComponent(id);
    this.labels.setHighlightedComponent(id);
    if (id && focusCamera) {
      this.director.focusComponent(id);
      this.setActiveCameraBtn(null);
    }
  }

  public hoverComponent(id: ComponentId | null): void {
    this.engine.setHighlightedComponent(id, false);
    this.labels.setHighlightedComponent(id);
    if (id) this.schematic.setHighlightedComponent(id);
  }

  public showStepBlockedNotice(reason: string): void {
    this.stepNotice = `单步演示已暂停：${reason}`;
    this.stepNoticeUntilMs = performance.now() + 4500;
    this.lastCaption = '';
    this.syncPlayUI();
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

  public setActiveCameraBtn(key: CameraPresetKey | null): void {
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.cam === key);
    });
  }

  public setSpeed(val: number): void {
    this.physics.setSpeed(val);
    this.audio.updateActivePitch(this.physics.simSpeed);
    this.syncSpeedUI(this.physics.simSpeed);
  }

  public animateMorphTo(target: number): void {
    this.morphTarget = target;
    this.morphAnimating = true;
    this.engine.requestRender(35);
  }

  public updateMorphAnimation(dt: number): boolean {
    if (!this.morphAnimating) return false;
    const cur = this.engine.getMorph();
    const diff = this.morphTarget - cur;
    if (Math.abs(diff) < 0.002) {
      this.engine.setMorph(this.morphTarget);
      this.syncMorphUI(this.morphTarget);
      this.morphAnimating = false;
      return false;
    }
    const next = cur + diff * Math.min(1, dt * 8.0);
    this.engine.setMorph(next);
    this.syncMorphUI(next);
    return true;
  }

  public syncPlayUI(): void {
    const playing = this.physics.playing;
    this.elPlayLabel.textContent = playing ? '暂停' : '开始';
    this.elPlayIcon.innerHTML = playing
      ? '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'
      : '<polygon points="6 4 20 12 6 20 6 4"/>';
  }

  private syncSwitchUI(): void {
    const closed = this.physics.switchClosed;
    this.elBtnSwitch.classList.toggle('off', !closed);
    this.elSwitchLabel.textContent = closed ? '开关 S：闭合' : '开关 S：断开';
  }

  private syncSpeedUI(speed: number): void {
    this.elSliderSpeed.value = speed.toFixed(2);
    this.elValSpeed.textContent = `${speed.toFixed(2)}×`;
    const pitch = this.audio.getPitchMultiplier(speed);
    this.elPitchReadout.textContent =
      speed >= 0.98 ? '音调 1.00× (原声)' : `音调 ${pitch.toFixed(2)}× (慢放变调)`;

    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach(btn => {
      btn.classList.toggle('active', Math.abs(parseFloat(btn.dataset.speed!) - speed) < 0.015);
    });
  }

  private syncExperimentUI(): void {
    const rheoNorm = this.physics.rheostatNorm;
    this.elSliderRheostat.value = rheoNorm.toFixed(2);
    this.elValRheostat.textContent = `${this.physics.getRheostatOhm().toFixed(1)} Ω`;

    const screw = this.physics.getEffectiveScrewOffsetMm();
    const clampedScrew = Math.max(-1.6, Math.min(1.8, screw));
    this.elSliderScrew.value = clampedScrew.toFixed(2);
    this.elValScrew.textContent = `${screw >= 0 ? '+' : ''}${screw.toFixed(2)} mm`;

    const gapOff = this.physics.airGapOffsetMm;
    this.elSliderAirGap.value = gapOff.toFixed(2);
    this.elValAirGap.textContent = `${(4.3 + gapOff).toFixed(2)} mm`;

    this.elSelectFault.value = this.physics.faultMode;
    const fDef = FAULT_DEFINITIONS.find(f => f.id === this.physics.faultMode);
    if (fDef && fDef.id !== 'none') {
      this.elFaultNote.classList.remove('hidden');
      this.elFaultNote.textContent = `现象：${fDef.symptom} 原因：${fDef.cause}`;
    } else {
      this.elFaultNote.classList.add('hidden');
      this.elFaultNote.textContent = '';
    }
  }

  private syncMorphUI(m: number): void {
    this.elSliderMorph.value = m.toFixed(3);
    this.elValMorph.textContent = `${Math.round(m * 100)}%`;

    const realActive = m < 0.22;
    const cutActive = m >= 0.22 && m <= 0.78;
    const schemActive = m > 0.78;
    document.getElementById('mode-real')!.classList.toggle('active', realActive);
    document.getElementById('mode-cutaway')!.classList.toggle('active', cutActive);
    document.getElementById('mode-schem')!.classList.toggle('active', schemActive);
  }

  /** Throttled & dirty-checked telemetry refresh (<= 15 Hz, 0 writes when unchanged) */
  public syncTelemetry(nowMs: number, snap: BellPhysicsSnapshot): void {
    this.schematic.sync(snap);

    if (nowMs - this.lastUiSyncMs < 65 && snap.stage === this.lastStage) return;
    this.lastUiSyncMs = nowMs;

    // 1. Mechanical contact state (strictly separated from switch S!)
    const contactText = snap.mechanicalContactClosed ? '触点闭合' : '触点分离';
    if (contactText !== this.lastContactText) {
      this.lastContactText = contactText;
      this.elTextContact.textContent = contactText;
      this.elDotContact.classList.toggle('on-contact', snap.mechanicalContactClosed);
    }

    // 2. Electrical loop state (strictly from unified CircuitTopology, with live Ohm's Law current!)
    const curText = snap.circuitClosed ? `通路 ${snap.topology.currentAmp.toFixed(2)}A` : '断路';
    if (curText !== this.lastCurText) {
      this.lastCurText = curText;
      this.elTextCur.textContent = curText;
      this.elDotCur.classList.toggle('on-current', snap.circuitClosed);
    }

    // 3. Magnetism state (including inductive decay tail!)
    const hasMag = snap.magnetism > 0.14;
    const magText = hasMag ? '左N右S' : '无磁性';
    if (magText !== this.lastMagText) {
      this.lastMagText = magText;
      this.elTextMag.textContent = magText;
      this.elDotMag.classList.toggle('on-magnet', hasMag);
    }

    // 4. 5-Stage track & live causal caption
    if (snap.stage !== this.lastStage) {
      this.lastStage = snap.stage;
      for (let i = 0; i < 5; i++) {
        const el = this.elStageItems[i];
        el.classList.remove('active', 'active-strike');
        if (i === snap.stage && snap.faultMode === 'none') {
          el.classList.add(i === 2 ? 'active-strike' : 'active');
        }
      }
    }

    let cap: string;
    if (this.stepNotice && nowMs < this.stepNoticeUntilMs) {
      cap = this.stepNotice;
    } else if (snap.faultMode !== 'none') {
      const fDef = FAULT_DEFINITIONS.find(f => f.id === snap.faultMode);
      cap = fDef ? `【故障探究 · ${fDef.label}】${fDef.symptom}` : snap.topology.statusSummary;
    } else if (snap.stage === -1) {
      cap = '开关 S 已断开：机械触点保持闭合，但总回路断路、无电流与磁性，小锤静止。';
    } else if (snap.mechanicalState === 'latched') {
      cap = '接触螺钉旋入过紧：衔铁到达铃碗时触点仍未分离，电磁铁持续吸合导致无法连续打铃。';
    } else if (!snap.mechanicalContactClosed && snap.theta <= 0.001) {
      cap = '接触螺钉旋出过多：静止状态下触点即处于分离状态，闭合开关后回路仍无法导通。';
    } else {
      cap = STAGE_METADATA[snap.stage].detail;
    }

    if (cap !== this.lastCaption) {
      this.lastCaption = cap;
      this.elCaption.textContent = cap;
    }
  }
}
