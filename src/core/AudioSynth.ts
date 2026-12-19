// Keep the browser's playback permission and a single output across experiment
// changes. Each instrument owns its gain, so disposing it silences its voices.
let output: { ctx: AudioContext; compressor: DynamicsCompressorNode } | undefined;

function getOutput() {
  if (output && output.ctx.state !== 'closed') return output;
  const AudioCtx = window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.connect(ctx.destination);
  return output = { ctx, compressor };
}

export class AudioSynthBase {
  protected ctx: AudioContext | null = null;
  protected masterGain: GainNode | null = null;
  private audible = true;

  public get enabled(): boolean {
    return this.audible;
  }

  public set enabled(value: boolean) {
    this.audible = value;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(value ? 0.42 : 0, this.ctx.currentTime, 0.005);
    }
  }

  public unlock(): void {
    if (!this.enabled || this.ctx?.state === 'running') return;
    try {
      const bus = getOutput();
      if (!bus) return;
      if (this.ctx !== bus.ctx) {
        this.ctx = bus.ctx;
        this.masterGain = bus.ctx.createGain();
        this.masterGain.gain.value = 0.42;
        this.masterGain.connect(bus.compressor);
      }
      // A policy-blocked resume may remain pending until a trusted gesture.
      // Never delay mounting, queue past strikes or assume it has succeeded.
      if (bus.ctx.state !== 'running') void bus.ctx.resume().catch(() => {});
    } catch {
      // Some browsers deny context creation itself. Retry on the next input.
    }
  }

  public getPitchMultiplier(speed: number): number {
    return Math.pow(Math.max(0.05, speed), 0.66);
  }

  public playContactTick(isSpark: boolean, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isSpark ? 'sawtooth' : 'triangle';
    const base = isSpark ? 2600 : 1150;
    osc.frequency.setValueAtTime(base * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.35 * pitchMult, now + 0.025);
    gain.gain.setValueAtTime(isSpark ? 0.042 : 0.052, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (isSpark ? 0.022 : 0.03));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public dispose(): void {
    this.masterGain?.disconnect();
    this.ctx = null;
    this.masterGain = null;
  }
}
