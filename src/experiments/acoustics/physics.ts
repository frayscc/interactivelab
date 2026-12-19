import { getWave, type SoundSource } from './music';

export type AudioExperimentId = 'dynamic-microphone' | 'loudspeaker';
export type Fault = 'normal' | 'open' | 'blocked' | 'weak-field';

export class AcousticPhysics {
  readonly microphone: boolean;
  switchClosed = false;
  playing = true;
  simSpeed = 1;
  fault: Fault = 'normal';
  source: SoundSource = 'music';
  loud = true;
  dc = false;
  // Source seconds. All readouts, including past samples on both displays,
  // use the same PCM time coordinate, independent of the display frame rate.
  time = 0;
  transport = 0;

  constructor(id: AudioExperimentId) {
    this.microphone = id === 'dynamic-microphone';
  }

  get wave() {
    return getWave(this.source);
  }
  get sourceLabel() {
    if (this.dc) return '直流';
    if (this.source === 'music') return '音乐';
    return this.source + ' Hz';
  }
  get rateLabel() {
    if (this.dc || this.source === 'music') return this.sourceLabel;
    return +(this.source * this.simSpeed).toFixed(1) + ' Hz';
  }
  get amplitude() {
    return this.loud ? 1 : 0.48;
  }
  get field() {
    return this.fault !== 'weak-field';
  }
  get closed() {
    return this.fault !== 'open';
  }
  get vibrating() {
    return !this.dc && this.displacementPeak > 0;
  }
  get sound() {
    return this.microphone ? this.switchClosed : this.vibrating;
  }
  get running() {
    // A clamped loudspeaker still draws AC. A microphone can be exposed to
    // sound even when a lead is disconnected.
    return this.playing && this.switchClosed && !this.dc;
  }
  get stageIndex() {
    if (!this.vibrating) return -1;
    if (this.running) return 4;
    if (Math.abs(this.velocity) < 0.0001) {
      if (Math.abs(this.displacement) < 0.0001) return -1;
      return this.displacement > 0 ? 1 : 3;
    }
    return this.velocity > 0 ? 0 : 2;
  }

  // Positive x points towards the listener. In this normalized model the
  // speaker displacement follows the drive current. For the microphone
  // the sound imposes displacement; the induced emf is -BL times velocity.
  // Changing playback speed stretches the common time axis for inspection.
  get displacementPeak() {
    if (!this.switchClosed || this.fault === 'blocked') return 0;
    return this.microphone || (this.closed && this.field) ? this.amplitude : 0;
  }
  displacementAt(t: number) {
    return this.displacementPeak * (this.dc ? 1 : this.wave.at(t));
  }
  get displacement() {
    return this.displacementAt(this.time);
  }
  get excursionMm() {
    return (this.microphone ? 0.36 : 0.72) * this.displacement;
  }
  // The nearby speaker continues to emit sound with an immobilized
  // microphone diaphragm, disconnected lead or demagnetized pickup.
  get sourceExcursionMm() {
    return this.microphone && this.switchClosed ? 0.4 * this.amplitude * this.wave.at(this.time) : 0;
  }
  get velocity() {
    return this.dc ? 0 : this.displacementPeak * this.wave.velocityAt(this.time);
  }
  get emf() {
    return this.microphone && this.field ? -this.velocity : 0;
  }
  get current() {
    if (!this.closed) return 0;
    return this.microphone ? this.emf : this.signal;
  }
  get force() {
    return this.field ? this.current : 0;
  }
  // Red relative to black measures the negative of the induced emf along
  // the red-to-black winding. It is measurable even on open circuit.
  signalAt(t: number) {
    if (!this.switchClosed) return 0;
    if (this.microphone) return this.field ? this.displacementPeak * this.wave.velocityAt(t) : 0;
    return this.closed ? this.amplitude * (this.dc ? 1 : this.wave.at(t)) : 0;
  }
  get signal() {
    return this.signalAt(this.time);
  }

  // A triggered sweep keeps a test tone legible while the cursor tracks
  // instantaneous phase. Show a rolling 12 ms of music ending at the cursor.
  get cursor() {
    if (this.dc || this.source === 'music') return 1;
    const cycles = this.time * 220;
    return cycles - Math.floor(cycles);
  }
  trace(u: number, electric: boolean) {
    const t = this.source === 'music' ? this.time + (u - 1) * 0.012 : u / 220;
    if (!electric) return this.displacementAt(t);
    return this.signalAt(t) / (this.microphone ? Math.max(2, this.wave.velocityPeak) : 1);
  }

  // Short-time intensity controls the illustrative air fronts only. The
  // moving assembly always uses instantaneous displacement, never the RMS.
  get intensity() {
    if (!this.sound) return 0;
    const wave = this.wave;
    let sum = 0;
    for (let i = 0; i < 48; i++) sum += wave.at(this.time - i / 4100) ** 2;
    return Math.min(1, Math.sqrt(sum / 24) * this.amplitude);
  }

  toggleSwitch() {
    this.switchClosed = !this.switchClosed;
    if (this.switchClosed) this.playing = true;
    this.time = 0;
  }

  setSpeed(speed: number) {
    if (Number.isFinite(speed)) this.simSpeed = Math.min(2, Math.max(0.05, speed));
  }

  setFault(fault: string) {
    if (fault === 'normal' || fault === 'open' || fault === 'blocked' || fault === 'weak-field')
      this.fault = fault;
  }

  action(id: string) {
    if (id === 'pitch') {
      if (this.dc) this.dc = false;
      else this.source = this.source === 'music' ? 220 : this.source === 220 ? 440 : 'music';
      this.time = 0;
    }
    if (id === 'amplitude') this.loud = !this.loud;
    if (id === 'drive' && !this.microphone) {
      this.dc = !this.dc;
      this.time = 0;
    }
  }

  step(dt: number, audioTime?: number) {
    if (!this.running || !(dt > 0) || !Number.isFinite(dt)) return false;
    // Web Audio is the master clock. With no audio output use independent
    // time lookup on exactly the same fixed sample grid, without integrating
    // a high-frequency oscillator at the render rate.
    const duration = this.wave.duration;
    const next = (audioTime ?? this.time + dt * this.simSpeed) % duration;
    if (!this.microphone) this.transport += (next - this.time + duration) % duration;
    this.time = next;
    return true;
  }

  singleStep() {
    if (!this.switchClosed) this.toggleSwitch();
    this.playing = false;
    if (this.dc || (!this.microphone && !this.closed)) return;
    if (this.source !== 'music') {
      const quarters = this.source * 4;
      this.time = ((Math.floor(this.time * quarters + 1e-7) + 1) / quarters) % this.wave.duration;
      return;
    }
    // Music has no single period. Advance to the next measurable extremum
    // or zero crossing, skipping the silent tail between notes.
    const w = this.wave;
    const dt = 1 / w.sampleRate;
    let t = this.time + dt;
    let x = w.at(t),
      v = w.velocityAt(t);
    for (let n = 0; n < w.samples.length; n++, t += dt) {
      const nextX = w.at(t + dt),
        nextV = w.velocityAt(t + dt);
      const crossing = x * nextX <= 0 && Math.abs(v) > 0.02;
      const turning = v * nextV <= 0 && Math.abs(x) > 0.02;
      if (crossing || turning) {
        // The source interpolates PCM cubically. Refine within the sample
        // so a step at a turning point really gives zero microphone voltage.
        let left = t,
          right = t + dt;
        for (let i = 0; i < 22; i++) {
          const mid = (left + right) / 2;
          if ((crossing ? w.at(mid) * x : w.velocityAt(mid) * v) > 0) left = mid;
          else right = mid;
        }
        this.time = right % w.duration;
        return;
      }
      x = nextX;
      v = nextV;
    }
  }

  reset() {
    this.switchClosed = this.dc = false;
    this.source = 'music';
    this.playing = this.loud = true;
    this.time = 0;
    this.transport = 0;
    this.simSpeed = 1;
    this.fault = 'normal';
  }

  caption() {
    if (!this.switchClosed)
      return this.microphone
        ? '点击小音箱上的红色播放键，观察膜片和线圈。点击「音乐」可切换纯音。'
        : '点击随身听上的红色播放键，听音乐，观察纸盆振动。点击「音乐」可切换纯音。';
    if (this.fault === 'open')
      return this.microphone
        ? '引线断开，膜片仍带着线圈振动。线圈两端有交变电压，断路中没有电流。'
        : '引线断开，音圈中没有电流。磁体还在，纸盆却不再振动。';
    if (this.fault === 'blocked')
      return this.microphone
        ? '声波仍在传播，但膜片被卡住。线圈不切割磁感线，没有感应电压。'
        : '音圈仍通电受力，但纸盆被卡住，不能推动空气发声。';
    if (!this.field)
      return this.microphone
        ? '膜片仍带动线圈振动，但磁体失磁，线圈两端没有感应电压。'
        : '音圈仍有电流，但磁体失磁，音圈失去磁场力，纸盆静止。';
    if (this.dc) return '恒定电流使纸盆偏向一侧。接通瞬间后，纸盆不再往复振动，不能持续发声。';
    if (this.running)
      return this.microphone
        ? '声波带动膜片，线圈在磁场中振动。打开「波形」观察感应电压，单步查看电流方向。'
        : '电流变向时，音圈受力反向，带动纸盆振动发声。切到「音圈剖面」，单步查看受力方向。';
    if (this.microphone) {
      if (Math.abs(this.velocity) < 0.0001) return '此刻线圈速度为零，感应电压也为零。';
      return this.velocity > 0
        ? '声波推动膜片向外运动，线圈切割磁感线，感应电流沿黑端进入线圈、从红端流出。'
        : '膜片带动线圈向内运动，切割方向反转，感应电流从红端进入线圈、从黑端流出。';
    }
    if (Math.abs(this.current) < 0.0001) return '此刻电流为零，音圈所受的磁场力也为零。';
    return this.current > 0
      ? '电流从红端进入音圈，磁场力向外。纸盆随音圈振动，推动空气发声。'
      : '电流从黑端进入音圈，磁场力向内。电流反复换向，纸盆便不断往复振动。';
  }
}
