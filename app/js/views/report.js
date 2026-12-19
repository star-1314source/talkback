// 反馈报告：AI 学生听完之后说了什么
import { state, getReport, getUnit, deleteReport, updateReportAnswer, getVideo } from '../store.js';
import { gradeAnswer, aiReady, normalizeFeedback } from '../ai.js';
import { getClass as getPptClass, openSlideViewer, coverageMeta } from '../ppt.js';
import {
  icon, esc, toast, modal, confirmDialog, ring, fmtDur, fmtDate, fmtClock, speak, download,
  PERSONAS, INTENSITIES, SCORE_DIMS, DEMO_TRANSCRIPT, DEMO_FEEDBACK, fixVideoDuration,
} from '../util.js';
import { ctx } from '../ctx.js';

let videoUrl = '';
let activeReport = null;

function buildDemoReport() {
  const fb = normalizeFeedback(DEMO_FEEDBACK);
  return {
    id: 'demo', unitId: null, demo: true, title: '热力学第二定律', subject: '物理',
    goal: '讲清楚第二定律的两种表述、熵增原理和它为什么重要', notes: '',
    createdAt: Date.now(), durationSec: 112, chars: DEMO_TRANSCRIPT.replace(/\s+/g, '').length,
    transcript: DEMO_TRANSCRIPT, persona: 'peer', intensity: 'medium',
    videoKey: null, audioOnly: false, feedback: fb, score: fb.overall, answers: {},
  };
}

function barClass(v) { return v >= 80 ? 'hi' : v >= 60 ? 'mid' : 'lo'; }

function scoreRow(d, v) {
  return `
    <div class="score-row" title="${esc(d.tip)}">
      <span class="score-name">${esc(d.name)}</span>
      <span class="bar"><i class="${barClass(v)}" data-w="${v}"></i></span>
      <span class="score-val">${v}</span>
    </div>`;
}

function gradeHTML(ans) {
  if (!ans) return '';
  const cls = ans.score >= 85 ? 'ok' : ans.score >= 60 ? 'mid' : 'bad';
  const ic = ans.score >= 85 ? 'check' : ans.score >= 60 ? 'alert' : 'x';
  return `
    <div class="grade-banner ${cls}">
      <div class="gb-head">${icon(ic)} ${esc(ans.verdict)} <span class="gb-score">${ans.score} 分</span></div>
      ${ans.good ? `<div class="gb-line"><b>答得好的地方：</b>${esc(ans.good)}</div>` : ''}
      ${ans.missing ? `<div class="gb-line"><b>还差一点：</b>${esc(ans.missing)}</div>` : ''}
      ${ans.better ? `<div class="gb-ref"><b>参考说法：</b>${esc(ans.better)}</div>` : ''}
      ${ans.score < 70 ? `<div class="gb-line" style="margin-top:6px;font-size:12.5px;color:var(--muted)">这一问还留在复习队列里，过两天会再出现。</div>` : `<div class="gb-line" style="margin-top:6px;font-size:12.5px;color:var(--muted)">这张「追问」卡片已推到 3 天后再复习。</div>`}
    </div>`;
}

function qCardHTML(q, i, ans, pptInfo = null, slideTitle = '') {
  const done = !!ans;
  return `
    <div class="card q-card" data-q="${i}">
      <div class="q-head">
        <span class="q-no">Q${i + 1}</span>
        <span class="tag ${q.level === '进阶' ? 'amber' : ''}">${esc(q.level || '基础')}</span>
        <span class="q-state" data-qstate style="margin-left:auto">${done ? `<span class="tag jade">${icon('check')} ${ans.score} 分</span>` : ''}</span>
      </div>
      <p class="q-text">${esc(q.q)}</p>
      ${q.slide && pptInfo ? `<button class="q-ppt" type="button" data-qslide="${q.slide}" title="点开看这一页 PPT">${icon('chalkboard')} PPT 第 ${q.slide} 页${slideTitle ? ` · ${esc(slideTitle)}` : ''}</button>` : ''}
      ${q.why ? `<p class="q-why">${icon('lightbulb')}<span>出题意图：${esc(q.why)}</span></p>` : ''}
      <div class="ans-area">
        <textarea class="textarea" data-ans placeholder="用自己的话回答，不用背原文……（Ctrl + Enter 提交）" ${done ? 'disabled' : ''}>${done ? esc(ans.answer) : ''}</textarea>
        <div class="ans-actions">
          <button class="btn primary sm" type="button" data-submit ${done ? 'disabled' : ''}>${icon('send')} 提交回答</button>
          <button class="btn ghost sm" type="button" data-reveal>${icon('eye')} 看参考答案</button>
          <span class="ans-status" data-status>${done ? '已作答' : '答完这一问，AI 学生判你过没过'}</span>
        </div>
        <div data-ref class="hidden" style="margin-top:10px">
          <div class="grade-banner mid" style="margin-top:0">
            <div class="gb-head">${icon('bookOpen')} 参考答案要点</div>
            <div class="gb-line">${esc(q.answer || '（自己再讲一遍就是最好的答案）')}</div>
          </div>
        </div>
        <div data-grade>${done ? gradeHTML(ans) : ''}</div>
      </div>
    </div>`;
}

function toMarkdown(rep) {
  const fb = rep.feedback;
  const L = [];
  L.push(`# 讲回去 · 反馈报告：${rep.title}`, '');
  L.push(`- 日期：${fmtDate(rep.createdAt)}`);
  L.push(`- 时长：${rep.durationSec > 1 ? fmtDur(rep.durationSec) : '文字讲稿'}，讲稿 ${rep.chars || 0} 字`);
  L.push(`- 听众：${PERSONAS[rep.persona]?.name || rep.persona}（追问强度：${INTENSITIES[rep.intensity]?.name || rep.intensity}）`);
  if (rep.openmaic && rep.openmaic.title) L.push(`- 对照 PPT：${rep.openmaic.title}（OpenMAIC 课堂）`);
  L.push(`- 综合得分：**${rep.score}**`, '');
  L.push(`> ${fb.verdict}`, '');
  if (fb.praise) L.push(`**亮点：** ${fb.praise}`, '');
  L.push('## 五维评分', '');
  for (const d of SCORE_DIMS) L.push(`- ${d.name}：${fb.scores[d.key]}`);
  L.push('', '## 我听懂了', '');
  fb.understood.forEach((u) => L.push(`- ${u}`));
  L.push('', '## 我在这里跟丢了', '');
  fb.gaps.forEach((g, i) => {
    L.push(`${i + 1}. 「${g.quote}」`);
    L.push(`   - 为什么跟丢：${g.issue}`);
    L.push(`   - 怎么补：${g.fix}`);
  });
  if (fb.errors.length) {
    L.push('', '## 需要更正', '');
    fb.errors.forEach((e, i) => {
      L.push(`${i + 1}. 原话：「${e.quote}」`);
      L.push(`   - 问题：${e.problem}`);
      L.push(`   - 正确说法：${e.correct}`);
    });
  }
  if (rep.openmaic && Array.isArray(fb.coverage) && fb.coverage.length) {
    L.push('', `## 对照 PPT：${rep.openmaic.title || 'OpenMAIC 课堂'}`, '');
    fb.coverage.forEach((c) => {
      const st = (rep.openmaic.slideTitles || [])[c.slide - 1] || '';
      L.push(`- 第 ${c.slide} 页${st ? `「${st}」` : ''}：**${c.status}**${c.note ? ` — ${c.note}` : ''}`);
    });
  }
  L.push('', '## 我想追问', '');
  fb.questions.forEach((q, i) => {
    const where = q.slide ? ` · PPT 第 ${q.slide} 页` : '';
    L.push(`### Q${i + 1}（${q.level}${where}）${q.q}`, '');
    if (q.why) L.push(`出题意图：${q.why}`, '');
    L.push(`参考要点：${q.answer}`, '');
    const ans = rep.answers && rep.answers[i];
    if (ans) L.push(`我的回答：${ans.answer}  `, `判分：${ans.verdict}（${ans.score} 分）${ans.missing ? '；' + ans.missing : ''}`, '');
  });
  L.push('## 下一轮怎么讲', '');
  fb.next.forEach((n, i) => L.push(`${i + 1}. ${n}`));
  if (fb.nextTopic) L.push('', `**下一轮重点：** ${fb.nextTopic}`);
  L.push('', '## 原始讲稿', '', '```', rep.transcript, '```', '');
  L.push('— 由 讲回去 TalkBack 生成');
  return L.join('\n');
}

export async function render(page, params) {
  videoUrl = '';
  let rep = null;
  if (params.demo) rep = buildDemoReport();
  else if (params.id) rep = getReport(params.id);

  if (!rep) {
    page.innerHTML = `
      <div class="card panel" style="margin-top:60px;text-align:center">
        <div style="color:var(--muted);margin-bottom:8px;display:flex;justify-content:center">${icon('fileText')}</div>
        <h2 class="serif" style="margin:0 0 8px">找不到这份报告</h2>
        <p class="muted" style="margin:0 0 18px;font-size:13.5px">它可能已经被删除了。</p>
        <a class="btn primary" href="#/flow">回到今天</a>
      </div>`;
    return;
  }
  activeReport = rep;
  const fb = rep.feedback;
  const unit = rep.unitId ? getUnit(rep.unitId) : null;
  const pptInfo = rep.openmaic && rep.openmaic.classId ? rep.openmaic : null;
  const slideTitleOf = (n) => (pptInfo && Array.isArray(pptInfo.slideTitles) && pptInfo.slideTitles[n - 1]) || '';
  const covList = Array.isArray(fb.coverage) ? fb.coverage : [];
  const covCounts = covList.reduce((acc, c) => { acc[c.status] = (acc[c.status] || 0) + 1; return acc; }, {});
  const covSummary = [['讲了', 'ok'], ['部分', 'warn'], ['漏了', 'bad'], ['讲错', 'bad']]
    .filter(([k]) => covCounts[k]).map(([k]) => `${k} ${covCounts[k]} 页`).join(' · ');
  const persona = PERSONAS[rep.persona] || PERSONAS.peer;
  const intensity = INTENSITIES[rep.intensity] || INTENSITIES.medium;
  const rate = rep.durationSec > 1 ? Math.round((rep.chars || 0) / rep.durationSec * 60) : 0;
  const durLabel = rep.durationSec > 1 ? fmtDur(rep.durationSec) : '文字讲稿';

  page.innerHTML = `
    <div class="report">
      <div class="report-top">
        <div style="min-width:0;flex:1">
          <a class="report-crumb" href="${unit ? '#/flow' : '#/flow'}">${icon('arrowLeft')} ${unit ? `回到专题：${esc(unit.title)}` : '回到今天'}</a>
          <h1 class="report-title">${esc(rep.title)}</h1>
          <div class="meta-line">
            ${rep.demo ? `<span class="tag amber">示例报告</span>` : `<span class="tag accent">${icon('sparkle')} AI 学生反馈</span>`}
            <span class="tag">${esc(persona.name)}</span>
            <span class="tag">${esc(intensity.name)}</span>
            <span class="tag">${fmtDate(rep.createdAt)}</span>
            <span class="tag">${durLabel} · ${rep.chars || 0} 字${rate && rate <= 480 ? ` · 约 ${rate} 字/分` : ''}</span>
          </div>
        </div>
      </div>

      <div class="report-grid">
        <div class="card verdict-card">
          <div class="verdict-body">
            <div class="verdict-kicker">AI 学生听完后说</div>
            <p class="verdict-text">${esc(fb.verdict)}</p>
            ${fb.praise ? `<p class="verdict-praise">${icon('star')}<span><b>亮点：</b>${esc(fb.praise)}</span></p>` : ''}
            <div style="margin-top:14px"><button class="btn sm ghost" id="btn-speak" type="button">${icon('volume')} 让 AI 念一遍</button></div>
          </div>
          <div class="big-score">
            ${ring(rep.score, { size: 112, stroke: 8 })}
            <span class="ring-cap">综合得分</span>
          </div>
        </div>
        <div class="card scores-card">
          <div class="scores-head"><span class="serif" style="font-size:17px;font-weight:700">五维评分</span><span class="muted" style="font-size:12px">鼠标停在维度上可看含义</span></div>
          ${SCORE_DIMS.map((d) => scoreRow(d, fb.scores[d.key])).join('')}
        </div>
      </div>

      ${fb.understood.length ? `
      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico jade">${icon('check')}</span> 我听懂了 <span class="count">${fb.understood.length}</span></h2>
        <div class="u-list">
          ${fb.understood.map((u) => `<div class="card u-item">${icon('check')}<span>${esc(u)}</span></div>`).join('')}
        </div>
      </section>` : ''}

      ${fb.gaps.length ? `
      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico amber">${icon('alert')}</span> 我在这里跟丢了 <span class="count">${fb.gaps.length}</span></h2>
        <p class="sec-desc">不用重讲全篇——把这几处补上，整段就顺了。</p>
        ${fb.gaps.map((g) => `
          <div class="card gap-card">
            ${g.quote ? `<p class="quote">${esc(g.quote)}</p>` : ''}
            ${g.issue ? `<p class="gap-issue"><b>跟丢</b><span>${esc(g.issue)}</span></p>` : ''}
            ${g.fix ? `<p class="gap-fix"><b>补法</b><span>${esc(g.fix)}</span></p>` : ''}
          </div>`).join('')}
      </section>` : ''}

      ${fb.errors.length ? `
      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico accent">${icon('x')}</span> 需要更正 <span class="count">${fb.errors.length}</span></h2>
        <p class="sec-desc">这些地方说错了或不够严谨，下一轮记得改过来。</p>
        ${fb.errors.map((e) => `
          <div class="card err-card">
            ${e.quote ? `<p class="err-quote">你当时说：<del>「${esc(e.quote)}」</del></p>` : ''}
            ${e.problem ? `<p class="err-problem">${esc(e.problem)}</p>` : ''}
            ${e.correct ? `<p class="err-fix">${icon('check')}<span><b>更准确的说法：</b>${esc(e.correct)}</span></p>` : ''}
          </div>`).join('')}
      </section>` : ''}

      ${pptInfo && covList.length ? `
      <section class="sec" id="sec-ppt">
        <h2 class="sec-title"><span class="sec-ico ink">${icon('chalkboard')}</span> 对照 PPT <span class="count">${covList.length} 页</span></h2>
        <p class="sec-desc">AI 学生照这节 OpenMAIC 课堂逐页对了一遍：<b style="color:var(--ink)">《${esc(pptInfo.title || 'OpenMAIC 课堂')}》</b>${covSummary ? ` —— ${esc(covSummary)}` : ''}。点任意一页可以看它原来写了什么。</p>
        <div class="ppt-cov">
          ${covList.map((c) => {
            const meta = coverageMeta(c.status);
            const st = slideTitleOf(c.slide);
            return `<button type="button" class="ppt-cov-row ${meta.cls}" data-covslide="${c.slide}" title="点开看这一页 PPT">
              <span class="pc-no">${c.slide}</span>
              <span class="pc-main"><b>${esc(st || `第 ${c.slide} 页`)}</b>${c.note ? `<span class="pc-note">${esc(c.note)}</span>` : ''}</span>
              <span class="pc-tag">${esc(c.status)}</span>
            </button>`;
          }).join('')}
        </div>
      </section>` : ''}

      ${fb.questions.length ? `
      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico ink">${icon('message')}</span> 我想追问 <span class="count">${fb.questions.length}</span></h2>
        <p class="sec-desc">这是 AI 学生听完后真正想问你的。试着答一答：答得好，「追问」卡片会自动往后推 3 天；答不好，它就留在今天的复习里。</p>
        <div class="q-grid">${fb.questions.map((q, i) => qCardHTML(q, i, rep.answers?.[i] || null, pptInfo, slideTitleOf(q.slide))).join('')}</div>
      </section>` : ''}

      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico ink">${icon('target')}</span> 下一轮怎么讲</h2>
        <div class="next-wrap">
          <div class="card next-list">
            ${(fb.next || []).map((n, i) => `<div class="next-item"><span class="next-no">${i + 1}</span><span>${esc(n)}</span></div>`).join('') || '<div class="empty">没有额外建议，保持这个讲法。</div>'}
          </div>
          <div class="callout">
            <span class="callout-k">NEXT ROUND · 下一轮重点</span>
            <p class="callout-t">${esc(fb.nextTopic || fb.next?.[0] || '再讲一遍，把跟丢的地方补上。')}</p>
            <p class="callout-s">建议：先看完追问，再回录制棚讲 1~2 分钟——只讲这一件事。</p>
          </div>
        </div>
      </section>

      <section class="sec">
        <h2 class="sec-title"><span class="sec-ico ink">${icon('bookOpen')}</span> 回放与原文</h2>
        ${rep.videoKey && !rep.demo ? `<div class="card panel" id="video-wrap"><div class="video-missing">${icon('clock')}<span>正在从本机读取录像…</span></div></div>` : rep.demo ? `<div class="video-missing">${icon('info')}<span>示例报告没有录像；配置模型 Key 后，你自己的每次讲解都会带着录像一起存下来。</span></div>` : ''}
        ${rep.transcript ? `
        <details class="card panel" style="margin-top:12px;padding:16px 20px">
          <summary style="cursor:pointer;font-size:14px;font-weight:600;color:var(--ink-2)">展开原始讲稿（${rep.transcript.replace(/\s+/g, '').length} 字）</summary>
          <p style="white-space:pre-wrap;line-height:1.95;font-size:14.5px;margin:14px 0 0;color:var(--ink)">${esc(rep.transcript)}</p>
        </details>` : ''}
      </section>

      <div class="report-actions">
        ${rep.demo ? `
          <a class="btn accent" href="#/flow">${icon('rocket')} 建一个自己的专题</a>
          <a class="btn" href="#/studio">${icon('video')} 打开录制棚</a>
        ` : `
          <a class="btn accent" href="#/studio?unit=${esc(rep.unitId || '')}">${icon('video')} 再讲一遍</a>
          <a class="btn" href="#/practice?unit=${esc(rep.unitId || '')}&weak=1">${icon('practice')} 针对薄弱点出题</a>
          <button class="btn" type="button" id="btn-md">${icon('download')} 导出 Markdown</button>
          <button class="btn" type="button" id="btn-print">${icon('fileText')} 打印 / 存 PDF</button>
          <span class="grow"></span>
          <button class="btn danger sm" type="button" id="btn-del">${icon('trash')} 删除报告</button>
        `}
      </div>
    </div>`;

  // 进度条动画
  requestAnimationFrame(() => {
    page.querySelectorAll('.bar i').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
  });

  // 朗读
  page.querySelector('#btn-speak')?.addEventListener('click', () => {
    const ok = speak(`${fb.verdict}。${fb.praise || ''}`);
    if (!ok) toast('这个浏览器不支持朗读', 'err');
  });

  // 对照 PPT：点页码 / 点追问上的「PPT 第 N 页」→ 弹层看那一页
  let pptKlass = null;
  let pptLoading = null;
  const loadPptKlass = async () => {
    if (pptKlass || !pptInfo) return pptKlass;
    if (!pptLoading) {
      pptLoading = getPptClass(pptInfo.classId).then((res) => {
        if (res.ok) pptKlass = res.klass;
        return res;
      }).catch((e) => ({ ok: false, message: e.message || String(e) }));
    }
    const res = await pptLoading;
    pptLoading = null;
    if (!res.ok) { toast(res.message || '读取不到这节课堂的 PPT', 'err', 4200); return null; }
    return pptKlass;
  };
  const openReportSlide = async (no) => {
    if (!pptInfo) { toast('这份报告没有绑定 PPT 课堂'); return; }
    const klass = await loadPptKlass();
    if (!klass) return;
    const slides = klass.slides || [];
    if (!slides.length) { toast('这节课堂没有可显示的页', 'err'); return; }
    let idx = slides.findIndex((s) => s.n === no);
    if (idx < 0) idx = Math.max(0, Math.min(slides.length - 1, no - 1));
    openSlideViewer(klass, idx, {
      badgeOf: (s) => {
        const c = (fb.coverage || []).find((x) => x.slide === s.n);
        if (!c) return '';
        const meta = coverageMeta(c.status);
        return `<span class="slide-cov ${meta.cls}">对照：${esc(c.status)}</span>`;
      },
    });
  };
  if (pptInfo) {
    page.querySelectorAll('[data-covslide]').forEach((b) => b.addEventListener('click', () => openReportSlide(Number(b.dataset.covslide))));
    loadPptKlass(); // 提前取好，点开秒开
  }

  // 追问：提交回答 / 看参考答案
  const qCards = Array.from(page.querySelectorAll('.q-card'));
  qCards.forEach((card, i) => {
    const pptBtn = card.querySelector('[data-qslide]');
    if (pptBtn) pptBtn.addEventListener('click', () => openReportSlide(Number(pptBtn.dataset.qslide)));
    const q = fb.questions[i];
    const ansEl = card.querySelector('[data-ans]');
    const submitBtn = card.querySelector('[data-submit]');
    const statusEl = card.querySelector('[data-status]');
    const refEl = card.querySelector('[data-ref]');
    const gradeEl = card.querySelector('[data-grade]');
    const stateEl = card.querySelector('[data-qstate]');
    const reveal = card.querySelector('[data-reveal]');

    reveal.addEventListener('click', () => {
      const show = refEl.classList.toggle('hidden');
      reveal.innerHTML = show ? `${icon('eye')} 看参考答案` : `${icon('eye')} 收起参考答案`;
    });

    const submit = async () => {
      const text = ansEl.value.trim();
      if (text.replace(/\s/g, '').length < 4) { toast('写几句再交，哪怕只是“我不确定，但我觉得…”', 'err'); ansEl.focus(); return; }
      if (rep.demo && !aiReady()) {
        toast('示例报告不调用模型——配置 Key 后，就能在这里答题并得到判分。', 'err', 4500);
        return;
      }
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spin"></span> 判分中…';
      statusEl.textContent = 'AI 学生正在看你的回答…';
      try {
        let slide = null;
        if (q.slide) {
          const s = ((pptKlass && pptKlass.slides) || []).find((x) => x.n === q.slide);
          if (s) slide = { n: s.n, title: s.title, text: [(s.points || []).join('；'), s.speech || ''].filter(Boolean).join(' ') };
        }
        const res = await gradeAnswer({ question: q.q, reference: q.answer, answer: text, topic: rep.title, why: q.why, slide });
        const record = { answer: text, ...res, at: Date.now() };
        if (rep.demo) {
          rep.answers = rep.answers || {};
          rep.answers[i] = record;
        } else {
          updateReportAnswer(rep.id, i, record);
        }
        ansEl.disabled = true;
        submitBtn.innerHTML = `${icon('check')} 已提交`;
        statusEl.textContent = '已作答';
        stateEl.innerHTML = `<span class="tag jade">${icon('check')} ${res.score} 分</span>`;
        gradeEl.innerHTML = gradeHTML(record);
        reveal.click();
        if (state.settings.voiceOn) speak(`${res.verdict}。${res.missing || ''}`);
        toast(res.score >= 70 ? '这一问答得不赖，卡片已往后推' : '没关系，这一问会留在复习里', res.score >= 70 ? 'ok' : 'err');
      } catch (e) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${icon('send')} 提交回答`;
        statusEl.textContent = '提交失败，可以再试一次';
        toast(e.message || '判分失败', 'err', 5000);
      }
    };
    submitBtn.addEventListener('click', submit);
    ansEl.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); submit(); } });
  });

  // 导出 / 打印 / 删除
  page.querySelector('#btn-md')?.addEventListener('click', () => {
    download(`讲回去_${rep.title}_${fmtDate(rep.createdAt).replace(/[ :]/g, '-')}.md`, toMarkdown(rep), 'text/markdown;charset=utf-8');
    toast('已导出 Markdown 文件');
  });
  page.querySelector('#btn-print')?.addEventListener('click', () => { window.print(); });
  page.querySelector('#btn-del')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '删除这份报告？', danger: true, okText: '删除',
      message: `「${esc(rep.title)}」的这份反馈报告、录像，以及由它生成的追问 / 纠错卡片会一起删除。`,
    });
    if (!ok) return;
    deleteReport(rep.id);
    closeModalIfAny();
    toast('报告已删除');
    ctx.navigate('#/flow');
  });

  // 读取录像
  if (rep.videoKey && !rep.demo) {
    try {
      const blob = await getVideo(rep.videoKey);
      const wrap = page.querySelector('#video-wrap');
      if (!wrap) return;
      if (blob) {
        videoUrl = URL.createObjectURL(blob);
        if (rep.audioOnly) {
          wrap.innerHTML = `<div class="video-mini audio-mini"><audio id="rep-audio" controls playsinline src="${videoUrl}"></audio></div>
            <div class="muted" style="font-size:12.5px;margin-top:8px">${rep.imported ? '导入的录音讲解' : '纯录音（未检测到摄像头）'}，只保存在这台电脑的浏览器里。</div>`;
        } else {
          wrap.innerHTML = `<div class="video-mini"><video id="rep-video" controls playsinline src="${videoUrl}"></video></div>
            <div class="muted" style="font-size:12.5px;margin-top:8px">${rep.imported ? '导入的讲解视频' : '这是你刚才讲的那一段'}，只保存在这台电脑的浏览器里。</div>`;
          fixVideoDuration(wrap.querySelector('#rep-video'));
        }
      } else {
        wrap.innerHTML = `<div class="video-missing">${icon('info')}<span>录像文件不在这台设备上（可能是换了浏览器、清了缓存或导入了备份）。报告和卡片不受影响。</span></div>`;
      }
    } catch {
      const wrap = page.querySelector('#video-wrap');
      if (wrap) wrap.innerHTML = `<div class="video-missing">${icon('info')}<span>读取录像失败，但报告内容不受影响。</span></div>`;
    }
  }
}

function closeModalIfAny() { document.querySelector('.modal-mask')?.remove(); }

export function unmount() {
  if (videoUrl) { URL.revokeObjectURL(videoUrl); videoUrl = ''; }
  activeReport = null;
}
