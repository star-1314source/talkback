// 今天 · 三段式学习流程入口
import {
  state, createUnit, currentUnit, getUnit, setCurrentUnit, updateUnit, toggleClassDone,
  deleteUnit, unitStage, unitMastery, streak, dueCards, todaySeconds, saveNow, log,
  unitMemory, deleteMemory, removeKeypoint, MEMORY_KINDS, kpStatOf, kpLabel, kpGatePassed,
  unitMaterials, addMaterial, removeMaterial, memoryTraces, synthesizeProfile,
} from '../store.js';
import { getEnv, checkOpenmaic, aiStatusText, aiReady } from '../ai.js';
import { icon, esc, toast, modal, confirmDialog, ring, debounce, fmtDate, fmtDur, fmtClock, SUBJECTS, snip } from '../util.js';
import { ctx } from '../ctx.js';
import { openImportModal } from './classroom.js';

let notesTimer = null;

function saveNotes(unitId, value) {
  if (notesTimer) clearTimeout(notesTimer);
  notesTimer = setTimeout(() => { updateUnit(unitId, { notes: value }); }, 400);
}

function subjectList(extra = '') {
  const out = [];
  const add = (s) => { s = String(s || '').trim(); if (s && !out.includes(s)) out.push(s); };
  SUBJECTS.forEach(add);
  (state.units || []).forEach((u) => add(u.subject));
  add(extra);
  return out;
}

function composerHTML(defaultSubject = '') {
  const subs = subjectList(defaultSubject);
  const picked = defaultSubject || subs[0];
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
            ${subs.map((s) => `<button type="button" class="chip ${s === picked ? 'on' : ''}" data-subject="${esc(s)}">${esc(s)}</button>`).join('')}
            <button type="button" class="chip chip-new" data-new-subject>${icon('plus')} 新建学科</button>
          </div>
          <div class="subject-new" data-subject-new hidden>
            <input class="input" data-subject-input maxlength="16" placeholder="输入新学科名，例如：化学 / 英语 / 生物" autocomplete="off">
            <button type="button" class="btn sm" data-subject-ok>确定</button>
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
  const chips = box.querySelector('[data-chips]');
  const newBtn = box.querySelector('[data-new-subject]');
  const newWrap = box.querySelector('[data-subject-new]');
  const newInput = box.querySelector('[data-subject-input]');
  const selectChip = (chip) => {
    chips.querySelectorAll('.chip').forEach((x) => x.classList.remove('on'));
    chip.classList.add('on');
    subject = chip.dataset.subject;
  };
  chips.querySelectorAll('.chip[data-subject]').forEach((c) => c.addEventListener('click', () => {
    selectChip(c);
    box.querySelector('[data-title]')?.focus();
  }));
  const closeNewSubject = () => {
    if (newWrap) newWrap.hidden = true;
    if (newInput) newInput.value = '';
  };
  const addSubject = () => {
    const name = (newInput?.value || '').trim().replace(/\s+/g, ' ');
    if (!name) { toast('先写下学科名称', 'err'); newInput?.focus(); return; }
    if (name.length > 16) { toast('学科名别超过 16 个字', 'err'); newInput?.focus(); return; }
    let chip = [...chips.querySelectorAll('.chip[data-subject]')].find((c) => c.dataset.subject === name);
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip chip-custom';
      chip.dataset.subject = name;
      chip.textContent = name;
      chip.title = '自定义学科';
      chips.insertBefore(chip, newBtn);
      chip.addEventListener('click', () => { selectChip(chip); box.querySelector('[data-title]')?.focus(); });
    }
    selectChip(chip);
    closeNewSubject();
    box.querySelector('[data-title]')?.focus();
  };
  newBtn?.addEventListener('click', () => {
    if (!newWrap) return;
    newWrap.hidden = false;
    newInput?.focus();
  });
  box.querySelector('[data-subject-ok]')?.addEventListener('click', addSubject);
  newInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addSubject(); }
    if (e.key === 'Escape') closeNewSubject();
  });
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

function kpCardHTML(unit) {
  const kps = unit.keypoints || [];
  if (!kps.length) return '';
  let mastered = 0;
  for (const k of kps) if (kpGatePassed(kpStatOf(unit.id, k))) mastered += 1;
  return `
    <div class="kp-card" data-kp>
      <div class="kp-head">${icon('lightbulb')} 知识清单 <span class="count">${kps.length}</span><span class="kp-sub">收自课堂 · 出题、开讲、复盘都用它 · 已过门槛 ${mastered}/${kps.length}</span></div>
      <div class="kp-list">
        ${kps.map((k, i) => {
          const s = kpStatOf(unit.id, k);
          const label = kpLabel(s);
          const cls = label === '已掌握' ? 'done' : label === '在学' ? 'doing' : '';
          return `<div class="kp-item" data-kp-row="${i}">
            <span class="kp-num">${String(i + 1).padStart(2, '0')}</span>
            <span class="kp-text">${esc(k)}</span>
            <span class="kp-mastery ${cls}" title="掌握度 ${s.score} · 连对 ${s.streak} · 偏难题答对 ${s.hardCorrect}${s.gateAt ? ' · 已过门槛' : ''}">${cls === 'done' ? icon('check') : ''}${label === '未开始' ? '—' : s.score}</span>
            <button type="button" class="kp-x" data-del-kp="${i}" title="删掉这条">${icon('x')}</button>
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

const TRACE_SRC = { report: '讲评', quiz: '错题', correction: '订正', retest: '保持测试', manual: '手工', auto: '自动' };
function traceKindLabel(kind) {
  const [src, k] = String(kind || '').split(':');
  const s = TRACE_SRC[src] || src || '记录';
  return `${s}${k === 'error' ? ' · 误区' : k === 'gap' ? ' · 盲点' : ''}`;
}

function memoryHTML(unit) {
  const all = unitMemory(unit.id);
  const mem = all.slice(0, 6);
  return `
    <div class="mem-card" data-memory>
      <div class="mem-head">
        <div class="mem-title">${icon('brain')} AI 学生记住的 <span class="count">${all.length}</span></div>
        <span class="mem-sub">L2 事实 · 每条都能展开证据链 · 下次出题和讲评会按需召回</span>
      </div>
      ${mem.length ? `<div class="mem-list">
        ${mem.map((m) => {
          const k = MEMORY_KINDS[m.kind] || MEMORY_KINDS.gap;
          const traces = memoryTraces(m);
          const ev = m.evidence || (m.traceIds && m.traceIds.length) || 1;
          return `<div class="mem-item">
            <span class="tag ${k.tag}">${k.label}</span>
            <span class="mem-text">${esc(m.text)}${m.detail ? `<em class="mem-detail">→ ${esc(m.detail)}</em>` : ''}
              ${m.conflict ? `<span class="tag amber mem-flag">待复核：与旧说法冲突</span>` : ''}
              <details class="mem-ev"><summary>证据 ×${ev}${m.updatedAt ? ` · ${fmtDate(m.updatedAt)}` : ''}</summary>
                <ul class="mem-ev-list">
                  ${traces.length ? traces.map((t) => `<li><span class="muted">${fmtDate(t.createdAt)} · ${traceKindLabel(t.kind)}</span>${t.quote ? `「${esc(t.quote)}」` : ''}${t.detail ? ` → ${esc(t.detail)}` : ''}</li>`).join('') : '<li class="muted">早期记录：还没拆分原始证据</li>'}
                </ul>
              </details>
            </span>
            <button type="button" class="kp-x" data-del-mem="${esc(m.id)}" title="忘掉这条">${icon('x')}</button>
          </div>`;
        }).join('')}
        ${all.length > mem.length ? `<div class="mem-more">还有 ${all.length - mem.length} 条，先进去复习一遍再回来看。</div>` : ''}
      </div>` : `<div class="mem-empty">讲完一遍、做完一组题，这里会自动记下你「没讲清」和「做错」的地方——下次出题与讲评优先照顾它们。</div>`}
    </div>`;
}

function pipelineHTML(unit) {
  const st = unitStage(unit);
  const quiz = st.quizzes[0] || null;
  const rep = st.lastReport || null;
  const env = getEnv();
  const alive = env.openmaic?.alive;
  const notes = unit.notes || '';
  const cueCount = notes.split('\n').map((s) => s.trim()).filter(Boolean).length;
  const unitCards = state.cards.filter((c) => c.unitId === unit.id).length;
  const reviewDone = unitCards > 0 && st.dueUnit === 0;
  const dueAll = dueCards().length;
  const mats = unitMaterials(unit);

  return `
    <div class="pipeline">
      <!-- ① 上课 -->
      <section class="step ${stepState(st.classDone)}" data-step="class">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <span class="step-no">1</span>
          ${st.classDone ? `<span class="tag jade">${icon('check')} 已收进课堂</span>` : `<span class="tag">待上课</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 01 · 上课</div>
          <div class="step-title">先听一遍</div>
        </div>
        <p class="step-desc">站内直接打开 <b>OpenMAIC</b> 的互动课堂；听完把大纲或笔记<b>收进来</b>，AI 整理成这节的知识清单。</p>
        <div class="step-body">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn primary sm" href="#/classroom?unit=${esc(unit.id)}">${icon('chalkboard')} 进入课堂</a>
            <button class="btn soft sm" type="button" data-import-class>${icon('inbox')} 收进来</button>
            <button class="btn ghost sm" type="button" data-toggle-class title="不经过 OpenMAIC、自己记了要点也可以直接标记">${st.classDone ? '取消完成' : '标记上完'}</button>
          </div>
          <div class="composer-hint" data-om-status>
            <span class="dot" style="width:6px;height:6px;border-radius:50%;background:${alive ? 'var(--jade)' : 'var(--amber)'};display:inline-block"></span>
            <span>${alive ? 'OpenMAIC 在线，可直接内嵌上课' : '没检测到 OpenMAIC 在运行，点「进入课堂」会教你怎么启动；也可以直接跳过这步'}</span>
          </div>
          <details class="step-question">
            <summary>上课时顺手记要点 ${cueCount ? `（已记 ${cueCount} 条）` : ''}</summary>
            <textarea class="textarea" data-notes placeholder="每行一条，写给自己看就行：&#10;1. 第二定律说的是过程的方向性&#10;2. 克劳修斯表述、开尔文表述&#10;3. 熵增原理只对孤立系统成立">${esc(notes)}</textarea>
            <div style="font-size:12px;color:var(--muted);margin-top:6px">这些要点会出现在出题依据和录制棚的提示卡里。</div>
          </details>
          <details class="step-question" data-materials>
            <summary>课程资料 · 知识库 ${mats.length ? `（已挂 ${mats.length} 份）` : ''}</summary>
            <div class="mat-add">
              <input class="input" data-mat-title maxlength="60" placeholder="资料标题（可选），例如：第 3 章讲义 / 课堂总结" autocomplete="off">
              <textarea class="textarea" data-mat-text placeholder="粘贴讲义、课件要点或任何要当作依据的文字；出题时会按相关度检索并在解析里标出处 [K#]。"></textarea>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <span class="muted" style="font-size:12px">最多 3 万字一份，只存在本机</span>
                <button class="btn soft sm" type="button" data-add-mat>${icon('plus')} 存进知识库</button>
              </div>
            </div>
            ${mats.length ? `<div class="mat-list">
              ${mats.map((mat) => `<div class="mat-item">
                <span class="mat-title">${icon('bookOpen')} ${esc(mat.title)}</span>
                <span class="mat-snip">${esc(snip(mat.text.replace(/\s+/g, ' '), 54))}</span>
                <button class="kp-x" type="button" data-del-mat="${esc(mat.id)}" title="移除这份资料">${icon('x')}</button>
              </div>`).join('')}
            </div>` : ''}
          </details>
        </div>
      </section>

      <!-- ② 写题 -->
      <section class="step ${stepState(st.quizDone)}" data-step="quiz">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <span class="step-no">2</span>
          ${st.quizDone ? `<span class="tag jade">${icon('check')} 已练习</span>` : `<span class="tag">待写题</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 02 · 写题</div>
          <div class="step-title">写几道题</div>
        </div>
        <p class="step-desc">AI 围绕知识清单出题，还会<b>优先考你之前的薄弱点</b>。做错的自动进错题本并变成卡片。</p>
        <div class="step-body">
          ${st.quizDone ? `
            <div class="step-stat">${icon('practice')} <span>最近一次 <b>${quiz.score}</b> 分 · 共练 ${st.quizzes.length} 次${unit.quizIds.length > 1 ? ` · 最好 <b>${st.bestQuiz}</b>` : ''}</span></div>` : ''}
          <div class="step-actions">
            <a class="btn ${st.quizDone ? '' : 'soft'} sm" href="#/practice?unit=${esc(unit.id)}">${icon('practice')} ${st.quizDone ? '再练一组' : '开始写题'}</a>
            ${st.quizDone ? `<a class="btn ghost sm" href="#/review">看错题</a>` : ''}
          </div>
        </div>
      </section>

      <!-- ③ 讲回去 -->
      <section class="step ${stepState(st.talkDone)}" data-step="talk">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <span class="step-no">3</span>
          ${st.talkDone ? `<span class="tag jade">${icon('check')} 已讲 ${st.reports.length} 次</span>` : `<span class="tag">待开讲</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 03 · 讲回去</div>
          <div class="step-title">讲给 AI 听</div>
        </div>
        <p class="step-desc">打开摄像头，把学到的讲给 AI 学生听。它会告诉你哪里听懂了、哪里跟丢了、还想追问什么。</p>
        <div class="step-body">
          ${rep ? `<div class="step-stat">${icon('sparkle')} <span>上次 <b>${rep.score}</b> 分 · ${fmtDate(rep.createdAt)} · ${fmtDur(rep.durationSec)}</span></div>` : ''}
          <div class="step-actions">
            <a class="btn ${st.talkDone ? '' : 'soft'} sm" href="#/studio?unit=${esc(unit.id)}">${icon('video')} ${st.talkDone ? '再讲一遍' : '打开录制棚'}</a>
            ${rep ? `<a class="btn ghost sm" href="#/report?id=${esc(rep.id)}">看上次报告</a>` : ''}
          </div>
        </div>
      </section>

      <!-- ④ 复习 -->
      <section class="step ${stepState(reviewDone)}" data-step="review">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <span class="step-no">4</span>
          ${reviewDone ? `<span class="tag jade">${icon('check')} 已清空</span>` : st.dueUnit ? `<span class="tag accent">待复习 ${st.dueUnit}</span>` : `<span class="tag">待生成卡片</span>`}
        </div>
        <div>
          <div class="step-kicker">Step 04 · 复习</div>
          <div class="step-title">别忘了回来</div>
        </div>
        <p class="step-desc">错题和追问都成了卡片。按间隔重复，把「见过」变成「记得」。</p>
        <div class="step-body">
          <div class="step-stat">${icon('layers')} <span>本专题 <b>${st.dueUnit}</b> 张 · 全站 <b>${dueAll}</b> 张待复习</span></div>
          <div class="step-actions">
            <a class="btn ${st.dueUnit ? 'soft' : 'ghost'} sm" href="#/review">${icon('review')} ${st.dueUnit ? '去复习' : '打开复习'}</a>
          </div>
        </div>
      </section>
    </div>
    <div class="study-cards">
      ${kpCardHTML(unit)}
      ${memoryHTML(unit)}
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
  synthesizeProfile();
  const unit = currentUnit();
  const units = state.units;
  const env = getEnv();
  const due = dueCards().length;
  const st = streak();

  const hero = `
    <header class="hero ${unit ? 'slim' : ''}">
      <button class="hero-seal" type="button" title="点一下，把标题的字震下来 · 再点复原" aria-label="小彩蛋：把标题的字震下来">讲明白才算学会</button>
      <div class="eyebrow">Feynman Loop · 费曼闭环</div>
      <h1 class="hero-title">讲明白了，<br><em>才算学会</em>。</h1>
      <p class="hero-sub">先在内嵌的 OpenMAIC 课堂听一遍，把课堂收成知识清单；再写题检验、打开摄像头把知识讲给 AI 学生听——它会追问、纠错，把薄弱点记到下一次。</p>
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
              ${m.kpTotal ? `<span class="muted" style="font-size:12.5px">知识要点过门槛 ${m.kpMastered}/${m.kpTotal}</span>` : ''}
              ${m.kpTotal && m.score >= 80 && !m.kpGatePassed ? `<span class="tag amber">门槛未过：压回在学</span>` : ''}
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

  // ① 上课：收进来 / 删要点
  page.querySelector('[data-import-class]')?.addEventListener('click', () => {
    openImportModal(cur.id, { onDone: () => ctx.rerender() });
  });
  page.querySelectorAll('[data-del-kp]').forEach((btn) => btn.addEventListener('click', () => {
    removeKeypoint(cur.id, Number(btn.dataset.delKp));
    toast('已删掉这条要点');
    ctx.rerender();
  }));
  // AI 学生记住的：忘掉某条
  page.querySelectorAll('[data-del-mem]').forEach((btn) => btn.addEventListener('click', () => {
    deleteMemory(btn.dataset.delMem);
    toast('已从记忆里移除');
    ctx.rerender();
  }));
  // 课程资料：存进知识库 / 移除
  page.querySelector('[data-add-mat]')?.addEventListener('click', () => {
    const box = page.querySelector('[data-materials]');
    const title = box?.querySelector('[data-mat-title]')?.value.trim() || '';
    const text = box?.querySelector('[data-mat-text]')?.value.trim() || '';
    if (text.length < 4) { toast('先把资料内容粘贴进来', 'err'); box?.querySelector('[data-mat-text]')?.focus(); return; }
    addMaterial(cur.id, { title, text });
    toast('已存进知识库，出题时会按相关度引用');
    ctx.rerender();
  });
  page.querySelectorAll('[data-del-mat]').forEach((btn) => btn.addEventListener('click', () => {
    removeMaterial(cur.id, btn.dataset.delMat);
    toast('已移除这份资料');
    ctx.rerender();
  }));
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
        txt.textContent = j.alive
          ? (j.embeddable ? 'OpenMAIC 在线，可直接内嵌上课' : 'OpenMAIC 在线（点「进入课堂」查看内嵌设置）')
          : '没检测到 OpenMAIC 在运行，点「进入课堂」会教你怎么启动；也可以直接跳过这步';
      }
    }).catch(() => {});
  }
}

export function unmount() {
  if (notesTimer) { clearTimeout(notesTimer); notesTimer = null; }
}
