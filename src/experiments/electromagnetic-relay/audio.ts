import { AudioSynthBase } from '../../core/AudioSynth';

/**
 * Synthesized Mechanical Relay Audio (Web Audio API):
 *  - Crisp metallic armature clack on pull-in (C) and spring release (A)
 *  - Subtle inductive contact tick
 */
export class RelayAudio extends AudioSynthBase {
  public playArmatureClack(contact: 'A' | 'C', velocityNorm: number, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const amp = 0.08 + Math.min(1, velocityNorm) * 0.14;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = contact === 'C' ? 540 : 720;
    osc.frequency.setValueAtTime(baseFreq * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.28 * pitchMult, now + 0.036);

    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.048);

    // Metallic transient click
    this.playContactTick(false, speed);
  }
}
