// 录制棚 · 讲回去：摄像头录制 + 实时转写 + 交给 AI 学生
import {
  state, currentUnit, getUnit, createUnit, saveReport, putVideo, addSeconds, log, setCurrentUnit,
} from '../store.js';
import { askFeedback, aiReady, aiStatusText } from '../ai.js';
import { StudioRecorder } from '../recorder.js';
import {
  icon, esc, toast, modal, fmtClock, fmtDur, fmtDate, uid, PERSONAS, INTENSITIES, SUBJECTS,
  DEMO_TRANSCRIPT, DEMO_FEEDBACK, speak, fixVideoDuration,
} from '../util.js';
import { ctx } from '../ctx.js';

const S = {
  rec: null,
  phase: 'setup', // setup | ready | recording | paused | review | analyzing
  unitId: null, unit: null,
  topic: '', subject: '', goal: '', notes: '',
  persona: 'peer', intensity: 'medium',
  transcript: '', interim: '', speechFinal: '',
  blob: null, durationSec: 0, audioOnly: false, previewUrl: '',
  speechState: 'idle', speechText: '等待开始',
  camError: '', typedMode: false, checked: new Set(),
  analyzeTimer: null, analyzeMask: null, elapsed: 0,
};
let unmounted = false;
let keyHandler = null;

function resetState() {
  if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); }
  if (S.analyzeTimer) { clearInterval(S.analyzeTimer); S.analyzeMask?.remove(); }
  Object.assign(S, {
    rec: null, phase: 'setup', unitId: null, unit: null, topic: '', subject: '', goal: '', notes: '',
    persona: state.settings.persona || 'peer', intensity: state.settings.intensity || 'medium',
    transcript: '', interim: '', speechFinal: '', blob: null, durationSec: 0, audioOnly: false, previewUrl: '',
    speechState: 'idle', speechText: '等待开始', camError: '', typedMode: false, checked: new Set(),
    analyzeTimer: null, analyzeMask: null, elapsed: 0,
  });
}

function charsOf(text) { return String(text || '').replace(/\s+/g, '').length; }

function counters(text, dur) {
  const chars = charsOf(text);
  const rate = dur > 0 ? Math.round(chars / dur * 60) : 0;
  let warn = '';
  if (chars > 0 && chars < 30) warn = '太短了，至少讲两三句';
  else if (rate > 340) warn = '语速偏快，学生可能跟不上';
  else if (rate > 0 && rate < 90 && chars > 60) warn = '语速偏慢，可以再利落一点';
  return { chars, rate, warn };
}

export async function render(page, params) {
  unmounted = false;
  resetState();
  const unit = params.unit ? getUnit(params.unit) : currentUnit();
  if (unit) {
    S.unit = unit; S.unitId = unit.id; S.topic = unit.title; S.subject = unit.subject; S.goal = unit.goal || ''; S.notes = unit.notes || '';
    setCurrentUnit(unit.id);
  }
  const lastReport = unit && unit.reportIds.length ? state.reports.find((r) => r.id === unit.reportIds[0]) : null;
  const notesLines = S.notes.split('\n').map((s) => s.trim().replace(/^\d+[.、)]\s*/, '')).filter(Boolean);

  page.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Studio · 录制棚</div>
        <h1 class="page-title">讲回去</h1>
        <p class="page-sub">${S.topic ? `这一讲：<b style="color:var(--ink)">${esc(S.topic)}</b>。` : ''}对着镜头把知识讲给 AI 学生听，讲错了、卡住了都没关系——它会把听到的都告诉你。</p>
      </div>
      <div class="head-actions">
        ${unit ? `<a class="btn ghost sm" href="#/flow">${icon('arrowLeft')} 回到专题</a>` : ''}
        ${lastReport ? `<a class="btn sm" href="#/report?id=${esc(lastReport.id)}">${icon('fileText')} 上次报告 · ${lastReport.score} 分</a>` : ''}
      </div>
    </div>

    <div class="studio-grid">
      <div class="stage-col">
        <div class="stage" id="stage">
          <video id="cam" playsinline muted autoplay></video>
          <div class="stage-ph" id="place">
            <div class="ph-ico">${icon('camera')}</div>
            <b id="place-title">正在打开摄像头…</b>
            <span id="place-desc">第一次使用请点「允许」使用摄像头和麦克风。</span>
            <div id="place-actions" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center"></div>
          </div>
          <div class="stage-badge"><span class="rec-dot"></span><span id="badge-text">REC</span></div>
          <div class="stage-timer mono" id="timer">00:00</div>
          <button class="stage-mirror" id="mirror" type="button" title="镜像画面">${icon('flip')}</button>
          <div class="stage-ctl" id="ctl">
            <button class="ctl-btn" id="btn-restart" type="button" title="重录" disabled>${icon('redo')}</button>
            <button class="rec-btn" id="btn-rec" type="button" title="开始录制" disabled><span class="rec-core"></span></button>
            <button class="ctl-btn" id="btn-pause" type="button" title="暂停" disabled>${icon('pause')}</button>
          </div>
        </div>

        <div class="card cue-card">
          <div class="cue-head">
            <h3>${icon('lightbulb')} 开讲前看一眼</h3>
            <span class="muted" style="font-size:12px">${S.topic ? esc(S.topic) : '自由讲解'}</span>
          </div>
          ${S.goal ? `<div class="cue" style="margin-bottom:10px">${icon('target')}<span><b style="color:var(--ink)">本讲目标：</b>${esc(S.goal)}</span></div>` : ''}
          ${notesLines.length ? `
            <div class="cue-list" id="cue-list">
              ${notesLines.map((l, i) => `<label class="cue" data-cue="${i}"><input type="checkbox" ${S.checked.has(i) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}
            </div>
            <div class="muted" style="font-size:12px;margin-top:8px">每讲清楚一条就勾掉一条；这些是你上课时记的要点。</div>` : `
            <ul class="cue-tips">
              <li>开头先说一句：“今天我要讲清楚三件事——……”</li>
              <li>每讲一个概念，就举一个自己的例子，别念定义。</li>
              <li>卡住了别停，说出“这里我还没想明白”，这也是有效信息。</li>
            </ul>`}
        </div>
      </div>

      <div class="side-col">
        <div class="card side-card">
          <div class="side-row">
            <span>${icon('user')} 听你讲的是</span>
            <div class="seg" id="seg-persona">
              ${Object.entries(PERSONAS).map(([k, v]) => `<button type="button" data-persona="${k}" class="${S.persona === k ? 'on' : ''}" title="${esc(v.desc)}">${esc(v.short)}</button>`).join('')}
            </div>
          </div>
          <div class="side-row">
            <span>${icon('message')} 追问强度</span>
            <div class="seg" id="seg-intensity">
              ${Object.entries(INTENSITIES).map(([k, v]) => `<button type="button" data-intensity="${k}" class="${S.intensity === k ? 'on' : ''}" title="${esc(v.desc)}">${esc(v.short)}</button>`).join('')}
            </div>
          </div>
          <p class="side-note" id="side-note">${esc(PERSONAS[S.persona].desc)}；${esc(INTENSITIES[S.intensity].desc)}。</p>
        </div>

        <div class="card side-card">
          <div class="transcript-head">
            <h3>${icon('mic')} 讲稿</h3>
            <span class="tag" id="tr-mode">实时转写</span>
          </div>
          <div class="tr-box" id="live" data-ph="开始讲话后，文字会出现在这里……（停止后可以手动修改）"></div>
          <textarea class="textarea tr-edit hidden" id="tr-edit" placeholder="在这里输入或粘贴你要讲的内容……"></textarea>
          <div class="tr-foot">
            <span id="tr-count">0 字</span>
            <span id="tr-rate"></span>
            <span id="tr-warn" class="warn"></span>
          </div>
          <div class="sr-status" id="sr-status"><span class="dot"></span><span id="sr-text">等待开始</span></div>
        </div>

        <div class="card side-card hidden" id="go-card">
          <div class="side-row" style="margin-bottom:12px">
            <span>${icon('clock')} 这段讲解</span>
            <span class="mono muted" id="go-meta" style="font-size:12px"></span>
          </div>
          <button class="btn accent lg block" id="btn-analyze" type="button">${icon('sparkle')} 让 AI 听</button>
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn ghost sm" id="btn-again" type="button" style="flex:1">${icon('redo')} 重录</button>
            <button class="btn ghost sm" id="btn-demo-fill" type="button" style="flex:1" title="填充一段示例讲稿">${icon('fileText')} 填入示例讲稿</button>
          </div>
          <p class="side-note" id="go-note">只会把讲稿文字发给 AI 学生；视频只留在本机浏览器里。</p>
        </div>

        <div class="card side-card" id="free-card">
          <div class="side-row" style="margin-bottom:10px"><span>${icon('bookOpen')} 讲解主题</span><span class="tag" id="free-sub">${esc(S.subject || '自由')}</span></div>
          <input class="input" id="in-topic" maxlength="60" placeholder="例如：热力学第二定律" value="${esc(S.topic)}" autocomplete="off">
          <button type="button" class="link-btn" id="btn-typed" style="margin-top:10px">不想开摄像头？直接写 / 粘贴讲稿 →</button>
        </div>
      </div>
    </div>`;

  // ---------- 元素引用 ----------
  const $ = (id) => document.getElementById(id);
  const cam = $('cam'), stage = $('stage'), place = $('place'), live = $('live'), trEdit = $('tr-edit');

  // ---------- 占位层 ----------
  function setPlace(html) {
    place.innerHTML = html;
    place.classList.remove('hidden');
  }
  function hidePlace() { place.classList.add('hidden'); }

  function showCamError(msg) {
    S.camError = msg;
    S.phase = 'setup';
    syncUI();
    setPlace(`
      <div class="ph-ico">${icon('alert')}</div>
      <b>打不开摄像头</b>
      <span>${esc(msg)}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="btn sm" id="btn-retry" type="button">${icon('redo')} 重试</button>
        <button class="btn sm ghost" id="btn-typed2" type="button">${icon('fileText')} 直接用文字讲稿</button>
      </div>`);
    $('btn-retry')?.addEventListener('click', initCamera);
    $('btn-typed2')?.addEventListener('click', enterTypedMode);
  }

  function showReviewPlace() {
    if (S.blob) { hidePlace(); return; }
    setPlace(`
      <div class="ph-ico">${icon('fileText')}</div>
      <b>文字讲稿模式</b>
      <span>没有录像，也没有关系：右侧把讲稿写好，同样可以让 AI 学生听、追问、纠错。</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="btn sm" id="btn-recam" type="button">${icon('camera')} 打开摄像头录一段</button>
      </div>`);
    $('btn-recam')?.addEventListener('click', () => { S.typedMode = false; S.blob = null; S.phase = 'setup'; syncUI(); initCamera(); });
  }

  // ---------- 计数与 UI 同步 ----------
  function updateCounters() {
    const dur = S.phase === 'review' ? S.durationSec : Math.max(S.elapsed, 0);
    const text = S.phase === 'review' ? S.transcript : (S.speechFinal + S.interim);
    const c = counters(text, dur);
    $('tr-count').textContent = `${c.chars} 字`;
    $('tr-rate').textContent = c.rate ? `约 ${c.rate} 字/分` : '';
    const w = $('tr-warn');
    w.textContent = c.warn; w.className = c.warn ? 'warn' : '';
  }

  function paintLive() {
    if (!live) return;
    const f = S.speechFinal || '';
    const it = S.interim || '';
    live.innerHTML = esc(f) + (it ? `<span class="interim">${esc(it)}</span>` : '');
    live.scrollTop = live.scrollHeight;
    updateCounters();
  }

  function setSpeechStatus(stateName, text) {
    S.speechState = stateName; S.speechText = text;
    const el = $('sr-status');
    if (!el) return;
    el.className = `sr-status ${stateName === 'on' ? 'on' : stateName === 'warn' ? 'warn' : ''}`;
    $('sr-text').textContent = text;
  }

  function syncUI() {
    if (!stage) return;
    const p = S.phase;
    stage.classList.toggle('live', p === 'recording');
    stage.classList.toggle('paused', p === 'paused');
    stage.classList.toggle('ready', p === 'ready' || p === 'recording' || p === 'paused');
    stage.classList.toggle('take-mode', p === 'review');

    const rec = $('btn-rec'), pause = $('btn-pause'), restart = $('btn-restart');
    rec.classList.toggle('recording', p === 'recording' || p === 'paused');
    rec.classList.toggle('paused', p === 'paused');
    rec.disabled = p === 'review' || p === 'setup' && !S.rec?.stream;
    rec.title = p === 'recording' || p === 'paused' ? '结束录制' : '开始录制';
    pause.disabled = !(p === 'recording' || p === 'paused');
    pause.innerHTML = icon(p === 'paused' ? 'play' : 'pause');
    pause.title = p === 'paused' ? '继续' : '暂停';
    restart.disabled = !(p === 'recording' || p === 'paused' || p === 'review');
    $('ctl').classList.toggle('hidden', p === 'review');

    $('badge-text').textContent = p === 'paused' ? '已暂停' : 'REC · 录制中';
    $('timer').textContent = fmtClock(p === 'review' ? S.durationSec : S.elapsed);

    // 讲稿区域
    const editMode = p === 'review';
    live.classList.toggle('hidden', editMode);
    trEdit.classList.toggle('hidden', !editMode);
    $('tr-mode').textContent = editMode ? '可编辑校对' : '实时转写';
    $('go-card').classList.toggle('hidden', !editMode);
    $('free-card').classList.toggle('hidden', !!S.unit && editMode);

    if (editMode) {
      if (trEdit.value !== S.transcript) trEdit.value = S.transcript;
      const c = counters(S.transcript, S.durationSec);
      $('go-meta').textContent = `${fmtDur(S.durationSec)} · ${c.chars} 字`;
    }

    // 学生人设只能在开录前改
    const locked = p === 'recording' || p === 'paused' || p === 'analyzing';
    document.querySelectorAll('#seg-persona button, #seg-intensity button').forEach((b) => { b.disabled = locked; b.style.opacity = locked ? '.55' : ''; });
    $('side-note').textContent = `${PERSONAS[S.persona].desc}；${INTENSITIES[S.intensity].desc}。`;

    // 摄像头 video 与回放
    cam.classList.toggle('hidden', p === 'review' || S.audioOnly);
    let take = $('take-video');
    if (p === 'review' && S.blob && S.previewUrl) {
      if (!take) {
        take = document.createElement('video');
        take.id = 'take-video'; take.className = 'take'; take.controls = true; take.playsInline = true;
        stage.insertBefore(take, place);
      }
      if (take.src !== S.previewUrl) {
        take.src = S.previewUrl;
        fixVideoDuration(take);
      }
      take.classList.remove('hidden');
    } else if (take) {
      take.classList.add('hidden');
    }
    updateCounters();
  }

  // ---------- 录制器 ----------
  function bindRecorder() {
    if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } }
    S.rec = new StudioRecorder(cam, {
      onTick(sec) {
        S.elapsed = sec;
        const t = $('timer');
        if (t) t.textContent = fmtClock(sec);
        if (S.phase === 'recording') updateCounters();
      },
      onState() { /* 由 phase 驱动 */ },
      onSpeech({ final, interim }) {
        S.speechFinal = final || '';
        S.interim = interim || '';
        paintLive();
      },
      onSpeechStatus({ state: stt, text }) {
        setSpeechStatus(stt, text);
        if (stt === 'warn') toast(text, 'err', 4200);
      },
      onError(msg) { toast(msg, 'err', 5000); },
    });
  }

  async function initCamera() {
    if (unmounted) return;
    setPlace(`
      <div class="ph-ico">${icon('camera')}</div>
      <b>正在打开摄像头…</b>
      <span>第一次使用请点「允许」使用摄像头和麦克风。</span>`);
    bindRecorder();
    try {
      const { audioOnly } = await S.rec.init();
      if (unmounted || S.rec?.destroyed) return;
      S.audioOnly = audioOnly;
      hidePlace();
      S.phase = 'ready';
      S.camError = '';
      setSpeechStatus('idle', audioOnly ? '未检测到摄像头，已切换为纯录音模式' : '准备就绪，点红色按钮开始讲');
      syncUI();
      if (audioOnly) {
        toast('没检测到摄像头，已切换为纯录音模式');
        place.classList.remove('hidden');
        place.style.background = 'transparent';
        place.innerHTML = `
          <div class="ph-ico">${icon('mic')}</div>
          <b>纯录音模式</b>
          <span>没有检测到摄像头，但可以正常录音、转写，AI 学生一样能听你讲。</span>`;
      }
    } catch (e) {
      if (unmounted) return;
      showCamError(e.message || String(e));
      setSpeechStatus('warn', '摄像头未打开，可改用文字讲稿');
    }
  }

  async function startRecording() {
    if (!S.rec || !S.rec.stream) { await initCamera(); if (S.phase !== 'ready') return; }
    try {
      S.speechFinal = ''; S.interim = ''; S.transcript = ''; S.elapsed = 0; S.checked.clear();
      paintLive();
      await S.rec.start();
      S.phase = 'recording';
      setSpeechStatus('on', '正在实时转写，边说边出字');
      syncUI();
    } catch (e) {
      toast(e.message || '开始录制失败', 'err', 5000);
    }
  }

  async function stopRecording() {
    if (!S.rec) return;
    const interim = S.interim;
    $('btn-rec').disabled = true;
    const res = await S.rec.stop();
    if (unmounted) return;
    S.durationSec = res.durationSec;
    S.audioOnly = res.audioOnly;
    let text = res.transcript || '';
    if (interim && !text.endsWith(interim)) {
      text = (text && !/[，。！？；：,.!?;:]$/.test(text) ? text + '，' : text) + interim;
    }
    S.transcript = text.trim();
    S.speechFinal = S.transcript; S.interim = '';
    S.blob = res.blob && res.blob.size > 0 ? res.blob : null;
    if (S.previewUrl) URL.revokeObjectURL(S.previewUrl);
    S.previewUrl = S.blob ? URL.createObjectURL(S.blob) : '';
    S.phase = 'review';
    setSpeechStatus('idle', '已停止录制，可以在上面修改讲稿');
    syncUI();
    showReviewPlace();
    if (charsOf(S.transcript) === 0) {
      // 没有转写结果（浏览器不支持 / 未授权语音识别）：给出示例入口
      $('go-note').innerHTML = `没有拿到语音转写结果——可以直接在右侧把讲稿写出来，或点「填入示例讲稿」先体验完整流程。`;
      setTimeout(() => trEdit.focus(), 60);
    } else if (charsOf(S.transcript) < 30) {
      toast('讲稿还很短，可以再补几句，或直接在右侧修改', 'err', 3600);
    }
  }

  async function restartRecording() {
    if (S.phase === 'review') {
      // 丢弃当前 Take，重新打开摄像头
      if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); S.previewUrl = ''; }
      S.blob = null; S.transcript = ''; S.durationSec = 0; S.speechFinal = ''; S.interim = '';
      trEdit.value = ''; live.innerHTML = '';
      hidePlace();
      await initCamera();
      return;
    }
    if (S.rec) {
      await S.rec.restart();
      S.speechFinal = ''; S.interim = ''; S.elapsed = 0; S.checked.clear();
      paintLive();
      S.phase = 'ready';
      setSpeechStatus('idle', '已重置，点红色按钮重新开始');
      syncUI();
    }
  }

  function enterTypedMode() {
    S.typedMode = true;
    S.blob = null;
    if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } }
    S.rec = null;
    cam.srcObject = null;
    S.phase = 'review';
    S.durationSec = 0;
    setSpeechStatus('idle', '文字讲稿模式：写完 / 粘贴后让 AI 听');
    syncUI();
    showReviewPlace();
    setTimeout(() => trEdit.focus(), 60);
  }

  // ---------- 交给 AI ----------
  function ensureUnit() {
    if (S.unitId) return S.unitId;
    const topic = (S.topic || '').trim() || '自由讲解';
    try {
      const u = createUnit({ subject: S.subject || '其他', title: topic, goal: S.goal || '' });
      S.unit = u; S.unitId = u.id; S.topic = u.title; S.subject = u.subject;
      return u.id;
    } catch { return null; }
  }

  const STATUS_TEXTS = ['学生正在认真听你讲…', '在记下没听懂、跟不上地方…', '在整理想举手追问的问题…', '在写给你的反馈报告…'];

  function showAnalyzing() {
    S.phase = 'analyzing';
    let i = 0;
    S.analyzeMask = document.createElement('div');
    S.analyzeMask.className = 'analyze-mask';
    S.analyzeMask.innerHTML = `
      <div class="analyze-card">
        <div class="a-icon">${icon('headphones')}</div>
        <h3>AI 学生正在听你讲</h3>
        <p id="a-text">${STATUS_TEXTS[0]}</p>
        <div class="a-dots" id="a-dots">${STATUS_TEXTS.map((_, k) => `<i class="${k === 0 ? 'on' : ''}"></i>`).join('')}</div>
      </div>`;
    document.body.appendChild(S.analyzeMask);
    S.analyzeTimer = setInterval(() => {
      i = (i + 1) % STATUS_TEXTS.length;
      const t = document.getElementById('a-text');
      if (t) t.textContent = STATUS_TEXTS[i];
      const dots = document.querySelectorAll('#a-dots i');
      dots.forEach((d, k) => d.classList.toggle('on', k <= i));
    }, 2600);
  }

  function hideAnalyzing() {
    if (S.analyzeTimer) { clearInterval(S.analyzeTimer); S.analyzeTimer = null; }
    if (S.analyzeMask) { S.analyzeMask.remove(); S.analyzeMask = null; }
  }

  async function analyze() {
    if (S.phase === 'analyzing') return;
    const text = S.transcript.trim();
    if (charsOf(text) < 20) {
      toast('讲稿太短了——至少讲两三句，让 AI 学生有东西可听', 'err');
      trEdit.focus();
      return;
    }
    if (!aiReady()) {
      modal({
        title: '还没有配置模型',
        body: `
          <p style="margin:0 0 14px;color:var(--ink-2);line-height:1.8;font-size:14.5px">让 AI 听你讲需要一个模型通道（DeepSeek 或其他 OpenAI 兼容接口）。两种办法：</p>
          <div class="card panel" style="padding:14px 16px;margin-bottom:10px">
            <b style="font-size:14px">① 本机启动服务（推荐）</b>
            <p class="muted" style="margin:4px 0 0;font-size:13px;line-height:1.75">把项目里的 <code style="font-family:var(--mono);font-size:12px">.env.example</code> 复制为 <code style="font-family:var(--mono);font-size:12px">.env</code>，填入 <code style="font-family:var(--mono);font-size:12px">TALKBACK_API_KEY</code>，双击 <code style="font-family:var(--mono);font-size:12px">start.bat</code> 后打开页面。</p>
          </div>
          <div class="card panel" style="padding:14px 16px;margin-bottom:16px">
            <b style="font-size:14px">② 在页面里填 Key（直连模式）</b>
            <p class="muted" style="margin:4px 0 0;font-size:13px;line-height:1.75">去「档案 → 设置」填入你的 API Key，它只存在这个浏览器里。<br>你也可以先看一份<button type="button" class="link-btn" id="dl-demo">示例反馈报告</button>感受一下。</p>
          </div>
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button class="btn" id="dl-close" type="button">先不用</button>
            <a class="btn primary" href="#/archive?focus=settings" id="dl-go">去设置</a>
          </div>`,
      });
      document.getElementById('dl-close')?.addEventListener('click', () => document.querySelector('.modal-mask')?.remove());
      document.getElementById('dl-go')?.addEventListener('click', () => document.querySelector('.modal-mask')?.remove());
      document.getElementById('dl-demo')?.addEventListener('click', () => {
        document.querySelector('.modal-mask')?.remove();
        ctx.navigate('#/report?demo=1');
      });
      return;
    }

    showAnalyzing();
    try {
      const fb = await askFeedback({
        topic: S.topic || '自由讲解', subject: S.subject, goal: S.goal, notes: S.notes,
        persona: S.persona, intensity: S.intensity, durationSec: S.durationSec, transcript: text,
      });
      const unitId = ensureUnit();
      const id = uid('r');
      let videoKey = null;
      if (S.blob) {
        videoKey = `vid_${id}`;
        try { await putVideo(videoKey, S.blob); } catch (e) { console.warn('[video] 保存失败', e); videoKey = null; }
      }
      const c = counters(text, S.durationSec);
      const report = {
        id, unitId, title: S.topic || '自由讲解', subject: S.subject, goal: S.goal, notes: S.notes,
        createdAt: Date.now(), durationSec: S.durationSec, chars: c.chars, transcript: text,
        persona: S.persona, intensity: S.intensity, videoKey, audioOnly: S.audioOnly,
        feedback: fb, score: fb.overall, answers: {},
      };
      saveReport(report);
      addSeconds(S.durationSec);
      hideAnalyzing();
      S.phase = 'done';
      toast(`AI 学生听完了：${fb.overall} 分，有 ${fb.questions.length} 个追问`);
      if (state.settings.voiceOn) {
        speak(`${fb.verdict}`);
      }
      ctx.navigate(`#/report?id=${id}`);
    } catch (e) {
      hideAnalyzing();
      S.phase = 'review';
      syncUI();
      toast(e.message || 'AI 没有回应，请稍后再试', 'err', 6000);
    }
  }

  // ---------- 事件绑定 ----------
  $('btn-rec').addEventListener('click', () => {
    if (S.phase === 'ready') startRecording();
    else if (S.phase === 'recording' || S.phase === 'paused') stopRecording();
  });
  $('btn-pause').addEventListener('click', () => {
    if (!S.rec) return;
    if (S.phase === 'recording') { S.rec.pause(); S.phase = 'paused'; syncUI(); }
    else if (S.phase === 'paused') { S.rec.resume(); S.phase = 'recording'; syncUI(); }
  });
  $('btn-restart').addEventListener('click', () => { restartRecording(); });
  $('mirror').addEventListener('click', () => {
    const off = cam.classList.toggle('mirror-off');
    toast(off ? '已关闭镜像' : '已开启镜像', 'ok', 1200);
  });

  document.querySelectorAll('#seg-persona button').forEach((b) => b.addEventListener('click', () => {
    if (b.disabled) return;
    S.persona = b.dataset.persona;
    state.settings.persona = S.persona; 
    document.querySelectorAll('#seg-persona button').forEach((x) => x.classList.toggle('on', x === b));
    syncUI();
  }));
  document.querySelectorAll('#seg-intensity button').forEach((b) => b.addEventListener('click', () => {
    if (b.disabled) return;
    S.intensity = b.dataset.intensity;
    state.settings.intensity = S.intensity;
    document.querySelectorAll('#seg-intensity button').forEach((x) => x.classList.toggle('on', x === b));
    syncUI();
  }));

  trEdit.addEventListener('input', () => {
    S.transcript = trEdit.value;
    updateCounters();
    const c = counters(S.transcript, S.durationSec);
    $('go-meta').textContent = `${fmtDur(S.durationSec)} · ${c.chars} 字`;
  });

  $('btn-analyze').addEventListener('click', analyze);
  $('btn-again').addEventListener('click', () => restartRecording());
  $('btn-demo-fill').addEventListener('click', () => {
    S.transcript = DEMO_TRANSCRIPT;
    if (!S.durationSec || S.durationSec < 60) S.durationSec = 112; // 示例讲稿按约 2 分钟计
    S.blob = S.blob || null;
    trEdit.value = DEMO_TRANSCRIPT;
    syncUI();
    showReviewPlace();
    toast('已填入示例讲稿，点「让 AI 听」看看效果');
  });
  $('btn-typed').addEventListener('click', enterTypedMode);
  $('in-topic').addEventListener('input', (e) => { S.topic = e.target.value; });

  // 提示要点勾选
  document.querySelectorAll('#cue-list input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const i = Number(cb.closest('[data-cue]').dataset.cue);
      if (cb.checked) S.checked.add(i); else S.checked.delete(i);
      cb.closest('.cue').classList.toggle('checked', cb.checked);
    });
  });

  // 快捷键：仅复习页用，这里不抢键
  keyHandler = null;

  syncUI();
  if (!S.unit) {
    S.phase = 'setup';
    setPlace(`
      <div class="ph-ico">${icon('camera')}</div>
      <b>准备好了吗？</b>
      <span>点下面的红色按钮开始讲；也可以在右侧先写下主题。</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="btn sm" id="btn-start-cam" type="button">${icon('camera')} 打开摄像头</button>
        <button class="btn sm ghost" id="btn-typed3" type="button">${icon('fileText')} 用文字讲稿</button>
      </div>`);
    $('btn-start-cam')?.addEventListener('click', initCamera);
    $('btn-typed3')?.addEventListener('click', () => {
      const t = $('in-topic').value.trim();
      if (t) { S.topic = t; try { const u = createUnit({ subject: '其他', title: t }); S.unit = u; S.unitId = u.id; S.subject = u.subject; $('free-sub').textContent = u.subject; } catch { /* ignore */ } }
      enterTypedMode();
    });
    // 无专题时：若已经填了主题，点录制按钮时自动建专题
  } else {
    initCamera();
  }
}

export function unmount() {
  unmounted = true;
  if (S.analyzeTimer) { clearInterval(S.analyzeTimer); S.analyzeTimer = null; }
  if (S.analyzeMask) { S.analyzeMask.remove(); S.analyzeMask = null; }
  if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } S.rec = null; }
  if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); S.previewUrl = ''; }
  if (keyHandler) { document.removeEventListener('keydown', keyHandler); keyHandler = null; }
}
