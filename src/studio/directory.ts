/// <reference types="vite/client" />
import { lessons, pilots, icon } from './catalog';
import { startAutoTest, readResolution, resolutionLabel, resolutions, total, variants } from './autoTest';
import './directory.css';

const images = import.meta.glob<string>('./previews/*.webp', { eager: true, query: '?url', import: 'default' });
const url = new URL(location.href);
const params = url.searchParams;
const testing = params.get('bench') === '1';
const catalog = testing ? pilots : lessons;
const unique = (key: 'chapter' | 'subject') => [...new Set(catalog.map(item => item[key]))];
document.title = '三维物理实验室 · InteractiveLab';
document.body.className = 'directory';
document.body.innerHTML = `
  <main class="${testing ? 'benchmark' : 'classroom'}">
    <header>
      <h1>
        <svg class="flask" viewBox="0 0 40 44" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3h16M16 3v13L3.4 35a3.6 3.6 0 0 0 3 5.5h27.2a3.6 3.6 0 0 0 3-5.5L24 16V3m0 6h-3m3 5h-3"/>
          <path fill="#a1e4df" d="M9 27c9-6 14 6 22 0l5.6 8a3.6 3.6 0 0 1-3 5.5H6.4a3.6 3.6 0 0 1-3-5.5Z"/>
          <path d="M14 32h.2m6 4h.2m7-3h.2"/>
        </svg>三维物理实验室
      </h1>
      <label class="search">
        ${icon('M17 17l5 5M19 10.5a8.5 8.5 0 1 0-17 0 8.5 8.5 0 1 0 17 0')}
        <input type="search" placeholder="查找实验、器材或章节" aria-label="查找实验、器材或章节" aria-keyshortcuts="/">
        <kbd>/</kbd>
      </label>
      <div class="actions">
        <button id="guide">${icon('M12 6q-5-4-10-2v15q5-2 10 2 5-4 10-2V4q-5-2-10 2v15')}操作指南</button>
        ${testing ? '<a href="?lab=studio">退出对照</a>' : ''}
      </div>
    </header>
    ${testing ? `<div class="compare">
      <strong>手动对照</strong>
      <div role="group" aria-label="手动测试版本">${variants.map(v => `<button data-version="${v.perf}">${v.label}</button>`).join('')}</div>
      <div role="group" aria-label="手动绘制尺寸">${resolutions.map(res => `<button data-res="${res}">${resolutionLabel(res)}</button>`).join('')}</div>
      <label>设备代号<input id="machine" maxlength="16" autocomplete="off" placeholder="例如 教室01"></label>
      <div class="auto-launch">
        <button id="auto-start">自动对照</button>
        <span>依次测试 1080p、1440p 和原生尺寸下的 C、D 两版，共 ${total} 轮，约 9 分钟。请保持页面在前台。</span>
      </div>
    </div>` : ''}
    <div class="filters">
      <nav aria-label="实验分类">
        ${['全部实验', ...unique('subject')].map((s, i) => `<button data-subject="${i ? s : ''}">${s}</button>`).join('')}
      </nav>
      <span role="status"></span>
      <select aria-label="教材章节">
        <option value="">全部章节</option>
        ${unique('chapter').map(c => `<option value="${c}">第${catalog.find(p => p.chapter === c)!.section.split('.')[0]}章　${c}</option>`).join('')}
      </select>
    </div>
    <section aria-label="实验目录">
      ${catalog.map((p, i) => `
        <a class="lesson" data-id="${p.id}">
          <img src="${images['./previews/' + p.id + '.webp']}" alt="" width="1080" height="720" decoding="async" loading="${i < 8 ? 'eager' : 'lazy'}">
          <div class="copy">
            <div class="route"><b>${p.number}</b>${p.section} · ${p.chapter}<span>${p.type}</span>${icon('M3 12h18m-7-7 7 7-7 7')}</div>
            <h2>${p.title}</h2>
            <p>${p.question}</p>
          </div>
        </a>`).join('')}
    </section>
    <div class="empty" hidden>没有匹配的实验 <button>清除筛选</button></div>
    <footer><button id="top">回到顶部</button><span>InteractiveLab　·　人教版初中物理 九年级</span></footer>
  </main>
  <dialog aria-labelledby="guide-title">
    <h2 id="guide-title">操作指南</h2>
    <dl>
      <dt>观察器材</dt><dd>拖动旋转，滚轮或双指缩放。用右上角的视角菜单回到全景或查看特写。</dd>
      <dt>操作实验</dt><dd>点击实物闸刀通断电路。按空格开始或暂停，按 S 单步，按 R 复位。</dd>
      <dt>课堂演示</dt><dd>按 P 切换全屏。选择「净览」隐藏控件和标注，按 Esc 返回。</dd>
    </dl>
    <form method="dialog">
      ${testing ? '' : '<a href="?lab=legacy&exp=electric-bell">原版实验室</a><a href="?lab=studio&bench=1">性能对照</a>'}
      <button autofocus>知道了</button>
    </form>
  </dialog>`;

const input = document.querySelector<HTMLInputElement>('.search input')!;
const chapter = document.querySelector('select')!;
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-subject]')];
const cards = [...document.querySelectorAll<HTMLAnchorElement>('.lesson')];
const dialog = document.querySelector('dialog')!;
const versions = [...document.querySelectorAll<HTMLButtonElement>('[data-version]')];
const sizes = [...document.querySelectorAll<HTMLButtonElement>('[data-res]')];
if (testing) {
  if (!variants.some(v => v.perf === params.get('perf'))) params.set('perf', variants[0].perf);
  params.set('res', readResolution(params));
  document.querySelector<HTMLButtonElement>('#auto-start')!.onclick = startAutoTest;
}
for (const btn of versions) btn.onclick = () => { params.set('perf', btn.dataset.version!); filter(); };
for (const btn of sizes) btn.onclick = () => { params.set('res', btn.dataset.res!); filter(); };
const machine = document.querySelector<HTMLInputElement>('#machine');
if (machine) {
  // The label is local to this tab. Never read or transmit the PC hostname.
  try { machine.value = sessionStorage.getItem('il.perf.machine') ?? ''; } catch { /* storage disabled */ }
  machine.oninput = () => {
    try { sessionStorage.setItem('il.perf.machine', machine.value); } catch { /* storage disabled */ }
  };
}
const normalize = (s: string) => s.normalize('NFKC').toLowerCase();
input.value = params.get('q') ?? '';
chapter.value = params.get('chapter') ?? '';
let subject = tabs.find(b => b.dataset.subject === params.get('subject'))?.dataset.subject ?? '';

function filter() {
  document.body.scrollTop = 0;
  params.delete('version');
  for (const btn of versions) btn.setAttribute('aria-pressed', String(btn.dataset.version === params.get('perf')));
  for (const btn of sizes) btn.setAttribute('aria-pressed', String(btn.dataset.res === params.get('res')));
  const query = input.value.trim();
  for (const [key, val] of Object.entries({q: query, subject, chapter: chapter.value})) {
    if (val) params.set(key, val);
    else params.delete(key);
  }
  history.replaceState(null, '', url);
  const terms = normalize(query).split(/\s+/);
  let count = 0;
  tabs.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.subject === subject)));
  catalog.forEach((p, i) => {
    const [part, unit] = p.section.split('.');
    const termsText = normalize([p.id, p.title, p.chapter, p.question, p.keywords, p.type, p.subject, p.section,
      p.number, `九全 九年级 第${part}章 第${unit}节`].join(' '));
    const match = (!subject || p.subject === subject) && (!chapter.value || p.chapter === chapter.value)
      && terms.every(t => termsText.includes(t));
    const link = new URL(url);
    link.searchParams.set('exp', p.id);
    cards[i].href = link.href;
    cards[i].hidden = !match;
    if (match) count++;
  });
  document.querySelector<HTMLElement>('.empty')!.hidden = !!count;
  document.querySelector('[role=status]')!.textContent = `共 ${count} 项实验`;
}
tabs.forEach(b => b.onclick = () => { subject = b.dataset.subject!; filter(); });
input.oninput = chapter.onchange = filter;
document.querySelector<HTMLButtonElement>('.empty button')!.onclick = () => {
  subject = input.value = chapter.value = '';
  filter();
  input.focus();
};
document.querySelector<HTMLButtonElement>('#guide')!.onclick = () => dialog.showModal();
document.querySelector<HTMLButtonElement>('#top')!.onclick = () => {
  document.body.scrollTop = 0;
  input.focus({preventScroll: true});
};
document.addEventListener('keydown', e => {
  if (e.key === '/' && !dialog.open && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    input.focus();
  }
  if (!e.isComposing && e.key === 'Enter' && e.target === input) cards.find(c => !c.hidden)?.click();
});
filter();

// Navigating via 目录 creates a new document. Keep the selected experiment
// in sight even when the teacher returns from the last chapter.
if (!testing) {
  const key = 'il.directory.return';
  for (const card of cards) card.addEventListener('click', () => {
    try { sessionStorage.setItem(key, card.href); } catch { /* private browsing */ }
  });
  try {
    const last = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const selected = cards.find(card => !card.hidden && card.href === last);
    selected?.scrollIntoView({block: 'nearest'});
  } catch { /* private browsing */ }
}
