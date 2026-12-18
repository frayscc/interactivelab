/**
 * InteractiveLab Base Web Audio Synthesizer.
 * Provides lazy AudioContext unlocking, DynamicsCompressor mastering,
 * slow-motion pitch scaling, and mechanical switch/contact tick synthesis.
 */
export class AudioSynthBase {
  protected ctx: AudioContext | null = null;
  protected masterGain: GainNode | null = null;
  public enabled = true;
  public unlocked = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.42;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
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
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.masterGain = null;
  }
}
