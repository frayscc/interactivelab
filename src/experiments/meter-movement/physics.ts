/** Example DC movement. The bench uses the ideal-meter approximation.
 * Terminal readings come from the bench solve, never from the lagging pointer.
 * R₁ and R₂ are the two pieces of a tapped (Ayrton) shunt in the ammeter.
 * The high tap puts R₂ in series with the movement, keeping G shunted even
 * when neither tap is connected. In voltage mode both resistors are series.
 */
export type MeterKind = 'A' | 'V';
const Rg = 100;
const Ig = 0.001;
const totalShunt = (Rg * Ig) / (0.6 - Ig);
const shunt1 = (totalShunt * 0.6) / 3;
const shunt2 = totalShunt - shunt1;
const multiplier1 = 3 / Ig - Rg;
const multiplier2 = (15 - 3) / Ig;

export function network(kind: MeterKind, value: number, range: number) {
  const high = range === (kind === 'A' ? 3 : 15);
  if (!high && range !== (kind === 'A' ? 0.6 : 3)) throw Error('无效电表量程');
  const series = kind === 'A' ? (high ? shunt2 : 0) : multiplier1 + (high ? multiplier2 : 0);
  const shunt = kind === 'A' ? (high ? shunt1 : totalShunt) : Infinity;
  const coil = kind === 'A' ? (value * shunt) / (shunt + Rg + series) : value / (Rg + series);
  return {
    kind,
    value,
    range,
    high,
    series,
    shunt,
    coil,
    coilVoltage: coil * Rg,
    extraVoltage: coil * series,
    bypass: kind === 'A' ? value - coil : 0,
    fraction: coil / Ig,
    reversed: value < -1e-5,
    overload: value > range + 1e-5,
  };
}
export type Reading = ReturnType<typeof network>;

export function movementAngle(fraction: number) {
  return ((46 - 92 * Math.min(1.04, Math.max(-0.04, fraction))) * Math.PI) / 180;
}

export function caption(r: Reading, deflection: number) {
  if (r.reversed) return '电流反向，动圈所受力矩反向，指针压向零刻度左侧。断开开关，调换接线。';
  if (r.overload) return '流过动圈的电流超过满偏电流。请断开开关，检查量程和接线。';
  if (Math.abs(r.fraction) < 1e-5) {
    if (Math.abs(deflection) > 0.001) return '电流消失，游丝带动指针回零，阻尼让摆动逐渐减弱。';
    return r.kind === 'A'
      ? '电流表把小电阻与表头支路并联。合闸后，观察分流、动圈和指针。'
      : '电压表把大电阻与表头串联。合闸后，观察分压、动圈和指针。';
  }
  if (Math.abs(r.fraction - deflection) > 0.012)
    return '通电线圈两边受力方向相反，动圈带动指针偏转，游丝逐渐扭转。';
  return (
    (r.kind === 'A' ? '大部分电流经分流电阻流过' : '串联电阻分担大部分电压') +
    '。动圈电流约 ' +
    (r.coil * 1000).toFixed(3) +
    ' mA，磁力矩与游丝的回复力矩平衡。'
  );
}
