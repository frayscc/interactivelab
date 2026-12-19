import { SoundPlayer } from './music';
import type { AcousticPhysics } from './physics';

/** For a microphone the audible signal is the simulated incident sound. */
export class AcousticAudio extends SoundPlayer {
  follow(p: AcousticPhysics) {
    return this.sync(p.source, p.time, p.simSpeed, p.sound && p.playing ? p.amplitude : 0);
  }
}
