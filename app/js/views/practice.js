// 写题 · 出题、作答、判分、错题入库
import {
  state, currentUnit, getUnit, setCurrentUnit, saveQuiz, getReport, getQuiz, memoryPrompt, studyText,
} from '../store.js';
import { genQuiz, gradeQuiz, aiReady } from '../ai.js';
import {
  icon, esc, toast, fmtDate, uid, demoQuiz, snip,
} from '../util.js';
import { ctx } from '../ctx.js';

const P = {
  page: null, unitId: null, unit: null,
  phase: 'setup', // setup | loading | quiz | grading | result
  topic: '', subject: '', notes: '', weak: [],
  items: [], answers: {}, idx: 0, results: [], score: 0, comment: {},
  count: 5, difficulty: 'standard', demo: false, quizId: null, createdAt: 0,
  startedAt: 0, saving: false,
};

function resetSession() {
  P.phase = 'setup'; P.items = []; P.answers = {}; P.idx = 0; P.results = []; P.score = 0; P.comment = {};
  P.demo = false; P.quizId = null; P.saving = false;
}

function collectWeak(unit, report) {
  if (!unit) return [];
  const out = memoryPrompt(unit.id);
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

    ${weak.length ? `
    <div class="card panel" style="padding:16px 20px;margin-bottom:16px;border-left:3px solid var(--amber)">
      <div style="display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px;margin-bottom:8px">${icon('target')} 本次重点检验 ${weak.length} 个薄弱点 <span class="muted" style="font-weight:400;font-size:12.5px">来自 AI 学生记住的盲点与误区</span></div>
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
          <option value="easy" ${P.difficulty === 'easy' ? 'selected' : ''}>基础</option>
          <option value="standard" ${P.difficulty === 'standard' ? 'selected' : ''}>适中</option>
          <option value="hard" ${P.difficulty === 'hard' ? 'selected' : ''}>偏难</option>
        </select>
      </div>
      <button class="btn accent" id="btn-gen" type="button">${icon('sparkle')} 出题</button>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div class="muted" style="font-size:13px;line-height:1.7">
        ${P.notes ? `出题依据：知识清单与笔记（共 ${P.notes.split('\n').filter((s) => s.trim()).length} 条）+ 主题` : (unit ? '还没有知识清单？去「上课」把课堂收进来，或在专题页记几条要点；也可以直接按主题出题。' : '在「今天」建一个专题后，题目会自动挂到那个专题下。')}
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
            <div class="u-meta"><span class="tag">${q.mode === 'demo' ? '示例' : 'AI 出题'}</span><span>${q.items.length} 题</span><span>${fmtDate(q.createdAt)}</span></div>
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
  const topic = page.querySelector('#pr-topic').value.trim();
  if (!topic) { toast('先写下要检验的主题', 'err'); page.querySelector('#pr-topic').focus(); return; }
  P.topic = topic;
  P.count = Number(page.querySelector('#pr-count').value) || 5;
  P.difficulty = page.querySelector('#pr-diff').value || 'standard';
  P.demo = demo;
  if (demo) {
    P.items = demoQuiz(topic);
    P.answers = {}; P.idx = 0; P.results = []; P.comment = {};
    P.createdAt = Date.now(); P.startedAt = Date.now(); P.phase = 'quiz';
    renderQuiz();
    return;
  }
  if (!aiReady()) {
    toast('还没配置模型——先点「用示例题组（离线）」体验流程，或去「档案 → 设置」填 Key', 'err', 5000);
    return;
  }
  P.phase = 'loading';
  renderLoading('老师正在出题…', `围绕「${topic}」出 ${P.count} 道题，大概需要 10~20 秒`);
  try {
    const items = await genQuiz({
      topic, subject: P.subject, notes: P.notes, weak: P.weak, count: P.count, difficulty: P.difficulty,
    });
    P.items = items; P.answers = {}; P.idx = 0; P.results = []; P.comment = {};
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
  if (it.type === 'choice') {
    page.innerHTML = `
      <div class="page-head" style="padding-bottom:12px">
        <div><div class="eyebrow">Practice · 写题</div><h1 class="page-title" style="font-size:26px">${esc(P.topic)}${P.demo ? ' <span class="tag amber" style="vertical-align:middle;font-family:var(--sans)">示例题组</span>' : ''}</h1></div>
        <div class="head-actions"><button class="btn ghost sm" id="btn-quit" type="button">${icon('x')} 退出本组</button></div>
      </div>
      <div class="card quiz-card">
        <div class="quiz-top"><span class="tag">${esc(it.tag)}</span><span class="quiz-prog">第 ${i + 1} / ${P.items.length} 题 · 单选</span></div>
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
        <div><div class="eyebrow">Practice · 写题</div><h1 class="page-title" style="font-size:26px">${esc(P.topic)}${P.demo ? ' <span class="tag amber" style="vertical-align:middle;font-family:var(--sans)">示例题组</span>' : ''}</h1></div>
        <div class="head-actions"><button class="btn ghost sm" id="btn-quit" type="button">${icon('x')} 退出本组</button></div>
      </div>
      <div class="card quiz-card">
        <div class="quiz-top"><span class="tag">${esc(it.tag)}</span><span class="quiz-prog">第 ${i + 1} / ${P.items.length} 题 · 简答</span></div>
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
    id: P.quizId || uid('qz'), unitId: P.unitId, title: P.topic, mode: P.demo ? 'demo' : 'ai',
    createdAt: P.createdAt || Date.now(), items: P.items.map((it) => ({ ...it })),
    answers: { ...P.answers }, results, score, difficulty: P.difficulty,
  };
  P.quizId = quiz.id;
  if (!P.saving) {
    P.saving = true;
    saveQuiz(quiz);
  }
  renderResult();
}

function renderResult() {
  const page = P.page;
  const okCount = P.results.filter((r) => r.correct).length;
  const wrong = P.results.length - okCount;
  const headline = P.score >= 90 ? '漂亮，基本全对' : P.score >= 75 ? '不错，再补一两处就行' : P.score >= 60 ? '过了，但还有明显漏洞' : '这块还没吃透，回去补一补';
  const summary = P.score >= 90 ? '可以直接去「讲回去」了——试着把整块讲给 AI 学生听。' : P.score >= 60 ? '错题已经进错题本和复习队列；建议先把错题讲明白，再讲整块。' : '建议回专题页再看一遍课 / 笔记，然后重做一组。';

  page.innerHTML = `
    <div class="page-head" style="padding-bottom:12px">
      <div><div class="eyebrow">Practice · 结果</div><h1 class="page-title" style="font-size:28px">${esc(P.topic)}</h1></div>
      <div class="head-actions"><a class="btn ghost sm" href="#/flow">${icon('arrowLeft')} 回到专题</a></div>
    </div>

    <div class="card result-hero">
      <div class="result-score"><div class="num">${P.score}<small> 分</small></div><div class="cap">本次得分</div></div>
      <div class="result-info">
        <h2 class="serif">${headline}</h2>
        <p>答对 ${okCount} / ${P.items.length} 题。${wrong ? `<b style="color:var(--ink)">${wrong} 道错题已自动进错题本，并生成复习卡片</b>；接下来把错题讲明白，比再做十道新题有用。` : '全对！错题本没有新增。'}</p>
        <p style="margin-top:6px;color:var(--muted);font-size:13px">${summary}</p>
        <div class="pills">
          <span class="tag ${P.demo ? 'amber' : ''}">${P.demo ? '示例题组' : 'AI 出题'}</span>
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
            <span class="rev-meta">${it.points} 分 · 得 ${Math.round(r.score * it.points / 100)}</span>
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
}

async function quitQuiz() {
  if (P.idx > 0 || Object.keys(P.answers).length) {
    const ok = window.confirm('退出本组？已作答的题目不会保存。');
    if (!ok) return;
  }
  resetSession();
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
  P.count = 5; P.difficulty = 'standard';
  if (unit) setCurrentUnit(unit.id);
  renderSetup();
}

export function unmount() { P.page = null; }
