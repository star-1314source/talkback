// 写题 · 出题、作答、判分、错题入库、知识点掌握与订正
import {
  state, currentUnit, getUnit, setCurrentUnit, saveQuiz, getReport, getQuiz, memoryPrompt, studyText,
  unitKeypoints, kpStatOf, kpLabel, kpGatePassed, kpDifficultyPlan, recentStems, attachCitations,
  kbChunks, dueRetestKps, applyCorrection, textSimilarity, profilePrompt, synthesizeProfile, DIFFS,
} from '../store.js';
import { genQuiz, gradeQuiz, aiReady } from '../ai.js';
import {
  icon, esc, toast, fmtDate, uid, demoQuiz, snip,
} from '../util.js';
import { ctx } from '../ctx.js';
import { mergedContext } from '../hub.js';

const P = {
  page: null, unitId: null, unit: null,
  phase: 'setup', // setup | loading | quiz | grading | result
  topic: '', subject: '', notes: '', weak: [],
  items: [], answers: {}, idx: 0, results: [], score: 0, comment: {},
  count: 5, difficulty: 'adaptive', demo: false, quizId: null, createdAt: 0,
  startedAt: 0, saving: false,
  kpBefore: {}, kpChanges: [], retest: false, retestActive: false, retestKps: [], corrTry: {},
};

function resetSession() {
  P.phase = 'setup'; P.items = []; P.answers = {}; P.idx = 0; P.results = []; P.score = 0; P.comment = {};
  P.demo = false; P.quizId = null; P.saving = false;
  P.kpBefore = {}; P.kpChanges = []; P.corrTry = {}; P.retestActive = false; P.retestKps = [];
}

function snapshotKp(unit) {
  const out = {};
  for (const k of unitKeypoints(unit)) out[k] = kpStatOf(unit.id, k).score || 0;
  return out;
}

function bestKpFor(unit, text) {
  const kps = unitKeypoints(unit);
  if (!kps.length) return '';
  let best = '', bs = 0;
  for (const k of kps) {
    const s = textSimilarity(k, text);
    if (s > bs) { bs = s; best = k; }
  }
  return bs >= 0.22 ? best : '';
}

function collectWeak(unit, report) {
  if (!unit) return [];
  const q = [P.topic, P.notes, ...(unitKeypoints(unit))].join(' ');
  const out = memoryPrompt(unit.id, q);
  const rep = report || (unit.reportIds.length ? getReport(unit.reportIds[0]) : null);
  if (!rep || !rep.feedback) return out.slice(0, 5);
  const fb = rep.feedback;
  for (const g of fb.gaps || []) if (g.issue) out.push(snip(g.issue, 80));
  for (const e of fb.errors || []) if (e.problem) out.push(snip(e.problem, 80));
  for (const [i, a] of Object.entries(rep.answers || {})) {
    if (a && a.score < 70 && fb.questions?.[i]) out.push(`追问没答好：${snip(fb.questions[i].q, 60)}`);
  }
  return Array.from(new Set(out)).slice(0, 5);
}

function keyOf(i) { return P.items[i].id; }

function correctTextOf(it) {
  if (it.type === 'choice') return `${'ABCD'[it.answer]}. ${it.options[it.answer]}`;
  return it.answer || '';
}

function givenTextOf(it, given) {
  if (it.type === 'choice') return (given == null || given === '') ? '未作答' : `${'ABCD'[given]}. ${it.options[given] ?? ''}`;
  return (given || '').trim() || '未作答';
}

function heuristicGrade(it, answer) {
  const pts = it.keyPoints && it.keyPoints.length ? it.keyPoints : null;
  const ans = String(answer || '');
  if (!ans.trim()) return { score: 0, verdict: '没答到', comment: '没有作答。' };
  if (!pts) return { score: 50, verdict: '差一点', comment: '离线模式无法细判，配置模型后更准。' };
  let hit = 0;
  for (const kp of pts) {
    const words = String(kp).replace(/[，。；、：,.;:()（）]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
    const hitOne = words.some((w) => ans.includes(w)) || ans.includes(String(kp).slice(0, 4));
    if (hitOne) hit++;
  }
  const score = Math.max(0, Math.min(100, Math.round((hit / pts.length) * 100)));
  return {
    score, verdict: score >= 85 ? '答对了' : score >= 60 ? '差一点' : '没答到',
    comment: `离线粗略估算：命中 ${hit}/${pts.length} 个要点；配置模型后可精确判分。`,
  };
}

// ------------------------------ 四个阶段 ------------------------------
function renderSetup() {
  const page = P.page;
  const unit = P.unit;
  const weak = P.weak;
  const kps = unit ? unitKeypoints(unit) : [];
  const plan = unit ? kpDifficultyPlan(unit) : [];
  const dueCount = unit ? dueRetestKps(unit).length : 0;
  page.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Practice · 写题</div>
        <h1 class="page-title">写几道题</h1>
        <p class="page-sub">先写题，再讲回去。<b style="color:var(--ink)">做错的题会自动进错题本，并变成复习卡片</b>——不用你手动抄。</p>
      </div>
      <div class="head-actions">
        ${unit ? `<a class="btn ghost sm" href="#/flow">${icon('arrowLeft')} 回到专题</a>` : ''}
        ${unit && unit.reportIds.length ? `<a class="btn sm" href="#/report?id=${esc(unit.reportIds[0])}">${icon('fileText')} 最近讲解报告</a>` : ''}
      </div>
    </div>

    ${P.retest ? `
      <div class="card retest-banner" data-retest-banner>
        ${icon('clock')} <b>保持测试模式</b>：只考 12 小时前已经过门槛的要点（${dueCount} 个），用偏难题复核——通过了保持「已掌握」，没过就压回「在学」。
      </div>` : ''}

    ${weak.length ? `
    <div class="card panel" style="padding:16px 20px;margin-bottom:16px;border-left:3px solid var(--amber)">
      <div style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px;margin-bottom:8px">${icon('target')} 本次重点检验 ${weak.length} 个薄弱点 <span class="muted" style="font-weight:400;font-size:12.5px">来自 AI 学生记住的盲点与误区（按需召回）</span></div>
      <div style="display:flex;flex-direction:column;gap:6px;font-size:13.5px;color:var(--ink-2);line-height:1.65">
        ${weak.map((w, i) => `<div style="display:flex;gap:8px"><span class="mono muted" style="flex:none">${i + 1}.</span><span>${esc(w)}</span></div>`).join('')}
      </div>
    </div>` : ''}

    <div class="card practice-setup">
      <div class="field">
        <label for="pr-topic">检验哪个主题</label>
        <input class="input" id="pr-topic" maxlength="80" value="${esc(P.topic)}" placeholder="例如：热力学第二定律" autocomplete="off">
      </div>
      <div class="field">
        <label for="pr-count">题量</label>
        <select class="select" id="pr-count">
          ${[3, 5, 8].map((n) => `<option value="${n}" ${P.count === n ? 'selected' : ''}>${n} 题</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="pr-diff">难度</label>
        <select class="select" id="pr-diff">
          <option value="adaptive" ${P.difficulty === 'adaptive' ? 'selected' : ''}>自适应（按掌握度）</option>
          <option value="easy" ${P.difficulty === 'easy' ? 'selected' : ''}>基础</option>
          <option value="standard" ${P.difficulty === 'standard' ? 'selected' : ''}>适中</option>
          <option value="hard" ${P.difficulty === 'hard' ? 'selected' : ''}>偏难</option>
        </select>
      </div>
      <button class="btn accent" id="btn-gen" type="button">${icon('sparkle')} 出题</button>
    </div>

    ${kps.length ? `
      <div class="card plan-card">
        <div class="plan-head">${icon('zap')} 自适应难度计划 <span class="muted">每个要点按掌握度决定下一题难易；最近 24 小时出过的题会被避开</span></div>
        <div class="plan-list">
          ${plan.map((p) => {
            const s = kpStatOf(unit.id, p.kp);
            return `<div class="plan-item">
              <span class="plan-kp">${esc(snip(p.kp, 36))}</span>
              <span class="plan-state">${s.attempts ? `${s.score} 分 · ${kpLabel(s)}` : '未开始'}</span>
              <span class="quiz-diff d-${p.difficulty}">${DIFFS[p.difficulty]?.label || '适中'}</span>
            </div>`;
          }).join('')}
        </div>
      </div>` : ''}

    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div class="muted" style="font-size:13px;line-height:1.7">
        ${P.notes ? `出题依据：知识清单与笔记（共 ${P.notes.split('\n').filter((s) => s.trim()).length} 条）+ 主题；题目会按知识库标出处 [K#]` : (unit ? '还没有知识清单？去「上课」把课堂收进来，或在专题页记几条要点；也可以直接按主题出题。' : '在「今天」建一个专题后，题目会自动挂到那个专题下。')}
      </div>
      <button class="btn ghost sm" id="btn-demo" type="button" title="不调用模型，用内置的热力学示例题组看看流程">${icon('fileText')} 用示例题组（离线）</button>
    </div>

    ${unit && unit.quizIds.length ? `
    <div class="sec-head"><h2>这个专题练过 <span class="count">${unit.quizIds.length} 次</span></h2></div>
    <div class="unit-list">
      ${unit.quizIds.map((qid) => getQuiz(qid)).filter(Boolean).slice(0, 5).map((q) => `
        <div class="card unit-row" style="cursor:default">
          <div class="u-main">
            <div class="u-title" style="font-size:15px">${esc(q.title)}</div>
            <div class="u-meta"><span class="tag">${q.mode === 'demo' ? '示例' : q.mode === 'retest' ? '保持测试' : 'AI 出题'}</span><span>${q.items.length} 题</span><span>${fmtDate(q.createdAt)}</span></div>
          </div>
          <div class="r-score serif" style="font-size:24px;font-weight:700;width:52px;text-align:right">${q.score}<small style="font-size:11px;color:var(--muted);font-weight:400;font-family:var(--mono)"> 分</small></div>
        </div>`).join('')}
    </div>` : ''}`;

  page.querySelector('#btn-gen').addEventListener('click', () => startGenerate(false));
  page.querySelector('#btn-demo').addEventListener('click', () => startGenerate(true));
  page.querySelector('#pr-topic').addEventListener('keydown', (e) => { if (e.key === 'Enter') startGenerate(false); });
}

function renderLoading(title, text) {
  P.page.innerHTML = `
    <div class="card panel" style="margin-top:60px;text-align:center;padding:50px 24px">
      <div style="display:flex;justify-content:center;margin-bottom:14px"><span class="spin" style="width:30px;height:30px;border-radius:50%;border:3px solid var(--line-2);border-top-color:var(--accent);animation:spin .8s linear infinite;display:inline-block"></span></div>
      <h2 class="serif" style="margin:0 0 6px">${esc(title)}</h2>
      <p class="muted" style="margin:0;font-size:13.5px">${esc(text)}</p>
    </div>`;
}

async function startGenerate(demo) {
  const page = P.page;
  const unit = P.unit;
  const kps = unit ? unitKeypoints(unit) : [];
  const topic = page.querySelector('#pr-topic').value.trim();
  if (!topic) { toast('先写下要检验的主题', 'err'); page.querySelector('#pr-topic').focus(); return; }
  P.topic = topic;
  P.count = Number(page.querySelector('#pr-count').value) || 5;
  P.difficulty = page.querySelector('#pr-diff').value || 'adaptive';
  P.demo = demo;
  P.retestKps = P.retest && unit ? dueRetestKps(unit) : [];
  P.retestActive = P.retestKps.length > 0;
  P.kpBefore = unit ? snapshotKp(unit) : {};

  if (demo) {
    P.items = demoQuiz(topic).map((it, i) => ({
      ...it,
      difficulty: 'medium',
      kp: P.retestActive
        ? P.retestKps[i % P.retestKps.length]
        : (kps.length ? (bestKpFor(unit, `${it.stem} ${it.explanation || ''}`) || kps[i % kps.length]) : ''),
    }));
    if (unit) attachCitations(P.items, unit);
    P.answers = {}; P.idx = 0; P.results = []; P.comment = {}; P.corrTry = {};
    P.createdAt = Date.now(); P.startedAt = Date.now(); P.phase = 'quiz';
    renderQuiz();
    return;
  }
  if (!aiReady()) {
    toast('还没配置模型——先点「用示例题组（离线）」体验流程，或去「档案 → 设置」填 Key', 'err', 5000);
    return;
  }
  P.phase = 'loading';
  renderLoading(
    P.retestActive ? '正在准备保持测试…' : '老师正在出题…',
    P.retestActive
      ? `针对 ${P.retestKps.length} 个到期要点出 ${P.count} 道偏难的题，大概需要 10~20 秒`
      : `围绕「${topic}」出 ${P.count} 道题，大概需要 10~20 秒`,
  );
  try {
    const localKb = unit ? kbChunks(unit).slice(0, 18) : [];
    const plan = unit ? kpDifficultyPlan(unit) : [];
    const avoid = recentStems(P.unitId);
    // 本地上下文 + DeepTutor 学习中枢（知识库命中 + 三层记忆 + 长期画像）合并后一起出题
    const query = `${topic} ${P.weak.join(' ')} ${kps.join(' ')}`;
    const ctxData = await mergedContext(unit, query, {
      localKb,
      localMemory: memoryPrompt(P.unitId, query),
      localProfile: profilePrompt(P.unitId),
      k: 4,
    });
    const items = await genQuiz({
      topic, subject: P.subject, notes: P.notes, kb: ctxData.kb, weak: P.weak,
      memory: ctxData.memory,
      profile: ctxData.profile,
      avoid, keypoints: kps, count: P.count, difficulty: P.difficulty,
      plan: P.retestActive ? P.retestKps.map((k) => ({ kp: k, difficulty: 'hard', why: '保持测试' })) : plan,
      retest: P.retestActive ? P.retestKps : [],
    });
    for (const it of items) {
      if (P.retestActive && !it.kp) it.kp = P.retestKps[0];
      if (!it.kp && unit) it.kp = bestKpFor(unit, `${it.stem} ${it.explanation || ''}`);
    }
    // 同题冷却兜底：去掉与 24 小时内完全相同的题干
    const fresh = items.filter((it) => !avoid.includes(snip(it.stem, 70)));
    P.items = fresh.length ? fresh : items;
    if (unit) attachCitations(P.items, unit);
    P.answers = {}; P.idx = 0; P.results = []; P.comment = {}; P.corrTry = {};
    P.createdAt = Date.now(); P.startedAt = Date.now(); P.phase = 'quiz';
    renderQuiz();
  } catch (e) {
    P.phase = 'setup';
    renderSetup();
    toast(e.message || '出题失败，请再试一次', 'err', 6000);
  }
}

function renderQuiz() {
  const page = P.page;
  const i = P.idx;
  const it = P.items[i];
  const given = P.answers[keyOf(i)];
  const isLast = i === P.items.length - 1;
  const pct = Math.round((i / P.items.length) * 100);
  const modeTag = P.retestActive
    ? ' <span class="tag accent" style="vertical-align:middle;font-family:var(--sans)">保持测试</span>'
    : P.demo ? ' <span class="tag amber" style="vertical-align:middle;font-family:var(--sans)">示例题组</span>' : '';
  const diffTag = it.difficulty ? `<span class="quiz-diff d-${it.difficulty}">${DIFFS[it.difficulty]?.label || ''}</span>` : '';
  if (it.type === 'choice') {
    page.innerHTML = `
      <div class="page-head" style="padding-bottom:12px">
        <div><div class="eyebrow">Practice · 写题</div><h1 class="page-title" style="font-size:26px">${esc(P.topic)}${modeTag}</h1></div>
        <div class="head-actions"><button class="btn ghost sm" id="btn-quit" type="button">${icon('x')} 退出本组</button></div>
      </div>
      <div class="card quiz-card">
        <div class="quiz-top"><span class="tag">${esc(it.tag)}</span>${diffTag}<span class="quiz-prog">第 ${i + 1} / ${P.items.length} 题 · 单选</span></div>
        <div class="quiz-bar"><i style="width:${pct}%"></i></div>
        <p class="stem" data-stem>${esc(it.stem)}</p>
        <div class="options">
          ${it.options.map((o, k) => `<button type="button" class="opt ${given === k ? 'sel' : ''}" data-opt="${k}"><span class="opt-key">${'ABCD'[k]}</span><span>${esc(o)}</span></button>`).join('')}
        </div>
        <div class="quiz-foot">
          <span class="hint">选中一个你觉得对的；交卷后会统一给出解析</span>
          <button class="btn primary" id="btn-next" type="button" ${given == null ? 'disabled' : ''}>${isLast ? '交卷判分' : '下一题'} ${icon('arrowRight')}</button>
        </div>
      </div>`;
    page.querySelector('#btn-quit').addEventListener('click', quitQuiz);
    page.querySelectorAll('[data-opt]').forEach((btn) => btn.addEventListener('click', () => {
      const k = Number(btn.dataset.opt);
      P.answers[keyOf(i)] = k;
      page.querySelectorAll('[data-opt]').forEach((b) => b.classList.toggle('sel', b === btn));
      page.querySelector('#btn-next').disabled = false;
    }));
    page.querySelector('#btn-next').addEventListener('click', nextQuestion);
  } else {
    page.innerHTML = `
      <div class="page-head" style="padding-bottom:12px">
        <div><div class="eyebrow">Practice · 写题</div><h1 class="page-title" style="font-size:26px">${esc(P.topic)}${modeTag}</h1></div>
        <div class="head-actions"><button class="btn ghost sm" id="btn-quit" type="button">${icon('x')} 退出本组</button></div>
      </div>
      <div class="card quiz-card">
        <div class="quiz-top"><span class="tag">${esc(it.tag)}</span>${diffTag}<span class="quiz-prog">第 ${i + 1} / ${P.items.length} 题 · 简答</span></div>
        <div class="quiz-bar"><i style="width:${pct}%"></i></div>
        <p class="stem" data-stem>${esc(it.stem)}</p>
        <textarea class="textarea short-ans" id="short-ans" placeholder="用自己的话写，不用背原文；写要点就行……（Ctrl + Enter 下一题）">${esc(given || '')}</textarea>
        <div class="quiz-foot">
          <span class="hint">简答题由 AI 对照得分要点判分，意思对就算对</span>
          <button class="btn primary" id="btn-next" type="button" ${(given || '').trim().length < 2 ? 'disabled' : ''}>${isLast ? '交卷判分' : '下一题'} ${icon('arrowRight')}</button>
        </div>
      </div>`;
    const ta = page.querySelector('#short-ans');
    const next = page.querySelector('#btn-next');
    page.querySelector('#btn-quit').addEventListener('click', quitQuiz);
    ta.addEventListener('input', () => {
      P.answers[keyOf(i)] = ta.value;
      next.disabled = ta.value.trim().length < 2;
    });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !next.disabled) { e.preventDefault(); nextQuestion(); }
    });
    next.addEventListener('click', nextQuestion);
    setTimeout(() => ta.focus(), 50);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function nextQuestion() {
  const it = P.items[P.idx];
  if (it.type === 'short') {
    const ta = P.page.querySelector('#short-ans');
    if (ta) P.answers[keyOf(P.idx)] = ta.value;
  }
  if (P.idx < P.items.length - 1) {
    P.idx++;
    renderQuiz();
  } else {
    submitQuiz();
  }
}

function refreshKpChanges() {
  if (!P.unitId) return;
  P.kpChanges = P.kpChanges.map((c) => {
    const s = kpStatOf(P.unitId, c.kp);
    return { ...c, after: s.score, label: kpLabel(s), gate: kpGatePassed(s), stat: s };
  });
}

async function submitQuiz() {
  const page = P.page;
  P.phase = 'grading';
  const hasShort = P.items.some((it) => it.type === 'short');
  renderLoading('正在判卷…', hasShort && !P.demo ? '选择题由本地核对，简答题交给 AI 对照得分要点批改' : '核对答案，整理错题');
  const results = [];
  let graded = {};
  const shortItems = P.items.filter((it) => it.type === 'short');
  if (shortItems.length) {
    if (P.demo || !aiReady()) {
      for (const it of shortItems) graded[it.id] = heuristicGrade(it, P.answers[it.id] || '');
    } else {
      const answers = {};
      shortItems.forEach((it) => { answers[it.id] = P.answers[it.id] || ''; });
      try {
        graded = await gradeQuiz({ items: shortItems, answers, topic: P.topic });
      } catch (e) {
        toast(`AI 判卷失败，先用离线估算：${e.message}`, 'err', 5000);
        for (const it of shortItems) graded[it.id] = heuristicGrade(it, P.answers[it.id] || '');
      }
      // 没判到的题兜底
      for (const it of shortItems) if (!graded[it.id]) graded[it.id] = heuristicGrade(it, P.answers[it.id] || '');
    }
  }
  for (const it of P.items) {
    const given = P.answers[it.id];
    if (it.type === 'choice') {
      const ok = given === it.answer;
      results.push({ id: it.id, score: ok ? 100 : 0, correct: ok, givenText: givenTextOf(it, given), verdict: ok ? '答对了' : (given == null ? '没答到' : '答错了'), comment: '' });
    } else {
      const g = graded[it.id] || heuristicGrade(it, given || '');
      results.push({ id: it.id, score: g.score, correct: g.score >= 70, givenText: givenTextOf(it, given), verdict: g.verdict, comment: g.comment || '' });
    }
  }
  const totalPoints = P.items.reduce((a, it) => a + it.points, 0) || 100;
  const score = Math.round(results.reduce((a, r, i) => a + r.score * P.items[i].points, 0) / totalPoints);
  P.results = results; P.score = score; P.phase = 'result';

  // 入库（挂到当前专题）
  const quiz = {
    id: P.quizId || uid('qz'), unitId: P.unitId, title: P.topic,
    mode: P.retestActive ? 'retest' : (P.demo ? 'demo' : 'ai'),
    createdAt: P.createdAt || Date.now(), items: P.items.map((it) => ({ ...it })),
    answers: { ...P.answers }, results, score, difficulty: P.difficulty,
  };
  P.quizId = quiz.id;
  if (!P.saving) {
    P.saving = true;
    saveQuiz(quiz);
  }
  // 记录每个知识点在本次练习前后的变化，结果页展示
  const seen = new Set();
  P.kpChanges = [];
  if (P.unitId) {
    for (const it of P.items) {
      if (!it.kp || seen.has(it.kp)) continue;
      seen.add(it.kp);
      const idx = P.items.indexOf(it);
      const r = P.results[idx];
      const s = kpStatOf(P.unitId, it.kp);
      P.kpChanges.push({
        kp: it.kp, before: P.kpBefore?.[it.kp] ?? 0, after: s.score,
        label: kpLabel(s), gate: kpGatePassed(s), stat: s, correct: !!(r && r.correct),
      });
    }
  }
  renderResult();
}

function kpChangesHTML() {
  if (!P.kpChanges.length) return '';
  const rows = P.kpChanges.map((c) => {
    const s = c.stat || {};
    const cls = c.label === '已掌握' ? 'done' : s.attempts ? 'doing' : '';
    const delta = c.after - c.before;
    return `<div class="kpc-row">
      <div class="kpc-main">
        <div class="kpc-kp">${esc(c.kp)}</div>
        <div class="kpc-meta">掌握度 ${c.before} → <b>${c.after}</b>${delta ? `（${delta > 0 ? '+' : ''}${delta}）` : ''} · 连对 ${s.streak || 0} · 偏难题答对 ${s.hardCorrect || 0}${s.capHit ? ` · 本次答对达到上限 ${s.capHit}` : ''}</div>
      </div>
      <span class="tag ${cls === 'done' ? 'jade' : cls === 'doing' ? 'amber' : ''}">${c.label}</span>
    </div>`;
  }).join('');
  return `
    <div class="card kp-change" data-kp-change>
      <div class="kpc-head">${icon('target')} 知识点掌握 <span class="muted">门槛：≥75 分 · 连对 ≥2 · 答对过 1 道偏难题；累计答对第 1 次封顶 50、第 2 次封顶 80</span></div>
      <div class="kpc-list">${rows}</div>
    </div>`;
}

function correctionHTML(it, r, saved) {
  if (r.correct) return '';
  const corr = saved && saved.corrections ? saved.corrections[it.id] : null;
  if (corr) {
    const stat = it.kp && P.unitId ? kpStatOf(P.unitId, it.kp) : null;
    return `<div class="corr-box done" data-corr="${esc(it.id)}">
      <div class="corr-head">${icon('check')} 第二次作答：答对了，已补记一次证据${stat ? ` · 当前掌握度 ${stat.score}（${kpLabel(stat)}）` : ''}</div>
    </div>`;
  }
  return `<div class="corr-box" data-corr="${esc(it.id)}">
    <div class="corr-head">${icon('refresh')} 错题订正 · 第二次作答 <span>答对可补一次证据，累计第 2 次答对后掌握度上限升到 80</span></div>
    ${it.type === 'choice'
      ? `<div class="corr-opts">${it.options.map((o, k) => `<button type="button" class="corr-opt" data-corr-opt="${k}">${'ABCD'[k]}. ${esc(o)}</button>`).join('')}</div>`
      : `<textarea class="textarea corr-ta" data-corr-ta placeholder="再写一次，对照上面的得分要点……">${esc(P.corrTry[it.id] || '')}</textarea>
         <button class="btn soft sm" type="button" data-corr-submit>提交订正</button>`}
    <div class="corr-fb" data-corr-fb></div>
  </div>`;
}

function renderResult() {
  const page = P.page;
  const okCount = P.results.filter((r) => r.correct).length;
  const wrong = P.results.length - okCount;
  const saved = getQuiz(P.quizId);
  const headline = P.score >= 90 ? '漂亮，基本全对' : P.score >= 75 ? '不错，再补一两处就行' : P.score >= 60 ? '过了，但还有明显漏洞' : '这块还没吃透，回去补一补';
  const summary = P.score >= 90 ? '可以直接去「讲回去」了——试着把整块讲给 AI 学生听。' : P.score >= 60 ? '错题已经进错题本和复习队列；建议先把错题讲明白，再讲整块。' : '建议回专题页再看一遍课 / 笔记，然后重做一组。';

  page.innerHTML = `
    <div class="page-head" style="padding-bottom:12px">
      <div><div class="eyebrow">Practice · 结果</div><h1 class="page-title" style="font-size:28px">${esc(P.topic)}</h1></div>
      <div class="head-actions"><a class="btn ghost sm" href="#/flow">${icon('arrowLeft')} 回到专题</a></div>
    </div>

    ${P.retestActive ? `
      <div class="card retest-banner">
        ${icon('clock')} <b>保持测试结果</b>：${wrong === 0 ? '全部通过，这些要点继续保持「已掌握」，3 天后会再测一次。' : `${wrong} 个要点没守住，已压回「在学」——回去补一补再来。`}
      </div>` : ''}

    <div class="card result-hero">
      <div class="result-score"><div class="num">${P.score}<small> 分</small></div><div class="cap">本次得分</div></div>
      <div class="result-info">
        <h2 class="serif">${headline}</h2>
        <p>答对 ${okCount} / ${P.items.length} 题。${wrong ? `<b style="color:var(--ink)">${wrong} 道错题已自动进错题本，并生成复习卡片</b>；接下来把错题讲明白，比再做十道新题有用。` : '全对！错题本没有新增。'}</p>
        <p style="margin-top:6px;color:var(--muted);font-size:13px">${summary}</p>
        <div class="pills">
          <span class="tag ${P.demo ? 'amber' : ''}">${P.retestActive ? '保持测试' : P.demo ? '示例题组' : 'AI 出题'}</span>
          <span class="tag">${P.items.filter((i) => i.type === 'choice').length} 选择 · ${P.items.filter((i) => i.type === 'short').length} 简答</span>
          <span class="tag">${fmtDate(P.createdAt || Date.now())}</span>
        </div>
        <div class="result-actions">
          <a class="btn accent" href="#/studio?unit=${esc(P.unitId || '')}">${icon('video')} 讲回去</a>
          <button class="btn" id="btn-again" type="button">${icon('refresh')} 再来一组</button>
          <a class="btn ghost" href="#/review">${icon('review')} 去复习错题</a>
        </div>
      </div>
    </div>

    ${kpChangesHTML()}

    <div class="sec-head"><h2>逐题回顾 <span class="count">${P.items.length} 题</span></h2></div>
    <div>
      ${P.items.map((it, i) => {
        const r = P.results[i];
        const given = P.answers[it.id];
        return `
        <div class="card rev-q">
          <div class="rev-head">
            <span class="rev-mark ${r.correct ? 'ok' : 'bad'}">${icon(r.correct ? 'check' : 'x')}</span>
            <div class="rev-stem">${i + 1}. ${esc(it.stem)}</div>
            <span class="rev-meta">${it.difficulty ? `${DIFFS[it.difficulty]?.label || ''} · ` : ''}${it.points} 分 · 得 ${Math.round(r.score * it.points / 100)}</span>
          </div>
          <div class="rev-lines">
            ${it.type === 'choice' ? `
              <div class="rev-ans ${r.correct ? '' : 'bad'}"><span class="lbl">你的答案</span>${esc(r.givenText)}</div>
              ${r.correct ? '' : `<div class="rev-correct"><span class="lbl">正确答案</span>${esc(correctTextOf(it))}</div>`}
            ` : `
              <div class="rev-ans ${r.correct ? '' : 'bad'}"><span class="lbl">你的回答</span>${esc(r.givenText)}</div>
              ${r.comment ? `<div class="rev-exp"><span class="lbl">点评</span>${esc(r.comment)}</div>` : ''}
              ${r.correct ? '' : `<div class="rev-correct"><span class="lbl">参考答案</span>${esc(correctTextOf(it))}${it.keyPoints?.length ? `<div style="margin-top:6px;color:var(--muted);font-size:13px">得分要点：${esc(it.keyPoints.join('；'))}</div>` : ''}</div>`}
            `}
            ${it.explanation ? `<div class="rev-exp"><span class="lbl">解析</span>${esc(it.explanation)}</div>` : ''}
            ${it.cite ? `<div class="rev-cite">${icon('bookOpen')} 依据 <b>[${esc(it.cite.id)}]</b> ${esc(it.cite.src)}：${esc(it.cite.text)}</div>` : ''}
            ${it.kp ? `<div class="rev-kp">${icon('target')} 对应要点：${esc(it.kp)}</div>` : ''}
            ${correctionHTML(it, r, saved)}
          </div>
        </div>`;
      }).join('')}
    </div>

    <div class="report-actions">
      <a class="btn accent" href="#/studio?unit=${esc(P.unitId || '')}">${icon('video')} 讲回去</a>
      <button class="btn" id="btn-again2" type="button">${icon('refresh')} 再来一组</button>
      <a class="btn ghost" href="#/review">去复习</a>
    </div>`;

  const again = () => { P.phase = 'setup'; resetSession(); P.weak = []; renderSetup(); window.scrollTo(0, 0); };
  page.querySelector('#btn-again')?.addEventListener('click', again);
  page.querySelector('#btn-again2')?.addEventListener('click', again);

  // 错题订正 · 第二次作答
  page.querySelectorAll('[data-corr]').forEach((box) => {
    const it = P.items.find((x) => x.id === box.dataset.corr);
    if (!it) return;
    const fb = box.querySelector('[data-corr-fb]');
    const finish = async (given) => {
      let ok = false, note = '';
      if (it.type === 'choice') {
        ok = Number(given) === it.answer;
        if (!ok) note = '这个选项不对，再想想（对照上面的正确答案和解析）';
      } else {
        const text = String(given || '').trim();
        if (text.length < 2) { if (fb) fb.textContent = '至少写两个要点再提交'; return; }
        let res;
        if (P.demo || !aiReady()) res = heuristicGrade(it, text);
        else {
          try { const g = await gradeQuiz({ items: [it], answers: { [it.id]: text }, topic: P.topic }); res = g[it.id] || heuristicGrade(it, text); }
          catch { res = heuristicGrade(it, text); }
        }
        ok = (res.score || 0) >= 70;
        note = `${res.verdict || ''}${res.comment ? `：${res.comment}` : ''}`;
      }
      if (!ok) { if (fb) fb.textContent = note || '还不对，再试一次'; return; }
      applyCorrection(P.quizId, it.id, { correct: true });
      P.corrTry[it.id] = '';
      refreshKpChanges();
      const y = window.scrollY;
      renderResult();
      window.scrollTo(0, y);
      toast('第二次答对了，已补记一次证据');
    };
    box.querySelectorAll('[data-corr-opt]').forEach((b) => b.addEventListener('click', () => finish(Number(b.dataset.corrOpt))));
    const ta = box.querySelector('[data-corr-ta]');
    const sub = box.querySelector('[data-corr-submit]');
    if (ta) ta.addEventListener('input', () => { P.corrTry[it.id] = ta.value; });
    if (sub) sub.addEventListener('click', () => finish(ta ? ta.value : ''));
  });
}

async function quitQuiz() {
  if (P.idx > 0 || Object.keys(P.answers).length) {
    const ok = window.confirm('退出本组？已作答的题目不会保存。');
    if (!ok) return;
  }
  resetSession();
  const keepRetest = P.retest;
  P.retest = keepRetest;
  renderSetup();
}

export async function render(page, params) {
  resetSession();
  P.page = page;
  const unit = (params.unit && getUnit(params.unit)) || currentUnit();
  P.unit = unit;
  P.unitId = unit?.id || null;
  P.topic = unit?.title || '';
  P.subject = unit?.subject || '';
  P.notes = studyText(unit);
  P.weak = collectWeak(unit);
  P.count = 5; P.difficulty = 'adaptive';
  P.retest = params.retest === '1';
  if (unit) setCurrentUnit(unit.id);
  synthesizeProfile();
  if (P.retest) {
    const due = unit ? dueRetestKps(unit) : [];
    if (!due.length) {
      toast('现在没有到期的保持测试', 'ok');
      P.retest = false;
    } else {
      P.count = 3;
      renderSetup();
      setTimeout(() => {
        const demo = !aiReady();
        startGenerate(demo);
        if (demo) toast('未配置模型，已用示例题组演示保持测试', 'ok', 4000);
      }, 60);
      return;
    }
  }
  renderSetup();
}

export function unmount() { P.page = null; }
