import { AudioSynthBase } from '../../core/AudioSynth';

/**
 * Synthesized Mechanical Apparatus Audio (Web Audio API):
 *  - Single edge-triggered metallic clink when conductor rod reaches an end-stop
 *  - Crisp toggle click for knife switch / polarity flip / magnet flip
 */
export class AmpereForceAudio extends AudioSynthBase {
  public playEndStopClink(velocityNorm: number, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const amp = 0.06 + Math.min(1, velocityNorm) * 0.14;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 860;
    osc.frequency.setValueAtTime(baseFreq * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.36 * pitchMult, now + 0.032);

    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);

    this.playContactTick(false, speed);
  }

  public playFlipThud(speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220 * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(92 * pitchMult, now + 0.055);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.068);
  }
}
