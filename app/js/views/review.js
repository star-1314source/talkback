// 复习 · 间隔重复
import {
  state, dueCards, gradeCard, previewInterval, GRADE_META, deleteCard, resolveWrong, deleteWrong,
  getUnit, streak, overviewStats, unitMastery, setCurrentUnit, dueRetests,
} from '../store.js';
import { icon, esc, toast, dueText, relTime, confirmDialog, dayKey, clamp } from '../util.js';
import { ctx } from '../ctx.js';

const R = { queue: [], idx: 0, flipped: false, reviewed: 0, counts: { 0: 0, 1: 0, 2: 0, 3: 0 }, page: null, onKey: null };

function findCard(id) { return state.cards.find((c) => c.id === id) || null; }

function masteredCount() {
  return state.cards.filter((c) => (c.reps || 0) > 0 && (c.ease || 2.5) >= 2.6).length;
}

function masteryPathHTML() {
  const cols = [
    { key: 'todo', label: '未碰', hint: '还没有学习证据', items: [] },
    { key: 'doing', label: '在学', hint: '有练习 / 讲解，还没到 80 或要点没过门槛', items: [] },
    { key: 'done', label: '已掌握', hint: '掌握度 ≥ 80 且知识要点全部过门槛', items: [] },
  ];
  for (const u of state.units) {
    const m = unitMastery(u);
    const col = m.level === '未开始' ? cols[0] : m.level === '已掌握' ? cols[2] : cols[1];
    col.items.push({ u, m });
  }
  return `
    <div class="card mp-card" data-mastery-path>
      <div class="mp-head">${icon('award')} 掌握路径 <span class="mp-sub">三列看全局：没开始的 → 在学的 → 真正过门槛的。点一下回到那个专题。</span></div>
      <div class="mp-grid">
        ${cols.map((c) => `
          <div class="mp-col ${c.key}">
            <div class="mp-col-head"><b>${c.label}</b><span class="mp-n">${c.items.length}</span><span class="mp-hint">${c.hint}</span></div>
            <div class="mp-items">
              ${c.items.length ? c.items.map(({ u, m }) => `
                <a class="mp-item" href="#/flow" data-go-unit="${esc(u.id)}">
                  <span class="mp-title">${esc(u.title)}</span>
                  <span class="mp-score">${m.kpTotal ? `${m.kpMastered}/${m.kpTotal} 要点 · ` : ''}${m.score}</span>
                </a>`).join('') : `<div class="mp-empty">${!state.units.length ? '还没有专题' : c.key === 'todo' ? '都开始了' : c.key === 'doing' ? '暂无在学专题' : '还没到 80 分且过门槛的专题'}</div>`}
            </div>
          </div>`).join('')}
      </div>
    </div>`;
}

/** 12 小时保持测试到期提醒 */
function retestHTML() {
  const list = dueRetests();
  if (!list.length) return '';
  const byUnit = new Map();
  for (const r of list) {
    if (!byUnit.has(r.unit.id)) byUnit.set(r.unit.id, { unit: r.unit, kps: [] });
    byUnit.get(r.unit.id).kps.push(r.kp);
  }
  return `
    <div class="card retest-card" data-retest-list>
      <div class="mp-head">${icon('clock')} 保持测试到期 <span class="mp-sub">${list.length} 个要点过门槛已满 12 小时——用偏难题复核一次：过了继续保持「已掌握」，没过压回「在学」。</span></div>
      <div class="retest-rows">
        ${Array.from(byUnit.values()).map(({ unit, kps }) => `
          <div class="retest-row">
            <div class="retest-main">
              <b>${esc(unit.title)}</b>
              <span class="muted">${kps.length} 个要点：${esc(kps.map((k) => `「${k.slice(0, 22)}${k.length > 22 ? '…' : ''}」`).join('、'))}</span>
            </div>
            <a class="btn accent sm" href="#/practice?unit=${esc(unit.id)}&retest=1">${icon('target')} 开始保持测试</a>
          </div>`).join('')}
      </div>
    </div>`;
}

function summaryHTML() {
  const due = dueCards().length;
  const openWrongs = state.wrongs.filter((w) => !w.fixed).length;
  return `
    <div class="card sum-card">
      <div class="sum-ico" style="background:var(--accent-soft);color:var(--accent)">${icon('layers')}</div>
      <div><div class="sum-num">${due}</div><div class="sum-label">现在到期，该复习了</div></div>
    </div>
    <div class="card sum-card">
      <div class="sum-ico" style="background:var(--jade-soft);color:var(--jade)">${icon('award')}</div>
      <div><div class="sum-num">${masteredCount()}<small style="font-size:14px;color:var(--muted);font-weight:400"> / ${state.cards.length}</small></div><div class="sum-label">已掌握的卡片</div></div>
    </div>
    <div class="card sum-card">
      <div class="sum-ico" style="background:var(--amber-soft);color:var(--amber)">${icon('alert')}</div>
      <div><div class="sum-num">${openWrongs}</div><div class="sum-label">待订正的错题</div></div>
    </div>`;
}

function flashHTML() {
  const card = findCard(R.queue[R.idx]);
  if (!card) return '';
  const unit = card.unitId ? getUnit(card.unitId) : null;
  return `
    <div class="flash" id="flash">
      <div class="flash-inner">
        <div class="flash-face flash-front">
          <div class="flash-tag"><span class="tag accent">${esc(card.tag || '卡片')}</span></div>
          <div class="flash-src">${esc(unit?.title || '')}</div>
          <p class="flash-q">${esc(card.front)}</p>
          <div class="flash-hint"><kbd>Space</kbd> 或点一下，显示答案</div>
        </div>
        <div class="flash-face flash-back">
          <div class="flash-tag"><span class="tag jade">${icon('eye')} 答案</span></div>
          <div class="flash-src">${esc(unit?.title || '')}</div>
          <div class="flash-a-label">参考答案</div>
          <div class="flash-a">${esc(card.back || '（没有写答案——凭记忆讲一遍也行）')}</div>
          <div class="flash-hint"><kbd>1</kbd>–<kbd>4</kbd> 按实际情况评分，决定下次什么时候再见</div>
        </div>
      </div>
    </div>
    <div class="grade-row" id="grade-row" style="visibility:hidden">
      ${GRADE_META.map((g) => `<button class="grade-btn g${g.g}" data-grade="${g.g}" type="button"><b>${g.label}</b><span>${previewInterval(card, g.g)}</span></button>`).join('')}
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:14px;font-size:12.5px;color:var(--muted)">
      <span>第 ${R.idx + 1} / ${R.queue.length} 张</span>
      <span>这一轮已过 ${R.reviewed} 张 · 连续学习 ${streak()} 天</span>
    </div>`;
}

function doneHTML() {
  const c = R.counts;
  const total = c[0] + c[1] + c[2] + c[3];
  return `
    <div class="card rev-done">
      <div class="big-ico">${icon(total ? 'check' : 'clock')}</div>
      <h3>${total ? '这一轮复习清完了' : '现在没有到期的卡片'}</h3>
      <p>${total ? `过了 ${total} 张：忘了 ${c[0]} · 模糊 ${c[1]} · 记得 ${c[2]} · 秒答 ${c[3]}。忘了的 10 分钟后会再出现，其余按间隔推到后面了。` : '去写题或讲回去，新的错题和追问会自动变成卡片回来找你。'}</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
        <a class="btn accent" href="#/studio">${icon('video')} 去讲回去</a>
        <a class="btn" href="#/practice">${icon('practice')} 去写题</a>
        ${total ? `<button class="btn ghost" id="btn-again-due" type="button">${icon('refresh')} 看看还有没有到期的</button>` : ''}
      </div>
    </div>`;
}

function listsHTML() {
  const wrongs = state.wrongs.slice(0, 30);
  const cards = [...state.cards].sort((a, b) => a.due - b.due).slice(0, 40);
  return `
    <div class="card list-card">
      <h3>${icon('alert')} 错题本 <span class="count">${state.wrongs.length}</span></h3>
      ${wrongs.length ? wrongs.map((w) => `
        <div class="card-row" data-wrong="${esc(w.id)}">
          <div class="cr-main">
            <div class="cr-front" style="${w.fixed ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(w.stem)}</div>
            <div class="cr-back">${w.errorType ? `<span class="tag err-type">${esc(w.errorType)}</span> ` : ''}你答：${esc(w.given || '未作答')}<br>正确：${esc(w.correct)}</div>
          </div>
          <div class="cr-side">
            ${w.fixed ? '<span class="tag jade">已订正</span>' : `<button class="icon-x" type="button" data-fix title="标记已订正">${icon('check')}</button>`}
            <button class="icon-x" type="button" data-delw title="删除错题">${icon('x')}</button>
          </div>
        </div>`).join('') : `<div class="empty">${icon('check')}还没有错题。去写题试试。</div>`}
      ${state.wrongs.length > 30 ? `<div class="muted" style="font-size:12px;margin-top:8px">只显示最近 30 条，共 ${state.wrongs.length} 条</div>` : ''}
    </div>
    <div class="card list-card">
      <h3>${icon('layers')} 全部卡片 <span class="count">${state.cards.length}</span></h3>
      ${cards.length ? cards.map((c) => {
        const due = c.due <= Date.now();
        return `
        <div class="card-row" data-card="${esc(c.id)}">
          <div class="cr-main">
            <div class="cr-front">${esc(c.front)}</div>
            <div class="cr-back">${esc(c.back)}</div>
          </div>
          <div class="cr-side">
            <span class="tag ${c.tag === '追问' ? 'accent' : c.tag === '错题' ? 'amber' : ''}">${esc(c.tag || '卡片')}</span>
            <span class="due-in ${due ? 'now' : ''}">${due ? '现在' : dueText(c.due)}</span>
            <button class="icon-x" type="button" data-delc title="删除卡片">${icon('x')}</button>
          </div>
        </div>`;
      }).join('') : `<div class="empty">${icon('layers')}还没有卡片。做错的题、没答好的追问会自动生成卡片。</div>`}
      ${state.cards.length > 40 ? `<div class="muted" style="font-size:12px;margin-top:8px">按到期时间显示前 40 张，共 ${state.cards.length} 张</div>` : ''}
    </div>`;
}

function paintFlash() {
  const page = R.page;
  const area = page.querySelector('#flash-area');
  if (!area) return;
  if (R.idx >= R.queue.length) {
    area.innerHTML = doneHTML();
    page.querySelector('#btn-again-due')?.addEventListener('click', startSession);
    return;
  }
  area.innerHTML = flashHTML();
  R.flipped = false;
  const flash = area.querySelector('#flash');
  flash.addEventListener('click', reveal);
  area.querySelectorAll('[data-grade]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    grade(Number(btn.dataset.grade));
  }));
}

function reveal() {
  const flash = R.page?.querySelector('#flash');
  if (!flash || R.flipped) return;
  R.flipped = true;
  flash.classList.add('flipped');
  const row = R.page.querySelector('#grade-row');
  if (row) row.style.visibility = 'visible';
}

function grade(g) {
  if (!R.flipped) { toast('先看答案，再给自己评分', 'ok', 1500); return; }
  const id = R.queue[R.idx];
  if (!id) return;
  gradeCard(id, g);
  R.counts[g] = (R.counts[g] || 0) + 1;
  R.reviewed++;
  R.idx++;
  // 强化：忘了的卡片 10 分钟后到期，不在本轮立刻重复
  paintFlash();
  refreshChrome();
}

function refreshChrome() {
  const page = R.page;
  if (!page) return;
  const sum = page.querySelector('#rev-summary');
  if (sum) sum.innerHTML = summaryHTML();
  const lists = page.querySelector('#rev-lists');
  if (lists) { lists.innerHTML = listsHTML(); bindLists(); }
  if (ctx.refreshBadges) ctx.refreshBadges();
}

function bindLists() {
  const lists = R.page.querySelector('#rev-lists');
  if (!lists) return;
  lists.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => {
    resolveWrong(b.closest('[data-wrong]').dataset.wrong);
    toast('已标记订正');
    refreshChrome();
  }));
  lists.querySelectorAll('[data-delw]').forEach((b) => b.addEventListener('click', () => {
    deleteWrong(b.closest('[data-wrong]').dataset.wrong);
    refreshChrome();
  }));
  lists.querySelectorAll('[data-delc]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.closest('[data-card]').dataset.card;
    const card = findCard(id);
    if (!card) return;
    const ok = await confirmDialog({ title: '删除这张卡片？', message: `「${esc(card.front.slice(0, 40))}…」删除后不会再出现在复习里。`, okText: '删除', danger: true });
    if (!ok) return;
    deleteCard(id);
    refreshChrome();
  }));
}

function startSession() {
  R.queue = dueCards().map((c) => c.id);
  R.idx = 0; R.flipped = false; R.reviewed = 0; R.counts = { 0: 0, 1: 0, 2: 0, 3: 0 };
  paintFlash();
  refreshChrome();
}

export async function render(page) {
  R.page = page;
  R.queue = dueCards().map((c) => c.id);
  R.idx = 0; R.flipped = false; R.reviewed = 0; R.counts = { 0: 0, 1: 0, 2: 0, 3: 0 };

  page.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Review · 间隔重复</div>
        <h1 class="page-title">复习</h1>
        <p class="page-sub">错题和追问都变成了卡片。按「忘了 / 模糊 / 记得 / 秒答」评分，它会在你快忘记的时候再回来。</p>
      </div>
    </div>
    <div class="rev-summary" id="rev-summary">${summaryHTML()}</div>
    <div id="mp-area">${masteryPathHTML()}</div>
    ${retestHTML()}
    <div id="flash-area"></div>
    <div class="lists-grid" id="rev-lists">${listsHTML()}</div>`;

  page.querySelectorAll('[data-go-unit]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    setCurrentUnit(a.dataset.goUnit);
    location.hash = '#/flow';
  }));
  paintFlash();
  bindLists();

  R.onKey = (e) => {
    if (document.querySelector('.modal-mask')) return;
    const tag = document.activeElement?.tagName || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if (e.key === ' ' || e.code === 'Space') {
      if (R.idx < R.queue.length) { e.preventDefault(); reveal(); }
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      if (R.idx < R.queue.length && R.flipped) { e.preventDefault(); grade(Number(e.key) - 1); }
    }
  };
  document.addEventListener('keydown', R.onKey);
}

export function unmount() {
  if (R.onKey) { document.removeEventListener('keydown', R.onKey); R.onKey = null; }
  R.page = null;
}
