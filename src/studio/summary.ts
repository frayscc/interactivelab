import { pilots } from './catalog';
import { resolutions, resolutionLabel, total, variants } from './autoTest';

// The controlled fields never contain commas. The two trailing, quoted
// device and browser fields are excluded from this in-page summary.
export function showSummary(rows: string[], machine: string, download: HTMLButtonElement) {
  const samples = rows.map(row => row.split(',', 30));
  const dialog = document.createElement('dialog');
  dialog.id = 'ab-summary';
  dialog.setAttribute('aria-labelledby', 'ab-title');
  dialog.innerHTML = `
    <h2 id="ab-title">课堂性能对照</h2>
    <p></p>
    <div class="sizes" role="group" aria-label="查看不同尺寸的结果"></div>
    <div class="results" aria-label="三档分辨率测试结果"></div>
    <p>各秒 P95 取最大值，单位为 ms。GPU 为整机最忙 3D 引擎的有效样本均值。横线表示无读数。</p>
    <p>缓存命中率按复用帧数除以绘制帧数计算，构建帧单列在 CSV 中。旋转时通常为 0%，静止时停止绘制。</p>
    <form method="dialog"><button>关闭</button></form>`;
  dialog.querySelector('p')!.textContent = machine + '　·　' + total + ' 轮完成';
  const results = dialog.querySelector('.results')!;
  const sizesNav = dialog.querySelector('.sizes')!;
  for (const res of resolutions) {
    const group = samples.filter(r => r[20] === res);
    const sizes = new Set(group.map(row => row[10] + ' × ' + row[11]));
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.res = res;
    button.textContent = resolutionLabel(res) + ' · ' + [...sizes].join('、');
    sizesNav.append(button);
    const section = document.createElement('section');
    section.id = 'results-' + res;
    section.setAttribute('aria-label', button.textContent);
    button.setAttribute('aria-controls', section.id);
    results.append(section);
    button.onclick = () => {
      for (const el of sizesNav.children) el.setAttribute('aria-pressed', String(el === button));
      for (const el of results.children) el.toggleAttribute('hidden', el !== section);
      results.scrollTo(0,0);
    };
    const expected = res === '1080p' ? '1920 × 1080' : res === '1440p' ? '2560 × 1440'
      : Math.round(innerWidth * devicePixelRatio) + ' × ' + Math.round(innerHeight * devicePixelRatio);
    if (sizes.size !== 1 || !sizes.has(expected)) {
      const warning = document.createElement('p');
      warning.textContent = `实际尺寸与目标 ${expected} 不符。请核对浏览器限制和窗口大小。本档数据仅保留在 CSV 中。`;
      section.append(warning);
      continue;
    }
    const table = document.createElement('table');
    table.setAttribute('aria-label', button.textContent);
    table.innerHTML = `
      <thead><tr><th colspan="2" scope="colgroup">测试场景</th>
        ${variants.map(v => `<th colspan="4" scope="colgroup">${v.label}</th>`).join('')}</tr>
        <tr><th>实验</th><th>操作</th>${'<th>FPS</th><th>P95 峰值</th><th>GPU 3D</th><th>缓存命中率</th>'.repeat(2)}</tr></thead>
      <tbody></tbody>`;
    section.append(table);
    const body = table.tBodies[0];
    for (const [i, pilot] of pilots.entries()) {
      for (const mode of ['静止','旋转','运行']) {
        const tr = body.insertRow();
        if (mode === '静止') {
          const cell = tr.insertCell();
          cell.rowSpan = 3;
          cell.textContent = ['电流与电压','通电线圈','直流电铃'][i];
        }
        tr.insertCell().textContent = mode;
        for (const {label} of variants) {
          const batch = group.filter(r => r[1] === pilot.id && r[2] === label && r[17] === mode);
          const sum = (column: number) => batch.reduce((total, r) => total + Number(r[column]), 0);
          const gpuCount = batch.filter(r => r[9] !== '').length;
          const peak = Math.max(0, ...batch.map(r => Number(r[8])));
          const frames = sum(5);
          tr.insertCell().textContent = sum(4) ? (1000 * frames / sum(4)).toFixed(1) : '—';
          tr.insertCell().textContent = peak ? peak.toFixed(1) : '—';
          tr.insertCell().textContent = gpuCount ? (sum(9) / gpuCount).toFixed(1) + '%' : '—';
          const cell = tr.insertCell();
          const reason = sum(27) ? '超限' : sum(28) ? '不支持' : sum(29) ? '关闭' : '';
          const rate = frames ? (100 * sum(21) / frames).toFixed(1) + '%' : '—';
          cell.textContent = reason ? rate + ' · ' + reason : rate;
          cell.title = `命中 ${sum(21)} 帧，构建 ${sum(22)} 帧，跳过 ${sum(23)} 帧`;
        }
      }
    }
  }
  sizesNav.querySelector<HTMLButtonElement>('[data-res="native"]')!.click();
  const slot = download.parentElement!;
  dialog.querySelector('form')!.append(download);
  download.type = 'button';
  dialog.onclose = () => { slot.append(download); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
}
