import { chamber, strokes, type Cycle } from './physics';

const ink = '#354356';
const gasColor = ['#b0d9f7', '#ffcd84', '#ff8956', '#b3b8c1'];
function section(p: Cycle, diesel: boolean, x: number) {
  const top = 56 + (4 - chamber(diesel)) * 1.3;
  const h = (p.travel + chamber(diesel)) * 1.3;
  const crankX = 1.3 * p.crankX,
    crankY = top + 1.3 * (142 + chamber(diesel) - p.crankZ);
  const wristY = top + h + 13;
  const gas = p.firing ? gasColor[p.stage] : gasColor[0];
  const valves = [-1, 1]
    .map((sign) => {
      const y = top + (sign === 1 ? p.exhaust : p.inlet) * 1.3;
      const open = sign === 1 ? p.exhaust : p.inlet;
      return `<path d="M${sign * 16} ${y}v-24 m-7 24h14" stroke="${open ? '#0774ca' : ink}" stroke-width="3"/>
    ${open ? `<path d="M${sign === 1 ? 34 : -54} 48h20l-6 -4m6 4l-6 4" stroke="${sign === 1 ? '#687485' : '#0071cf'}" stroke-width="2" fill="none"/>` : ''}`;
    })
    .join('');
  const fuel = !p.firing ? '空气' : diesel && p.stage < 2 ? (p.injecting ? '喷入柴油' : '空气') : p.gas;
  const ignition = diesel ? p.injecting : p.spark;
  return `<g transform="translate(${x},0)">
   <text y="15" font-weight="600">${diesel ? '柴油机 · 压燃' : '汽油机 · 点燃'}</text>
   <rect x="-28" y="${top}" width="56" height="${h}" fill="${gas}"/>
   <path d="M-55 40H55M-54 ${top}H-24M-8 ${top}H8M24 ${top}H54M-30 ${top}V137M30 ${top}V137" fill="none" stroke="#8998a9" stroke-width="5"/>
   ${valves}
   <rect x="-4" y="28" width="8" height="29" rx="2" fill="${diesel ? ink : '#9daab2'}"/>
   ${ignition ? `<path d="${diesel ? 'M0 58l-8 8m8 -8v9m0 -9l8 8' : 'M2 51l-5 9h5l-6 10'}" fill="none" stroke="#f05817" stroke-width="3"/>` : ''}
   <rect x="-28" y="${top + h}" rx="2" width="56" height="20" fill="#485c70"/>
   <path d="M-28 ${top + h + 4}h56m-56 4h56" stroke="white"/>
   <circle cy="168" r="24" fill="#f0f3f7" stroke="#b6bdc8"/>
   <path d="M0 ${wristY}L${crankX} ${crankY}L0 168" stroke="#9f713b" stroke-width="6" fill="none" stroke-linejoin="round"/>
   <circle cy="${wristY}" r="4" fill="#ffe0a1"/><circle cx="${crankX}" cy="${crankY}" r="4" fill="#ffe0a1" stroke="${ink}"/><circle cy="168" r="4" fill="${ink}"/>
   <text y="216" fill="${ink}">${fuel} · ${diesel ? '17' : '10'}∶1</text>
  </g>`;
}

export function drawEngine(svg: SVGSVGElement, p: Cycle, pair: boolean) {
  const key = String(Math.floor(p.degrees)) + '-' + p.firing + '-' + pair;
  if (svg.firstChild && svg.dataset.engine === key) return;
  svg.dataset.engine = key;
  svg.innerHTML = `<g font-size="13" fill="${ink}" text-anchor="middle">${section(p, false, 90)}
    ${
      pair
        ? section(p, true, 270)
        : `<g text-anchor="start" transform="translate(181 0)">
    <text y="25" font-size="16" font-weight="600">${strokes[p.stage]}冲程 · ${Math.floor(p.degrees)}°</text>
    <text y="58">进气门　${p.inlet ? '开启' : '关闭'}</text><text y="82">排气门　${p.exhaust ? '开启' : '关闭'}</text>
    <text y="106">火花塞　${p.spark ? '放电' : '未放电'}</text>
    <text y="130">活塞　　${!p.phase ? (p.stage % 2 ? '下止点' : '上止点') : p.stage % 2 ? '上行' : '下行'}</text>
    <text y="166" fill="#0876ce">一个循环转两周</text><text y="188" fill="#0876ce">四个冲程做功一次</text></g>`
    }
  </g>`;
}
