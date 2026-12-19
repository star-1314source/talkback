// 上课 · 在站内打开 OpenMAIC 课堂，并把课堂收进当前专题
import {
  state, currentUnit, getUnit, setCurrentUnit, addKeypoints, unitCues,
} from '../store.js';
import { getEnv, checkOpenmaic, aiReady, digestClass } from '../ai.js';
import { icon, esc, toast, modal } from '../util.js';
import { openClassPicker, boundClass } from '../ppt.js';
import { ctx } from '../ctx.js';

/** 离线兜底：一行一条，去掉编号/项目符号，过滤太短太长的行 */
function parseLines(raw) {
  const out = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const t = line.trim().replace(/^\s*(?:[-*•·]|#{1,6}\s*|\d+[.、)）]|[（(]\d+[)）])\s*/, '').trim();
    if (t.length < 3 || t.length > 240) continue;
    if (/^[|\-:\s]+$/.test(t)) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out.slice(0, 12);
}

/** 把 OpenMAIC 课堂（或任何讲义）收进专题：AI 整理成知识清单，或离线按行直收 */
export function openImportModal(unitId, { onDone } = {}) {
  const unit = getUnit(unitId);
  if (!unit) { toast('先到「今天」开一个专题，再把课堂收进来', 'err'); return; }
  const m = modal({
    title: '把课堂收进这个专题',
    wide: true,
    body: `
      <div class="import-box">
        <div class="import-lead">从 OpenMAIC 课堂里把 <b>大纲 / 讲义 / 笔记 / 测验题</b> 复制下来，粘贴到下面。整理好的知识清单会变成这节课的「要点」——之后出题、开讲、复盘都用它。</div>
        <textarea class="textarea import-raw" data-raw placeholder="例如：&#10;1. 热力学第二定律的两种表述&#10;2. 克劳修斯表述：热量不能自发地从低温物体传到高温物体&#10;3. 开尔文表述：不可能从单一热源吸热全部用来做功而不产生其他影响&#10;4. 熵增原理：孤立系统的熵永不减少"></textarea>
        <div class="import-foot">
          <span class="muted" data-hint>${aiReady() ? 'AI 会整理成 5~10 条完整陈述；没配模型时按行直接收。' : '未配置模型：按行直接收（一行一条）。'}</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn ghost sm" type="button" data-lines>按行直接收</button>
            <button class="btn accent sm" type="button" data-ai ${aiReady() ? '' : 'disabled'}>${icon('sparkle')} AI 整理成清单</button>
          </div>
        </div>
      </div>`,
  });
  const rawEl = m.body.querySelector('[data-raw]');
  const finish = (list, how) => {
    const added = addKeypoints(unitId, list);
    if (!added.length) { toast('这些要点之前已经收过了', 'ok'); return; }
    m.close();
    toast(`已收进 ${added.length} 条知识清单（${how}）`);
    if (onDone) onDone(unitId); else ctx.rerender();
  };
  const digest = async () => {
    const raw = rawEl.value.trim();
    if (raw.length < 8) { toast('先把课堂内容粘贴进来', 'err'); rawEl.focus(); return; }
    if (!aiReady()) { finish(parseLines(raw), '按行'); return; }
    const btn = m.body.querySelector('[data-ai]');
    btn.disabled = true; btn.innerHTML = '正在整理…';
    try {
      const list = await digestClass({ raw, title: unit.title, subject: unit.subject, goal: unit.goal || '' });
      finish(list, 'AI 整理');
    } catch (e) {
      btn.disabled = false; btn.innerHTML = `${icon('sparkle')} AI 整理成清单`;
      toast(e.message || '整理失败，可以试试「按行直接收」', 'err', 5000);
    }
  };
  m.body.querySelector('[data-ai]').addEventListener('click', digest);
  m.body.querySelector('[data-lines]').addEventListener('click', () => {
    const raw = rawEl.value.trim();
    const list = parseLines(raw);
    if (!list.length) { toast('没识别到可用的要点，一行写一条试试', 'err'); rawEl.focus(); return; }
    finish(list, '按行');
  });
  setTimeout(() => rawEl.focus(), 60);
}

function offlineHTML(url) {
  return `
    <div class="class-empty">
      <div class="ce-ico">${icon('chalkboard')}</div>
      <h3>OpenMAIC 还没启动</h3>
      <p>它是一套独立的课堂应用（Next.js + PostgreSQL），需要在本机先跑起来，这里才会出现课堂画面。</p>
      <ol class="ce-steps">
        <li>在 OpenMAIC 自己的目录里启动它（按它的 README，例如 <code>pnpm dev</code>）</li>
        <li>等 <code>${esc(url)}</code> 能打开，说明它准备好了</li>
        <li>回到这里点「重新检测」</li>
      </ol>
      <div class="ce-actions">
        <button class="btn primary sm" type="button" data-retry>${icon('refresh')} 重新检测</button>
        <a class="btn ghost sm" href="#/practice">先跳过，去写题</a>
      </div>
    </div>`;
}

/** 当前 TalkBack 页面的来源（127.0.0.1 / localhost 两个写法都列上），用于 frame-ancestors 提示 */
function allowOrigins() {
  const p = location.port ? ':' + location.port : '';
  return `http://127.0.0.1${p} http://localhost${p}`;
}

function blockedHTML(url, info) {
  const anc = (info.frameAncestors || []).join(' ') || '（未声明）';
  return `
    <div class="class-empty">
      <div class="ce-ico">${icon('shield')}</div>
      <h3>OpenMAIC 在线，但还不允许被内嵌</h3>
      <p>OpenMAIC 的 CSP 默认是 <code>frame-ancestors 'self'</code>，只允许它自己嵌自己。TalkBack 跑在另一个端口，所以浏览器会拦下这个画框。</p>
      <ol class="ce-steps">
        <li>打开 OpenMAIC 目录下的 <code>.env.local</code>（没有就新建），在末尾加一行：<br><code class="ce-code">ALLOWED_FRAME_ANCESTORS=${allowOrigins()}</code></li>
        <li>重启一次 OpenMAIC（在它的终端里停掉再重新启动），让新配置生效</li>
        <li>回到这里点「重新检测」；不想重启也可以先在新窗口上课</li>
      </ol>
      <div class="muted" style="font-size:12px;margin-top:4px">当前 frame-ancestors：<code>${esc(anc)}</code></div>
      <div class="ce-actions">
        <a class="btn primary sm" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')} 在新窗口打开</a>
        <button class="btn ghost sm" type="button" data-retry>${icon('refresh')} 重新检测</button>
      </div>
    </div>`;
}

function directHTML(url) {
  return `
    <div class="class-empty">
      <div class="ce-ico">${icon('chalkboard')}</div>
      <h3>内嵌课堂需要本地服务模式</h3>
      <p>现在是静态直连模式，没法探测 OpenMAIC 的在线状态，也没法放行跨端口内嵌。用 <code>start.bat</code> 或 <code>python server.py</code> 启动后再回来。</p>
      <div class="ce-actions">
        <a class="btn primary sm" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')} 先在新窗口打开 OpenMAIC</a>
      </div>
    </div>`;
}

/** 同站嵌入：iframe 的 host 跟随当前页面（localhost ↔ 127.0.0.1），并带上身份桥参数 */
function frameSrc(baseUrl, owner) {
  try {
    const u = new URL(baseUrl || 'http://localhost:3000');
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') u.hostname = location.hostname;
    if (owner) u.searchParams.set('anonymous_id', owner);
    return u.toString();
  } catch { return baseUrl || 'http://localhost:3000'; }
}

export async function render(page, params = {}) {
  const unit = (params.unit && getUnit(params.unit)) || currentUnit();
  if (unit && state.currentUnitId !== unit.id) setCurrentUnit(unit.id);
  const env = getEnv();
  const url = state.settings.openmaicUrl || env.openmaic?.url || 'http://localhost:3000';
  let info = env.openmaic || { url, alive: false, embeddable: false, reason: 'offline' };
  if (env.mode === 'server') {
    try { info = await checkOpenmaic(); } catch { /* 保持默认 */ }
  }
  const alive = !!info.alive;
  const embeddable = env.mode === 'server' && alive && !!info.embeddable;
  const kpCount = unit ? unitCues(unit).length : 0;
  const pptBound = boundClass(unit);

  let body = '';
  if (env.mode !== 'server') body = directHTML(info.url || url);
  else if (!alive) body = offlineHTML(info.url || url);
  else if (!embeddable) body = blockedHTML(info.url || url, info);
  else {
    body = `
      <iframe class="class-frame" src="${esc(frameSrc(info.url || url, info.owner))}" title="OpenMAIC 课堂"
        allow="camera; microphone; autoplay; clipboard-write; fullscreen; display-capture"></iframe>
      <div class="class-tip">
        ${icon('info')} 下课后：在 OpenMAIC 里复制课堂大纲或笔记 → 点右上角「收进这节课」→ 它变成这节课的知识清单，写题和讲回去都会用到。
      </div>`;
  }

  const status = env.mode !== 'server' ? '直连模式' : !alive ? '未启动' : embeddable ? '在线 · 可内嵌' : '在线 · 未放行内嵌';

  page.innerHTML = `
    <div class="page-head class-head">
      <div>
        <div class="eyebrow">Classroom · 上课</div>
        <h1 class="page-title">先听一遍</h1>
        <p class="page-sub">把 <b style="color:var(--ink)">OpenMAIC</b> 的互动课堂直接开在这里。听完不用抄笔记——把课堂内容<b style="color:var(--ink)">收进这节课</b>，知识清单会自动流到写题、讲回去和复习。</p>
      </div>
      <div class="head-actions">
        ${unit ? `<a class="btn ghost sm" href="#/flow">${icon('arrowLeft')} 回到专题</a>` : ''}
      </div>
    </div>

    <div class="card class-shell">
      <div class="class-bar">
        <div class="class-meta">
          ${unit ? `<span class="tag">${esc(unit.subject)}</span><b class="class-unit-title">${esc(unit.title)}</b>
            ${kpCount ? `<span class="tag jade">${icon('check')} 知识清单 ${kpCount} 条</span>` : '<span class="tag">还没收课堂</span>'}
            ${pptBound ? `<span class="tag jade" title="讲的时候会显示这节课堂的 PPT，AI 学生按这份 PPT 评"><span class="ppt-chip-ico">${icon('chalkboard')}</span>PPT：${esc(pptBound.title)}</span>` : ''}` : '<span class="tag amber">还没建专题</span><span class="muted" style="font-size:12.5px">可以先进课堂看看；收进来之前要先建专题</span>'}
          <span class="class-status"><i class="dot ${embeddable ? 'on' : alive ? 'warn' : ''}"></i>${esc(status)}</span>
        </div>
        <div class="class-acts">
          ${unit ? `<button class="btn ghost sm" type="button" data-pick-ppt title="手动挑一节 OpenMAIC 课堂，讲的时候旁边显示它的 PPT，AI 追问也按它来">${icon('chalkboard')} ${pptBound ? '换 PPT 课堂' : '选 PPT 课堂'}</button>` : ''}
          <button class="btn ghost sm" type="button" data-retry>${icon('refresh')} 重新检测</button>
          <a class="btn ghost sm" href="${esc(info.url || url)}" target="_blank" rel="noopener">${icon('external')} 新窗口</a>
          <button class="btn accent sm" type="button" data-import>${icon('inbox')} 收进这节课</button>
        </div>
      </div>
      <div class="class-body">${body}</div>
    </div>`;

  const retry = async () => {
    const btn = page.querySelector('[data-retry]');
    if (btn) { btn.disabled = true; btn.textContent = '检测中…'; }
    try { await checkOpenmaic(); } catch { /* ignore */ }
    ctx.rerender();
  };
  page.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', retry));
  page.querySelector('[data-import]').addEventListener('click', () => {
    if (!unit) { toast('先到「今天」开一个专题，再把课堂收进来', 'err', 4000); return; }
    openImportModal(unit.id, { onDone: () => ctx.rerender() });
  });
  page.querySelector('[data-pick-ppt]')?.addEventListener('click', () => {
    if (!unit) { toast('先到「今天」开一个专题，再选 PPT 课堂', 'err', 4000); return; }
    openClassPicker({ unitId: unit.id, onPick: () => ctx.rerender() });
  });
}

export function unmount() { /* noop */ }
