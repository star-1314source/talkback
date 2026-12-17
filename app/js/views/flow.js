// 今天 · 三段式学习流程入口
import {
  state, createUnit, currentUnit, getUnit, setCurrentUnit, updateUnit, toggleClassDone,
  deleteUnit, unitStage, unitMastery, streak, dueCards, todaySeconds, saveNow, log,
} from '../store.js';
import { getEnv, checkOpenmaic, aiStatusText, aiReady } from '../ai.js';
import { icon, esc, toast, modal, confirmDialog, ring, debounce, fmtDate, fmtDur, fmtClock, SUBJECTS, snip } from '../util.js';
import { ctx } from '../ctx.js';

let notesTimer = null;

function saveNotes(unitId, value) {
  if (notesTimer) clearTimeout(notesTimer);
  notesTimer = setTimeout(() => { updateUnit(unitId, { notes: value }); }, 400);
}

function composerHTML(defaultSubject = '') {
  return `
    <div class="composer card" data-composer>
      <div class="composer-head">
        <h2>开一个新专题</h2>
        <span>一节课的量就好，别贪多</span>
      </div>
      <div class="composer-grid">
        <div class="field">
          <label>学科</label>
          <div class="chips" data-chips>
            ${SUBJECTS.map((s) => `<button type="button" class="chip ${s === (defaultSubject || SUBJECTS[0]) ? 'on' : ''}" data-subject="${esc(s)}">${esc(s)}</button>`).join('')}
          </div>
        </div>
        <div class="field">
          <label for="cp-title">要学什么主题</label>
          <input class="input" id="cp-title" data-title maxlength="60" placeholder="例如：热力学第二定律 / 矩阵乘法 / 链表反转" autocomplete="off">
        </div>
        <div class="field full">
          <label for="cp-goal">这次想弄懂什么（可选）</label>
          <input class="input" id="cp-goal" data-goal maxlength="120" placeholder="例如：能分清克劳修斯表述和开尔文表述，并解释冰箱为什么不违反第二定律" autocomplete="off">
        </div>
      </div>
      <div class="composer-foot">
        <span class="composer-hint">${icon('info')} 建好后按「上课 → 写题 → 讲回去」走一遍，最后用复习卡片收尾。</span>
        <button class="btn accent lg" type="button" data-create>${icon('plus')} 开课，走起来</button>
      </div>
    </div>`;
}

function bindComposer(root, onDone) {
  const box = root && root.matches && root.matches('[data-composer]') ? root : root?.querySelector('[data-composer]');
  if (!box) return;
  let subject = box.querySelector('.chip.on')?.dataset.subject || SUBJECTS[0];
  box.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    box.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
    c.classList.add('on');
    subject = c.dataset.subject;
    box.querySelector('[data-title]')?.focus();
  }));
  const submit = () => {
    const title = box.querySelector('[data-title]').value.trim();
    const goal = box.querySelector('[data-goal]').value.trim();
    if (!title) { toast('先写下要学的主题', 'err'); box.querySelector('[data-title]').focus(); return; }
    try {
      const unit = createUnit({ subject, title, goal });
      toast('专题建好了，先去上课吧');
      if (onDone) onDone(unit); else ctx.rerender();
    } catch (e) { toast(e.message, 'err'); }
  };
  box.querySelector('[data-create]').addEventListener('click', submit);
  box.querySelectorAll('input').forEach((inp) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
}

function stepState(done) {
  return done ? 'done' : '';
}

function pipelineHTML(unit) {
  const st = unitStage(unit);
  const quiz = st.quizzes[0] || null;
  const rep = st.lastReport || null;
  const env = getEnv();
  const openmaicUrl = state.settings.openmaicUrl || env.openmaic?.url || 'http://localhost:3000';
  const alive = env.openmaic?.alive;
  const notes = unit.notes || '';
  const cueCount = notes.split('\n').map((s) => s.trim()).filter(Boolean).length;

  return `
    <div class="pipeline">
      <!-- ① 上课 -->
      <section class="step ${stepState(st.classDone)}" data-step="class">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span class="step-no">1</span>
          ${st.classDone ? `<span class="tag jade">${icon('check')} 已上完</span>` : `<span class="tag">待上课</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 01 · 上课</div>
          <div class="step-title">先听一遍</div>
        </div>
        <p class="step-desc">去 OpenMAIC 生成一堂课，把新知识先过一遍。不用全懂，<b>带着问题去写题</b>。</p>
        <div class="step-body">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn primary sm" href="${esc(openmaicUrl)}" target="_blank" rel="noopener" data-openmaic>${icon('external')} 去 OpenMAIC 上课</a>
            <button class="btn sm ${st.classDone ? 'ghost' : 'soft'}" type="button" data-toggle-class>${st.classDone ? '取消完成' : '标记上完了'}</button>
          </div>
          <div class="composer-hint" data-om-status style="margin-top:-2px">
            <span class="dot" style="width:6px;height:6px;border-radius:50%;background:${alive ? 'var(--jade)' : 'var(--amber)'};display:inline-block"></span>
            <span>${alive ? 'OpenMAIC 在线' : '没检测到 OpenMAIC 在运行，先双击桌面的「启动OpenMAIC.bat」；也可以直接跳过这步'}</span>
          </div>
          <details class="step-question">
            <summary>上课时顺手记要点 ${cueCount ? `（已记 ${cueCount} 条）` : ''}</summary>
            <textarea class="textarea" data-notes placeholder="每行一条，写给自己看就行：&#10;1. 第二定律说的是过程的方向性&#10;2. 克劳修斯表述、开尔文表述&#10;3. 熵增原理只对孤立系统成立">${esc(notes)}</textarea>
            <div style="font-size:12px;color:var(--muted);margin-top:6px">这些要点会出现在出题依据和录制棚的提示卡里。</div>
          </details>
        </div>
      </section>

      <!-- ② 写题 -->
      <section class="step ${stepState(st.quizDone)}" data-step="quiz">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span class="step-no">2</span>
          ${st.quizDone ? `<span class="tag jade">${icon('check')} 已练习</span>` : `<span class="tag">待写题</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 02 · 写题</div>
          <div class="step-title">写几道题</div>
        </div>
        <p class="step-desc">AI 围绕这个专题出 5 道题。做错的题自动进<b>错题本</b>，并变成<b>复习卡片</b>。</p>
        <div class="step-body">
          ${st.quizDone ? `
            <div class="step-stat">${icon('practice')} 最近一次 <b>${quiz.score}</b> 分 · 共练 ${st.quizzes.length} 次${unit.quizIds.length > 1 ? ` · 最好 <b>${st.bestQuiz}</b>` : ''}</div>` : ''}
          <div class="step-actions">
            <a class="btn ${st.quizDone ? '' : 'primary'} sm" href="#/practice?unit=${esc(unit.id)}">${icon('practice')} ${st.quizDone ? '再练一组' : '开始写题'}</a>
            ${st.quizDone ? `<a class="btn ghost sm" href="#/review">看错题</a>` : ''}
          </div>
        </div>
      </section>

      <!-- ③ 讲回去 -->
      <section class="step ${stepState(st.talkDone)}" data-step="talk">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span class="step-no">3</span>
          ${st.talkDone ? `<span class="tag jade">${icon('check')} 已讲 ${st.reports.length} 次</span>` : `<span class="tag">待开讲</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 03 · 讲回去</div>
          <div class="step-title">讲给 AI 听</div>
        </div>
        <p class="step-desc">打开摄像头，把学到的讲给 AI 学生听。它会告诉你哪里听懂了、哪里跟丢了、还想追问什么。</p>
        <div class="step-body">
          ${rep ? `<div class="step-stat">${icon('sparkle')} 上次 <b>${rep.score}</b> 分 · ${fmtDate(rep.createdAt)} · ${fmtDur(rep.durationSec)}</div>` : ''}
          <div class="step-actions">
            <a class="btn ${st.talkDone ? '' : 'accent'} sm" href="#/studio?unit=${esc(unit.id)}">${icon('video')} ${st.talkDone ? '再讲一遍' : '打开录制棚'}</a>
            ${rep ? `<a class="btn ghost sm" href="#/report?id=${esc(rep.id)}">看上次报告</a>` : ''}
          </div>
        </div>
      </section>
    </div>`;
}

function unitRowHTML(u, isCurrent) {
  const st = unitStage(u);
  const m = unitMastery(u);
  const done = [st.classDone, st.quizDone, st.talkDone];
  return `
    <div class="card unit-row ${isCurrent ? 'current' : ''}" data-unit="${esc(u.id)}" role="button" tabindex="0">
      <div class="u-steps" title="上课 / 写题 / 讲回去">
        ${done.map((d) => `<span class="u-dot ${d ? 'on' : ''}"></span>`).join('')}
      </div>
      <div class="u-main">
        <div class="u-title">${esc(u.title)}</div>
        <div class="u-meta">
          <span class="tag">${esc(u.subject)}</span>
          ${st.bestQuiz != null ? `<span>写题 ${st.bestQuiz} 分</span>` : ''}
          ${st.lastReport ? `<span>讲解 ${st.lastReport.score} 分</span>` : ''}
          <span>${fmtDate(u.createdAt)}</span>
        </div>
      </div>
      <div class="mini-ring">${ring(m.score, { size: 46, stroke: 4 })}</div>
      <button class="icon-x u-del" type="button" data-del title="删除专题">${icon('trash')}</button>
    </div>`;
}

export async function render(page) {
  const unit = currentUnit();
  const units = state.units;
  const env = getEnv();
  const due = dueCards().length;
  const st = streak();

  const hero = `
    <header class="hero ${unit ? 'slim' : ''}">
      <div class="eyebrow">Feynman Loop · 费曼闭环</div>
      <h1 class="hero-title">讲明白了，<br><em>才算学会</em>。</h1>
      <p class="hero-sub">先上课，再写题，最后打开摄像头把知识讲给 AI 学生听——它会像真人一样追问、纠错、告诉你哪里没讲透。</p>
      <div class="hero-line">
        <b>① 上课</b><i></i><b>② 写题</b><i></i><b>③ 讲回去</b><i></i><b>④ 复习</b>
        <i></i><span>${units.length} 个专题 · 连续 ${st} 天 · 待复习 ${due} 张</span>
      </div>
    </header>`;

  let content = '';
  if (!unit) {
    content = `
      <div data-slot="composer">${composerHTML()}</div>
      <div class="sec">
        <div class="card panel" style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;justify-content:space-between">
          <div style="min-width:240px;flex:1">
            <div class="eyebrow" style="margin-bottom:4px">${aiReady() ? 'Preview · 先看看效果' : 'No Key? 先逛逛'}</div>
            <div class="serif" style="font-size:19px;font-weight:700;line-height:1.5">${aiReady() ? '先看一份示例反馈报告，再开始第一讲。' : '还没配置模型？先看一份示例反馈报告。'}</div>
            <div class="muted" style="font-size:13.5px;margin-top:4px">用一段“讲热力学第二定律”的示例讲稿生成，完整展示 AI 学生能听出什么。</div>
          </div>
          <a class="btn" href="#/report?demo=1">${icon('sparkle')} 看示例报告</a>
        </div>
      </div>`;
  } else {
    const m = unitMastery(unit);
    content = `
      <div class="sec-head">
        <h2>正在学 <span class="count">${esc(unit.subject)}</span></h2>
        <div style="display:flex;gap:8px">
          <button class="btn sm" type="button" data-new-unit>${icon('plus')} 开新专题</button>
        </div>
      </div>
      <div class="card unit-hero">
        <div class="unit-top">
          <div style="min-width:0;flex:1">
            <h2 class="unit-topic">${esc(unit.title)}</h2>
            <div class="unit-meta">
              <span class="tag">${esc(unit.subject)}</span>
              <span class="muted" style="font-size:12.5px">创建于 ${fmtDate(unit.createdAt)}</span>
              ${unit.goal ? `<span class="muted" style="font-size:12.5px;flex-basis:100%;margin-top:2px">目标：${esc(unit.goal)}</span>` : ''}
            </div>
          </div>
          <div class="unit-mastery">
            <div class="ring-wrap">
              ${ring(m.score, { size: 78, stroke: 7 })}
              <div class="ring-label">掌握度 · ${m.level}</div>
            </div>
          </div>
        </div>
        ${pipelineHTML(unit)}
      </div>
      ${units.length > 1 ? `
        <div class="sec-head"><h2>其他专题 <span class="count">${units.length}</span></h2></div>
        <div class="unit-list" data-units>
          ${units.filter((u) => u.id !== unit.id).map((u) => unitRowHTML(u, false)).join('')}
        </div>` : ''}`;
  }

  page.innerHTML = `${hero}${content}`;

  // ---------- 事件绑定 ----------
  if (!unit) {
    bindComposer(page.querySelector('[data-composer]'));
    return;
  }

  const cur = unit;
  page.querySelector('[data-new-unit]')?.addEventListener('click', () => {
    const m = modal({
      title: '开一个新专题',
      wide: true,
      body: composerHTML(cur.subject),
    });
    bindComposer(m.body, (u) => { m.close(); ctx.rerender(); });
    setTimeout(() => m.body.querySelector('[data-title]')?.focus(), 50);
  });

  // ① 上课
  page.querySelector('[data-openmaic]')?.addEventListener('click', () => {
    log('class-open', cur.id);
  });
  page.querySelector('[data-toggle-class]')?.addEventListener('click', () => {
    const next = !cur.classDone;
    toggleClassDone(cur.id, next);
    toast(next ? '已标记上完课' : '已取消「上完课」标记');
    ctx.rerender();
  });
  const notesEl = page.querySelector('[data-notes]');
  if (notesEl) {
    notesEl.addEventListener('input', () => {
      saveNotes(cur.id, notesEl.value);
      const sum = notesEl.closest('details')?.querySelector('summary');
      const n = notesEl.value.split('\n').map((s) => s.trim()).filter(Boolean).length;
      if (sum) sum.textContent = `上课时顺手记要点 ${n ? `（已记 ${n} 条）` : ''}`;
    });
    notesEl.addEventListener('blur', () => { if (notesTimer) clearTimeout(notesTimer); updateUnit(cur.id, { notes: notesEl.value }); });
  }

  // 专题切换 / 删除
  page.querySelectorAll('[data-unit]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) return;
      saveNow();
      setCurrentUnit(row.dataset.unit);
      ctx.rerender();
    });
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') row.click(); });
    row.querySelector('[data-del]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const u = getUnit(row.dataset.unit);
      if (!u) return;
      const ok = await confirmDialog({
        title: '删除这个专题？', danger: true, okText: '删除',
        message: `「${esc(u.title)}」以及它的 ${u.quizIds.length} 次练习、${u.reportIds.length} 份讲解报告和相关复习卡片都会被删除，无法恢复。`,
      });
      if (!ok) return;
      deleteUnit(u.id);
      toast('已删除');
      ctx.rerender();
    });
  });

  // 静默刷新 OpenMAIC 在线状态
  if (env.mode === 'server') {
    checkOpenmaic().then((j) => {
      const el = page.querySelector('[data-om-status]');
      if (!el) return;
      const dot = el.querySelector('span');
      const txt = el.querySelectorAll('span')[1];
      if (dot && txt) {
        dot.style.background = j.alive ? 'var(--jade)' : 'var(--amber)';
        txt.textContent = j.alive ? 'OpenMAIC 在线' : '没检测到 OpenMAIC 在运行，先双击桌面的「启动OpenMAIC.bat」；也可以直接跳过这步';
      }
    }).catch(() => {});
  }
}

export function unmount() {
  if (notesTimer) { clearTimeout(notesTimer); notesTimer = null; }
}
