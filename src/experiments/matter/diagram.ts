import type { MatterPhysics } from './physics';

const header = '<g text-anchor="middle" font-size="13" fill="#233647" font-family="system-ui,sans-serif">';
export function diagram(svg: SVGSVGElement, p: MatterPhysics) {
  const find = (id: string) => svg.querySelector<SVGElement>('[data-id="' + id + '"]')!;
  if (p.kind === 'diffusion') {
    const samples = [
      ['固体', '金 / 铅', '年', 'solid', '#63758c', '#f7c254'],
      ['液体', '清水 / 硫酸铜溶液', '天', 'liquid', '#2169db', '#e8f7ff'],
      ['气体', '空气 / 二氧化氮', '分钟', 'gas', '#af4224', '#fdf8f0'],
    ] as const;
    svg.innerHTML =
      header +
      samples
        .map(
          ([kind, sample, unit, key, dark, light], i) => `
      <g transform="translate(${64 + i * 116},0)">
        <text y="17" font-weight="600">${kind}</text>
        <text y="39" font-size="12">${sample}</text>
        <rect x="-30" y="49" width="60" height="104" fill="${light}" stroke="#8192ab"/>
        <g data-id="${key}" fill="${dark}">${Array.from(
          { length: 52 },
          (_, j) => '<rect x="-29.5" y="' + (49.3 + j * 2) + '" width="59" height="2.3"/>',
        ).join('')}</g>
        <path d="M-35 101h70" stroke="#334660" stroke-dasharray="3,3"/>
        <text y="176" font-weight="500">约以${unit}计</text>
      </g>`,
        )
        .join('') +
      '<path d="M12 190h336" stroke="#d8dee3"/><text x="180" y="213" fill="#276498">时间分别加速 · 固体界面放大示意</text></g>';
    const sections = samples.map((s) => ({ medium: s[3], rows: find(s[3]).children }));
    return () => {
      for (const { medium, rows } of sections)
        for (let i = 0; i < 52; i++)
          rows[i].setAttribute('opacity', p.concentration(1 - (i + 0.5) / 26, medium).toFixed(3));
    };
  }
  if (p.kind === 'lead-cohesion') {
    const dots = (c: string) =>
      Array.from(
        { length: 34 },
        (_, i) =>
          '<circle fill="' +
          c +
          '" cx="' +
          (24 + (i % 17) * 10) +
          '" cy="' +
          Math.floor(i / 17) * 10 +
          '" r="4.5"/>',
      ).join('');
    svg.innerHTML =
      header +
      `
      <text x="180" y="19" font-weight="600">铅柱接触面 · 放大示意</text>
      <rect x="18" y="33" width="172" height="19" rx="3" fill="#faccc6"/>
      <g transform="translate(0 57)">${dots('#cc6150')}</g>
      <g data-id="debris" fill="#716859"><path d="M20 71l17 8 17-8 21 7 24-7 19 8 32-8 17 9 19-9"/></g>
      <g data-id="lower">${dots('#437bc1')}
        <rect x="18" y="15" width="172" height="19" rx="3" fill="#bddefc"/>
        <path d="M104 34v10q0 10 9 9t8-10" fill="none" stroke="#546678" stroke-width="4"/>
      </g>
      <g data-id="mass"><path d="M25 0v-7q10-7 20 0v7" stroke="#364a59" stroke-width="3" fill="none"/>
        <rect x="0" y="0" width="70" height="25" rx="4" fill="#364a59"/>
        <text x="35" y="17" fill="white">250 g</text></g>
      <path data-id="lap" stroke="#656c78" stroke-width="12"/>
      <text x="270" y="68">上柱</text><text x="270" y="118">下柱</text>
      <path d="M12 189h336" stroke="#d8dee3"/>
      <text data-id="answer" x="180" y="214" fill="#276498"/>
    </g>`;
    const lower = find('lower'),
      mass = find('mass'),
      lap = find('lap'),
      debris = find('debris'),
      answer = find('answer');
    return () => {
      lower.setAttribute(
        'transform',
        'translate(0 ' + (110 - (33 * p.slugLift) / 9 + (p.fault === 'dirty' ? 4 : 0)) + ')',
      );
      debris.setAttribute('opacity', String(1 - p.polish));
      lap.setAttribute('d', 'M' + (-208 + p.lap * 4) + ' 89h202');
      mass.setAttribute(
        'transform',
        'translate(' + (239 - (162 * p.massTravel) / 87) + ' ' + (130 + p.massDrop) + ')',
      );
      answer.textContent = p.loaded
        ? '挂重后仍结合 · 粒子间存在引力'
        : p.bonded
          ? '紧压后有效接触面积增大'
          : p.fault === 'dirty'
            ? '表面粗糙，无法充分接近'
            : '打磨后，压紧两柱';
    };
  }
  svg.innerHTML =
    header +
    `
    <text x="180" y="19" font-weight="600">拉离水面 · 测力计读数</text>
    <path d="M28 131v47h148v-47" fill="none" stroke="#72818d" stroke-width="3"/>
    <path data-id="water" fill="#7dcaf4" d="M30 145h144v31H30z"/>
    <path data-id="film" fill="#53a9db"/>
    <g data-id="plate"><rect x="54" y="-12" width="96" height="12" rx="2" fill="#c6ecf6" stroke="#528eae"/>
      <path d="M102 -12v-55m-6 6 6-6 6 6" stroke="#207845" stroke-width="2.4" fill="none"/>
      <text x="135" y="-49" fill="#207845">拉力</text>
      <path d="M83 0v25m-5-5 5 5 5-5" stroke="#9e6f17" stroke-width="2.1" fill="none"/>
      <text x="61" y="19" font-size="12">重力</text>
      <g data-id="down">
        <path d="M116 0v24m-5-5 5 5 5-5" stroke="#165da1" stroke-width="2.1" fill="none"/>
        <text x="144" y="19" font-size="12">水膜</text>
      </g>
    </g>
    <text x="268" y="62">空气中 0.40 N</text>
    <rect x="203" y="87" width="130" height="15" rx="4" fill="#e6edf5"/>
    <rect data-id="bar" x="203" y="87" height="15" rx="4" fill="#257fd1"/>
    <path d="M283 82v24" stroke="#2b3e47" stroke-dasharray="3,2"/>
    <text data-id="value" x="268" y="138" font-weight="600" font-size="18"/>
    <path d="M12 189h336" stroke="#d8dee3"/><text data-id="answer" x="180" y="214" fill="#276498"/>
    </g>`;
  const plate = find('plate'),
    water = find('water'),
    film = find('film'),
    down = find('down'),
    bar = find('bar'),
    value = find('value'),
    answer = find('answer');
  return () => {
    const h = 145 - 3 * (18 + p.plateTravel);
    plate.setAttribute('transform', 'translate(0 ' + h + ')');
    water.setAttribute('opacity', p.wet ? '1' : '0');
    film.setAttribute('d', p.contact ? 'M54 ' + h + 'H150 Q150 144 161 145H43Q54 144 54 ' + h : '');
    down.setAttribute('opacity', p.film > 0 ? '1' : '0');
    bar.setAttribute('width', String(200 * p.force));
    value.textContent = p.force.toFixed(2) + ' N';
    answer.textContent = !p.wet
      ? '无水对照'
      : p.film > 0
        ? '缓慢提升时，拉力大于重力'
        : p.contact
          ? '板底接触水面'
          : p.elapsed >= 7.25
            ? '水膜断开，额外拉力消失'
            : '空气中静止，拉力等于重力';
  };
}
