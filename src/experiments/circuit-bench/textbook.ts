import { pairs, type Circuit } from './physics';

const ink = '#283b50',
  red = '#bf3327',
  blue = '#1563ac',
  muted = '#596c81',
  amber = '#aa5805';
const path = (d: string, c = ink, w = 2.2) => `<path stroke="${c}" stroke-width="${w}" d="${d}"/>`;
const circle = (x: number, y: number, r: number, c = ink, fill = 'white', w = 2.2) =>
  `<circle cx="${x}" cy="${y}" r="${r}" stroke="${c}" fill="${fill}" stroke-width="${w}"/>`;
const dot = (x: number, y: number, c = ink) => circle(x, y, 3.25, c, c, 0);
const label = (x: number, y: number, t: string, c = ink, size = 13) =>
  `<text x="${x}" y="${y}" fill="${c}" font-size="${size}">${t}</text>`;

function blade(x: number, y: number, name: string, closed: boolean, fromRight = false) {
  const start = x + (fromRight ? 18 : -18);
  const end = closed ? 2 * x - start : x + (fromRight ? -13 : 13);
  return (
    path(`M${x - 17} ${y}h34`, 'white', 5) +
    path(`M${start} ${y}L${end} ${closed ? y : y - 18}`, ink, 2.8) +
    circle(x - 18, y, 2.8) +
    circle(x + 18, y, 2.8) +
    label(x, y + 17, name)
  );
}

function meter(p: Circuit, m: 'A' | 'V', x: number, y: number, vertical = false) {
  const reversed = p.meterLesson && p.reverse;
  const sign = (side: number) => {
    const positive = reversed ? side > 0 : side < 0;
    return label(
      vertical ? x - 12 : x + side * 22,
      vertical ? y + side * 21 : y - 12,
      positive ? '+' : '−',
      positive ? red : blue,
      15,
    );
  };
  return circle(x, y, 15, blue, '#f8fcff') + label(x, y, m, blue, 17) + sign(-1) + sign(1);
}

function load(p: Circuit, index: 1 | 2, x: number, y: number, vertical = false) {
  const kind = index === 1 ? p.load : 'lamp';
  const key = index === 1 ? 'load' : 'lamp2';
  const current = Math.abs(p.result.current[key]);
  const on = current > 1e-4;
  const pole = (s: string) => (vertical ? label(x - 26, y, s) : label(x, y + 26, s));
  if (kind === 'lamp') {
    // Match the kit's brightness trend, including the dim rheostat start.
    const watts = index === 1 ? p.lamp.volts * p.lamp.amps : 3 * (p.variant === 1 ? 0.15 : 0.25);
    const power = (current * Math.abs(p.result.drop[key])) / watts;
    const colour = power > 0.04 ? amber : ink;
    const fill = `hsl(40 100% ${100 - 28 * Math.sqrt(Math.min(1.55, power))}%)`;
    return (
      circle(x, y, 13, colour, fill) +
      path(`M${x - 9} ${y - 9}l18 18m0 -18l-18 18`, colour) +
      pole(!p.dual ? 'L' : index === 1 ? 'L₁' : 'L₂')
    );
  }
  if (kind === 'motor')
    return circle(x, y, 15, on ? amber : ink) + label(x, y, 'M', on ? amber : ink, 17) + pole('电动机');
  if (kind === 'buzzer')
    return path(`M${x - 16} ${y}a16 16 0 0 1 32 0h-32m-1 5h34`, on ? amber : ink) + pole('蜂鸣器');
  const r = vertical ? `M${x - 7} ${y - 19}h14v38h-14Z` : `M${x - 22} ${y - 8}h44v16h-44Z`;
  return `<g fill="white">${path(r)}</g>` + pole(kind === 'sample' ? 'R' : 'Rₓ');
}

/** A, B are the ends of the wire, C and D connect to the slider bar.
 * Both leads are routed around the outside of the four terminals, even
 * for the same-side cases AC and BD. The amber part is the selected length.
 */
function regulator(p: Circuit) {
  const [input, output] = pairs[p.pair];
  const pos = 70 + 85 * p.slide;
  if (p.graphite)
    return (
      path('M24 30V119H70M70 111H155V127H70Z') +
      `<rect x="70" y="112.5" width="${pos - 70}" height="13" fill="#ffd789"/>` +
      path(`M194 83H${pos}V109m-4 -7l4 7 4 -7`, blue, 2.4) +
      dot(pos, 83, blue) +
      label(107, 154, '铅笔芯　' + p.effective.toFixed(1) + ' Ω', amber) +
      path('M194 83H318V174H270V83M318 174H340V30') +
      dot(270, 83) +
      dot(318, 174) +
      meter(p, 'A', 226, 83) +
      meter(p, 'V', 318, 129, true) +
      load(p, 1, 270, 129, true)
    );
  const left = input === 'A' ? 70 : input === 'B' ? pos : 155;
  const right = output === 'B' || input === 'B' ? 155 : input === 'A' ? pos : 155;
  const incoming = input === 'C' ? 'M24 83H55' : input === 'A' ? 'M24 119H55' : 'M24 149H182V119H168';
  const outgoing =
    output === 'D' ? 'M168 83H194' : output === 'B' ? 'M168 119H194V83' : 'M55 83H36V55H194V83';
  const tag = (x: number, y: number, name: string) => {
    const selected = input === name || output === name;
    return (
      circle(x, y, 3.1, selected ? blue : ink, selected ? blue : 'white', 1.8) +
      label(x + (x === 55 ? -7 : 7), y + (y === 83 ? -14 : 14), name, selected ? blue : muted)
    );
  };
  return (
    path(`M24 30V${input === 'C' ? 83 : input === 'A' ? 119 : 149}${incoming}${outgoing}`) +
    path('M55 83H168M55 119H70M155 119H168M70 111H155V127H70Z') +
    `<rect x="${left}" y="112.5" width="${right - left}" height="13" fill="#ffd789"/>` +
    path(`M${pos} 83V109m-4 -7l4 7 4 -7`, blue, 2.4) +
    dot(pos, 83, blue) +
    tag(55, 83, 'C') +
    tag(168, 83, 'D') +
    tag(55, 119, 'A') +
    tag(168, 119, 'B') +
    label(107, 168, pairs[p.pair] + '　' + p.effective.toFixed(1) + ' Ω', amber) +
    path('M194 83H318V174H270V83M318 174H340V30') +
    dot(270, 83) +
    dot(318, 174) +
    meter(p, 'A', 226, 83) +
    meter(p, 'V', 318, 129, true) +
    load(p, 1, 270, 129, true)
  );
}

// A voltage measurement forms a separate branch. The junctions remain
// visible at both ends and stay on the measured element when changing taps.
function across(p: Circuit, x1: number, x2: number, from: number, y: number) {
  return (
    path(`M${x1} ${from}V${y}H${x2}V${from}`) +
    dot(x1, from) +
    dot(x2, from) +
    meter(p, 'V', (x1 + x2) / 2, y)
  );
}

function measuring(p: Circuit, position: number, x: number, y: number) {
  if (p.id !== 'current-law') return '';
  const selected = p.point === position;
  return (
    (selected ? meter(p, 'A', x, y) : dot(x, y)) +
    label(x, y + (selected ? 25 : 16), 'ABC'[position], selected ? blue : muted)
  );
}

function parallel(p: Circuit) {
  // Reserve the row next to a particular lamp for a voltmeter across it.
  const lower = p.hasV && p.point === 1;
  const y1 = !p.hasV ? 87 : lower ? 71 : 110,
    y2 = !p.hasV ? 151 : lower ? 119 : 158;
  const middle = (y1 + y2) / 2;
  const a = p.hasA ? 125 : 76,
    b = 303;
  const x = p.hasV ? 188 : 248;
  let drawing =
    path(`M24 30V${middle}H${a}V${y1}H${b}V${y2}H${a}V${middle}M${b} ${middle}H340V30`) +
    dot(a, middle) +
    dot(b, middle) +
    measuring(p, 0, 71, middle);
  for (const i of [1, 2] as const) {
    const y = i === 1 ? y1 : y2;
    const sx = p.branches ? 142 : 174;
    if (p.branches) drawing += blade(sx, y, i === 1 ? 'S₁' : 'S₂', p.sides[i - 1] && !p.sideAngles[i - 1]);
    drawing += measuring(p, i, sx, y) + load(p, i, x, y);
    if (p.hasV && p.point === i - 1) drawing += across(p, x - 62, x + 62, y, i === 1 ? 66 : 172);
  }
  return drawing;
}

function series(p: Circuit, bypass: boolean) {
  // The source feeds L₂ first in the physical preset, then L₁.
  const y = p.hasV && p.point < 2 ? 108 : 119;
  const x1 = p.dual ? 248 : p.hasA ? 231 : 180;
  let drawing = path(`M24 30V${y}H340V30`);
  if (p.dual) {
    if (p.branches) {
      drawing +=
        blade(66, y, 'S₂', p.sides[1] && !p.sideAngles[1]) +
        blade(193, y, 'S₁', p.sides[0] && !p.sideAngles[0]);
    }
    drawing +=
      measuring(p, 0, 57, y) + measuring(p, 1, 181, y) + measuring(p, 2, 306, y) + load(p, 2, 117, y);
  } else if (p.hasA) drawing += meter(p, 'A', 108, y);
  drawing += load(p, 1, x1, y);
  if (p.hasV && (p.point === 0 || (p.law && p.point === 1))) {
    const x = p.point === 0 ? x1 : 117;
    drawing += across(p, x - 48, x + 48, y, 170);
  }
  if (bypass)
    drawing +=
      path(`M${x1 - 51} ${y}V167H${x1 + 51}V${y}`, red, 2.8) + dot(x1 - 51, y, red) + dot(x1 + 51, y, red);
  return drawing;
}

function annotation(p: Circuit, open: boolean, shunt: boolean, short: boolean) {
  const warn = p.result.short
    ? '短路保护已切断电流'
    : short
      ? '电源短路接线，禁止合闸'
      : open
        ? '干路断路'
        : shunt
          ? p.dual
            ? 'L₁ 被短接'
            : '用电器被短接'
          : p.backwards
            ? '指针反偏，请断开开关'
            : p.overload
              ? '超量程，请断开开关'
              : '';
  const reading = (unit: 'A' | 'V') => {
    const a = unit === 'A',
      range = a ? p.aRange : p.vRange;
    const val = a ? p.a : p.v;
    const n = Math.abs(val) < 1e-5 ? 0 : val;
    return n.toFixed(a ? 3 : 2) + ' ' + unit + '  /  ' + range + ' ' + unit;
  };
  if (warn && !(open && (p.hasA || p.hasV) && !p.regulator)) return label(180, 209, warn, red, 14);
  if (p.regulator) return label(94, 209, reading('A'), blue, 13) + label(266, 209, reading('V'), blue, 13);
  if (p.hasA || p.hasV) {
    const caption =
      p.id === 'resistance-factors'
        ? p.sample.material + '样线'
        : p.law
          ? (p.parallel ? '并联' : '串联') + ' · 测 ' + p.pointLabel
          : p.hasA
            ? '串联测电流'
            : '并联测' + p.pointLabel + '电压';
    return (
      label(88, 209, warn || caption, warn ? red : muted) +
      label(258, 209, reading(p.hasA ? 'A' : 'V'), blue, 14)
    );
  }
  const state = p.energised ? '通路' : '断路';
  const name = p.dual ? (p.parallel ? '并联' : '串联') : p.load === 'motor' ? '电动机' : '蜂鸣器';
  return label(
    180,
    209,
    name + '　·　' + state + '　·　' + Math.abs(p.result.current.S ?? 0).toFixed(3) + ' A',
    ink,
    14,
  );
}

/** Textbook arrangements for the kit's presets. Editable student wiring
 * uses the terminal-for-terminal layout instead. No independent solver. */
export function textbook(p: Circuit): string {
  const has = (a: string, b: string) => p.wires.some((w) => w.includes(a) && w.includes(b));
  const open = !has('P', 'SI'),
    bypass = has('R1', 'L1'),
    short = has('SO', 'N');
  const count = p.third ? 3 : 2;
  const first = 190 - (count - 2) * 11,
    last = first + 22 * (count - 1) + 8;
  let art = path(`M24 30H58M94 30H${open ? 122 : first}M${last} 30H340`);
  if (open)
    art +=
      path(`M144 30H${first}`) +
      circle(122, 30, 3, red) +
      circle(144, 30, 3, red) +
      label(133, 46, '断', red);
  art += blade(76, 30, 'S', p.switchClosed && p.angle === 0, true);
  for (let i = 0; i < count; i++) {
    const x = first + 22 * i;
    art += path(`M${x} 16V44`, red, 2.5) + path(`M${x + 8} 23V37`, blue, 3.8);
    if (i + 1 < count) art += path(`M${x + 8} 30h14`);
  }
  art +=
    label(first - 16, 14, '+', red, 16) +
    label(last + 16, 14, '−', blue, 16) +
    label(205, 7, p.supply + ' V', ink, 12);
  if (p.hasV && !p.regulator) {
    const source = p.meterLesson ? p.point === 1 : p.point === 2;
    if (source || p.point === 3) art += across(p, source ? 163 : 205, 287, 30, 70);
  }
  if (short) art += path('M24 74H340', red, 2.8) + dot(24, 74, red) + dot(340, 74, red);
  art += p.regulator ? regulator(p) : p.parallel && p.dual ? parallel(p) : series(p, bypass);
  return (
    '<g data-textbook="true" fill="none" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui,sans-serif" font-weight="550" dominant-baseline="central" text-anchor="middle">' +
    art +
    path('M16 193H344', '#dce3ea', 1) +
    annotation(p, open, bypass, short) +
    '</g>'
  );
}
