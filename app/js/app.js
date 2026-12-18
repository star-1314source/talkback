// 讲回去 TalkBack · 入口：路由、导航栏、主题、帮助
import { load, state, setSetting, dueCards } from './store.js';
import { initEnv } from './ai.js';
import { startAutoSync } from './hub.js';
import { initBackdrop, initSparks, initMotion } from './motion.js';
import { icon, $, esc, modal, toast } from './util.js';
import { ctx } from './ctx.js';
import * as flow from './views/flow.js';
import * as classroom from './views/classroom.js';
import * as studio from './views/studio.js';
import * as report from './views/report.js';
import * as practice from './views/practice.js';
import * as review from './views/review.js';
import * as archive from './views/archive.js';

const NAV = [
  { key: 'flow', label: '今天', icon: 'flow', href: '#/flow' },
  { key: 'classroom', label: '上课', icon: 'chalkboard', href: '#/classroom' },
  { key: 'practice', label: '写题', icon: 'practice', href: '#/practice' },
  { key: 'studio', label: '讲回去', icon: 'studio', href: '#/studio' },
  { key: 'review', label: '复习', icon: 'review', href: '#/review' },
  { key: 'archive', label: '档案', icon: 'archive', href: '#/archive' },
];

const ROUTES = {
  flow: { view: flow, nav: 'flow', title: '今天' },
  classroom: { view: classroom, nav: 'classroom', title: '上课' },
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
        <p><b>① 上课</b>：在「上课」里直接打开 OpenMAIC 的互动课堂。听完把课堂大纲 / 笔记粘贴进「收进这节课」，AI 会整理成<b>知识清单</b>；还可以在专题页挂<b>课程资料</b>，进知识库按相关度被引用 [K#]。<br>
        <b>② 写题</b>：AI 围绕知识清单出题，<b>按每个要点的掌握度自适应升降难度</b>，干扰项对齐你之前的真实误区，最近 24 小时出过的题会避开。每题会更新要点掌握度（0–100，近因加权；累计答对第 1 次封顶 50、第 2 次封顶 80）；做错的题自动进错题本、变成卡片，还能当场<b>第二次订正</b>。<br>
        <b>③ 讲回去</b>：打开摄像头，把刚学的讲给 AI 学生听。它会以学生的身份告诉你：哪儿听懂了、哪儿跟丢了、哪儿说错了、还想追问什么；盲点与误区自动沉淀为<b>可审计记忆</b>（有证据链、可删、可解决冲突）。<br>
        <b>④ 复习</b>：答追问、清错题、按间隔重复刷卡片；要点「≥75 分 · 连对 ≥2 · 答对过 1 道偏难题」才算过门槛，12 小时后会来一次<b>保持测试</b>（没过压回在学）。「掌握路径」三列——未碰 / 在学 / 已掌握。</p>
      </div>
      <div class="help-sec">
        <h4>搬自 DeepTutor 的学习机制</h4>
        <p>· <b>知识库与引用</b>：知识清单 + 课堂笔记 + 挂载资料切成片段，出题时关键词检索前 18 段进提示词，每题解析本地匹配出处 [K#]。</p>
        <p>· <b>知识点级掌握</b>：每个要点独立计分与门槛放行；难度随掌握度调整；首答/第二次答对封顶，防「蒙对就算会」。</p>
        <p>· <b>三层可审计记忆</b>：L1 报告/错题/订正原文 → L2 去重合并的事实（证据×N、冲突待复核）→ L3 学科概览、跨专题关联、明确偏好；出题与讲评按需召回。</p>
        <p>· <b>分析与导出</b>：档案页有未来 7 天复习排期、学习日志、知识库检索指标，以及 <b>Anki 导出</b>（TSV）。</p>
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
        <p>· 「AI 学生记住的」是三层学习记忆：L1 原始证据 → L2 事实（去重合并、冲突待复核）→ L3 跨专题综合与偏好；下一次出题和讲评会按需召回它们。</p>
        <p>· 上课环节默认内嵌 <code>${esc(openmaic)}</code>，可在「档案 → 设置」修改地址；没有装 OpenMAIC 也不影响其余三步，可以在专题页手动记要点。</p>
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
    if (my === token) initMotion(page);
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
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    const apply = () => { setSetting('theme', next); applyTheme(); };
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // v2.4 · 主题切换圆形揭示：新主题从按钮位置像墨滴一样晕开（View Transitions，渐进增强）
    if (document.startViewTransition && !reduce) {
      const r = themeBtn.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const rad = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      const root = document.documentElement;
      root.style.setProperty('--vt-x', `${x.toFixed(1)}px`);
      root.style.setProperty('--vt-y', `${y.toFixed(1)}px`);
      root.style.setProperty('--vt-r', `${rad.toFixed(1)}px`);
      root.classList.add('tb-vt');
      try {
        const vt = document.startViewTransition(apply);
        if (vt && vt.finished && vt.finished.finally) vt.finished.finally(() => root.classList.remove('tb-vt'));
        else setTimeout(() => root.classList.remove('tb-vt'), 900);
      } catch (e) {
        root.classList.remove('tb-vt');
        apply();
      }
    } else {
      apply();
    }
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
  initBackdrop();
  initSparks();
  try { await initEnv(); } catch (e) { console.warn('[env]', e); }
  if (location.protocol === 'file:') {
    setTimeout(() => toast('建议双击项目里的 start.bat 启动本地服务，体验更完整', 'err', 5000), 600);
  }
  await render();
  startAutoSync();
}

boot();
