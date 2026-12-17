// 讲回去 TalkBack · 入口：路由、导航栏、主题、帮助
import { load, state, setSetting, dueCards } from './store.js';
import { initEnv } from './ai.js';
import { icon, $, esc, modal, toast } from './util.js';
import { ctx } from './ctx.js';
import * as flow from './views/flow.js';
import * as studio from './views/studio.js';
import * as report from './views/report.js';
import * as practice from './views/practice.js';
import * as review from './views/review.js';
import * as archive from './views/archive.js';

const NAV = [
  { key: 'flow', label: '今天', icon: 'flow', href: '#/flow' },
  { key: 'studio', label: '讲回去', icon: 'studio', href: '#/studio' },
  { key: 'practice', label: '写题', icon: 'practice', href: '#/practice' },
  { key: 'review', label: '复习', icon: 'review', href: '#/review' },
  { key: 'archive', label: '档案', icon: 'archive', href: '#/archive' },
];

const ROUTES = {
  flow: { view: flow, nav: 'flow', title: '今天' },
  studio: { view: studio, nav: 'studio', title: '讲回去' },
  report: { view: report, nav: 'archive', title: '反馈报告' },
  practice: { view: practice, nav: 'practice', title: '写题' },
  review: { view: review, nav: 'review', title: '复习' },
  archive: { view: archive, nav: 'archive', title: '档案' },
};

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const name = (path || 'flow').split('/')[0] || 'flow';
  const params = {};
  if (qs) new URLSearchParams(qs).forEach((v, k) => { params[k] = v; });
  return { name, params };
}

function renderNav(active) {
  const nav = document.getElementById('nav');
  const due = dueCards().length;
  nav.innerHTML = NAV.map((n) => `
    <a class="nav-item ${n.key === active ? 'active' : ''}" href="${n.href}" title="${esc(n.label)}">
      ${icon(n.icon)}
      <span class="nav-label">${esc(n.label)}</span>
      ${n.key === 'review' && due > 0 ? `<span class="nav-badge">${due > 99 ? '99+' : due}</span>` : ''}
    </a>`).join('');
}

function applyTheme() {
  const t = state.settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  const btn = document.getElementById('btn-theme');
  if (btn) btn.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
}

function helpModal() {
  const openmaic = (state.settings.openmaicUrl || 'http://localhost:3000');
  modal({
    title: '怎么用 · 快捷键',
    wide: true,
    body: `
      <div class="help-sec" style="margin-top:0">
        <h4>一条完整的学习闭环</h4>
        <p><b>① 上课</b>：在「今天」建一个专题，点「去 OpenMAIC 上课」，把生成的课听一遍，顺手记 2~3 条要点。<br>
        <b>② 写题</b>：让 AI 围绕这个专题出 5 道题；做错的题会自动进错题本，并变成复习卡片。<br>
        <b>③ 讲回去</b>：打开摄像头，把刚学的东西讲给 AI 学生听。讲完它会以学生的身份告诉你：哪儿听懂了、哪儿跟丢了、哪儿说错了、它还想追问什么。<br>
        <b>④ 复习</b>：答追问、清错题、按间隔重复刷卡片。三件事都做完，这个专题的掌握度就上来了。</p>
      </div>
      <div class="help-sec">
        <h4>快捷键</h4>
        <div class="kbd-list">
          <div class="kbd-row"><span>打开本帮助</span><span><kbd>?</kbd></span></div>
          <div class="kbd-row"><span>复习：翻面 / 显示答案</span><span><kbd>Space</kbd></span></div>
          <div class="kbd-row"><span>复习：评分 忘了 / 模糊 / 记得 / 秒答</span><span><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd></span></div>
          <div class="kbd-row"><span>关闭弹窗</span><span><kbd>Esc</kbd></span></div>
        </div>
      </div>
      <div class="help-sec">
        <h4>小提示</h4>
        <p>· 录像是<strong>本地处理</strong>的：视频只存在你这台电脑的浏览器里（IndexedDB），不会上传；只有你点「让 AI 听」时，讲稿文字会发给模型。</p>
        <p>· 实时转写用浏览器自带的语音识别，断网或不支持时，可以在右侧手动输入 / 粘贴讲稿，效果一样。</p>
        <p>· 如果没有配置模型 Key，仍然可以点「看示例反馈」，用一段示例讲稿体验完整报告。</p>
        <p>· 上课环节默认打开 <code>${esc(openmaic)}</code>，可在「档案 → 设置」修改地址。没有装 OpenMAIC 也不影响其余两步。</p>
      </div>`,
  });
}

function errorView(err) {
  return `<div class="card panel" style="margin-top:60px;text-align:center">
    <div style="color:var(--accent);margin-bottom:8px">${icon('alert')}</div>
    <h2 class="serif" style="margin:0 0 8px">这一页出了点问题</h2>
    <p class="muted" style="margin:0 0 18px;font-size:13.5px">${esc(err && err.message ? err.message : err)}</p>
    <a class="btn primary" href="#/flow">回到今天</a>
  </div>`;
}

let current = null;
let token = 0;

async function render() {
  const { name, params } = parseHash();
  const route = ROUTES[name] || ROUTES.flow;
  const my = ++token;

  if (current && current.view && typeof current.view.unmount === 'function') {
    try { current.view.unmount(current.pageEl); } catch (e) { console.warn('[unmount]', e); }
  }

  const page = document.getElementById('page');
  page.className = 'page';
  page.innerHTML = '';
  window.scrollTo(0, 0);
  renderNav(route.nav);
  document.title = `${route.title} · 讲回去 TalkBack`;

  current = { name, view: route.view, pageEl: page };
  try {
    await route.view.render(page, params, { token: my, isCurrent: () => my === token, rerender: render });
  } catch (e) {
    console.error('[render]', e);
    if (my === token) page.innerHTML = errorView(e);
  }
}

function initShell() {
  ctx.rerender = () => { render(); };
  ctx.openHelp = helpModal;
  ctx.refreshBadges = () => {
    const name = parseHash().name;
    const route = ROUTES[name] || ROUTES.flow;
    renderNav(route.nav);
  };

  const themeBtn = document.getElementById('btn-theme');
  themeBtn.addEventListener('click', () => {
    setSetting('theme', state.settings.theme === 'dark' ? 'light' : 'dark');
    applyTheme();
  });
  const helpBtn = document.getElementById('btn-help');
  helpBtn.innerHTML = icon('help');
  helpBtn.addEventListener('click', helpModal);

  document.addEventListener('keydown', (e) => {
    if (e.key === '?' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
      e.preventDefault();
      helpModal();
    }
  });

  window.addEventListener('hashchange', () => { render(); });
}

async function boot() {
  load();
  applyTheme();
  initShell();
  try { await initEnv(); } catch (e) { console.warn('[env]', e); }
  if (location.protocol === 'file:') {
    setTimeout(() => toast('建议双击项目里的 start.bat 启动本地服务，体验更完整', 'err', 5000), 600);
  }
  await render();
}

boot();
