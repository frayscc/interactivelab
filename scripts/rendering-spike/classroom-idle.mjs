// Vite hook for the electric bell only. Let the solver and the overlay clock
// run normally. Each can request a draw independently of the playback flag.
export function classroomIdle(source) {
  const patches = [
    [
      "  public updatePhysics(dtRealSec: number): boolean {\n    return this.physics.update(dtRealSec);",
      `  private openBellChanged = false;
  private openBellVisuals = false;
  public updatePhysics(dtRealSec: number): boolean {
    const p = this.physics;
    if (!trackOpenBell || p.switchClosed) return p.update(dtRealSec);

    // The solver returns true even when it only integrated an idle substep.
    // Exact before/after values catch the final tiny motion of the knife,
    // contact, gong and fading overlays. Phase alone advances at rest.
    const { switchAngle, theta, bellVib, currentLevel, magnetism, sparkIntensity } = p;
    p.update(dtRealSec);
    this.openBellChanged =
      switchAngle !== p.switchAngle || theta !== p.theta || bellVib !== p.bellVib ||
      currentLevel !== p.currentLevel || magnetism !== p.magnetism ||
      sparkIntensity !== p.sparkIntensity;
    return this.openBellChanged;`,
    ],
    [
      "    return activeSim || overlaysActive || geomChanged;",
      `    if (trackOpenBell && !snap.switchClosed) {
      this.openBellVisuals = this.openBellChanged || overlaysActive || geomChanged;
      return this.openBellVisuals;
    }
    return activeSim || overlaysActive || geomChanged;`,
    ],
    [
      "hasActiveVisuals: snap.playing || snap.isStepping || this.overlays.hasActiveTransients(),",
      `hasActiveVisuals: trackOpenBell && !snap.switchClosed
        ? this.openBellVisuals
        : snap.playing || snap.isStepping || this.overlays.hasActiveTransients(),`,
    ],
  ];
  for (const [from, to] of patches) {
    if (source.split(from).length !== 2)
      throw Error("Unexpected bell rendering hook: " + from);
    source = source.replace(from, to);
  }
  return (
    `import { delivery as bellDelivery } from "/scripts/rendering-spike/delivery.ts";
const trackOpenBell = bellDelivery === "compact" &&
  /^[A-E]$/.test(new URLSearchParams(location.search).get("classroom") ?? "");
` + source
  );
}
