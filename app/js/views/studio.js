// 录制棚 · 讲回去：摄像头录制 + 实时转写 + 导入已录好的视频/录音 + 手写笔记识别 + 交给 AI 学生
import {
  state, currentUnit, getUnit, createUnit, saveReport, putVideo, getVideo, delVideo, delVideoByPrefix, addSeconds, log, setCurrentUnit,
  updateUnit, setSetting, memoryPrompt, profilePrompt, kbSearch,
} from '../store.js';
import { askFeedback, aiReady, aiStatusText, ocrHandwriting } from '../ai.js';
import { transcribeBlob, ASR_MODELS, DEFAULT_ASR_MODEL } from '../asr.js';
import { StudioRecorder } from '../recorder.js';
import { mergedContext } from '../hub.js';
import {
  boundClass, getClass, openClassPicker, slidesForPrompt, slideHTML, openSlideViewer, takeClassPoints,
} from '../ppt.js';
import {
  icon, esc, toast, modal, confirmDialog, clamp, snip, fmtClock, fmtDur, fmtDate, uid,
  PERSONAS, INTENSITIES, SUBJECTS, DEMO_TRANSCRIPT, DEMO_FEEDBACK, speak, fixVideoDuration,
} from '../util.js';
import { ctx } from '../ctx.js';

const S = {
  rec: null,
  phase: 'setup', // setup | ready | recording | paused | review | analyzing
  unitId: null, unit: null,
  topic: '', subject: '', goal: '', notes: '',
  persona: 'peer', intensity: 'medium',
  transcript: '', interim: '', speechFinal: '',
  blob: null, durationSec: 0, audioOnly: false, previewUrl: '', importName: '',
  // 草稿类型：'import' 导入的文件 / 'record' 摄像头或麦克风现场录制；draftName 是展示用名字
  draftKind: 'import', draftName: '', draftParts: 0,
  transcribing: false, notesTimer: null, cueTimer: null,
  speechState: 'idle', speechText: '等待开始',
  camError: '', typedMode: false, checked: new Set(),
  analyzeTimer: null, analyzeMask: null, elapsed: 0,
  // 讲解 PPT：绑定的 OpenMAIC 课堂（klass）与当前页
  ppt: { classId: '', klass: null, idx: 0, loading: false, error: '', stale: false, collapsed: false, open: false },
};
let unmounted = false;
let keyHandler = null;
let asrSeq = 0;

/* ---------- 草稿：视频/录音先落盘，卡顿、刷新、崩溃后回来还能接着用 ----------
   不管是导入的视频，还是摄像头/麦克风现场录的，都先写进 IndexedDB（draft_import）；
   录制过程中每秒把新分片存成 draft_import_p<i>，停止后再合并成一整段存回 draft_import。
   讲稿、时长、类型记在 localStorage 的草稿元信息里。转写时每听完一段也会把文字同步进草稿，
   所以转写再久、页面被刷新或崩掉，回来都能找回视频和已经转出来的文字。
   让 AI 听完（存成报告）或用户主动重录/改文字稿时，才清掉这份草稿。 */
const DRAFT_VIDEO_KEY = 'draft_import';
const DRAFT_PART_PREFIX = 'draft_import_p';
const DRAFT_META_KEY = 'talkback.import.draft';
let draftTimer = null;
// 所有草稿写盘串行执行，避免「录制分片还在写、停止后整段又写、清理又删」互相踩踏
let draftChain = Promise.resolve();
// 转写计时（让用户看得出还在跑，不是卡死）
let asrNote = '';
let asrTickTimer = null;

function draftPartKey(i) { return `${DRAFT_PART_PREFIX}${i}`; }

function readDraftMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(DRAFT_META_KEY) || 'null');
    return m && typeof m === 'object' ? m : null;
  } catch { return null; }
}
function writeDraftMeta(meta) {
  try {
    if (meta) localStorage.setItem(DRAFT_META_KEY, JSON.stringify(meta));
    else localStorage.removeItem(DRAFT_META_KEY);
  } catch { /* ignore */ }
}
/** 正在录制 / 暂停时的实时讲稿（实时转写结果在 speechFinal / interim 里，还没并进 transcript） */
function liveTranscriptText() {
  if (S.phase === 'recording' || S.phase === 'paused') {
    const live = [S.speechFinal, S.interim].filter(Boolean).join('');
    if (live) return live;
  }
  return S.transcript || '';
}
function draftMetaFromState(overrides = {}) {
  return Object.assign({
    kind: S.draftKind || 'import', name: S.draftName || S.importName || '',
    audioOnly: !!S.audioOnly, durationSec: Math.round(S.durationSec || S.elapsed || 0),
    transcript: liveTranscriptText(), topic: S.topic || '', parts: Number(S.draftParts) || 0, at: Date.now(),
  }, overrides);
}
/** 讲稿 / 时长有变化时把草稿元信息跟上（防抖，避免每敲一个字写一次）；没有草稿就什么都不做 */
function syncDraftMeta(now = false) {
  if (!readDraftMeta()) return;
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
  const write = () => { if (readDraftMeta()) writeDraftMeta(draftMetaFromState()); };
  if (now) write(); else draftTimer = setTimeout(() => { draftTimer = null; write(); }, 400);
}
async function clearDraft() {
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
  writeDraftMeta(null);
  const job = draftChain.catch(() => {}).then(async () => {
    await delVideo(DRAFT_VIDEO_KEY);
    await delVideoByPrefix(DRAFT_PART_PREFIX);
  });
  draftChain = job.catch(() => {});
  try { await job; } catch { /* ignore */ }
}

/** 停止录制后：把整段视频存进草稿、写好元信息，并清掉边录边存的分片 */
function saveRecordingDraft(blob) {
  const job = draftChain.catch(() => {}).then(async () => {
    let saved = false;
    if (blob && blob.size > 0) {
      try { await putVideo(DRAFT_VIDEO_KEY, blob); saved = true; } catch (e) { console.warn('[draft] 录制视频落盘失败', e); }
    }
    if (saved) {
      S.draftParts = 0;
      writeDraftMeta(draftMetaFromState({ parts: 0 }));
      await delVideoByPrefix(DRAFT_PART_PREFIX);
      return true;
    }
    // 整段落盘失败（如空间不够）：分片还在，元信息保留分片数量，恢复时按分片拼回
    writeDraftMeta(draftMetaFromState({ parts: Number(S.draftParts) || 0 }));
    return false;
  });
  draftChain = job.catch(() => {});
  return job;
}

// 录制过程中每秒把新分片落一次盘：哪怕页面崩了、电脑重启，也能恢复出已经录下的部分
function queueRecordingCheckpoint() {
  if ((S.phase !== 'recording' && S.phase !== 'paused') || !S.rec) return;
  let fresh = [];
  try { fresh = S.rec.takeFreshChunks() || []; } catch { fresh = []; }
  if (!fresh.length) { syncDraftMeta(); return; }
  if (!S.draftName) {
    S.draftName = `录制于 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  }
  const batch = fresh.map((blob) => ({ i: S.draftParts++, blob }));
  // 先写上元信息（哪怕分片还在排队写入），恢复时才知道有这份录制草稿
  if (!readDraftMeta()) writeDraftMeta(draftMetaFromState());
  const job = draftChain.catch(() => {}).then(async () => {
    for (const item of batch) {
      if (!item.blob || !item.blob.size) continue;
      try { await putVideo(draftPartKey(item.i), item.blob); } catch (e) { console.warn('[draft] 录制分片落盘失败', e); break; }
    }
    // 已录制时长也在推进，元信息跟上（没有草稿时不要凭空写出来）
    if (readDraftMeta()) writeDraftMeta(draftMetaFromState());
  });
  draftChain = job.catch(() => {});
}

const IMPORT_ACCEPT = 'video/*,audio/*,.mp4,.m4v,.mov,.webm,.mkv,.avi,.mp3,.m4a,.wav,.aac,.ogg,.flac';

function startAsrClock() {
  stopAsrClock();
  const t0 = Date.now();
  asrTickTimer = setInterval(() => {
    if (!asrNote) return;
    const el = document.getElementById('tp-text');
    if (el) el.textContent = `${asrNote} · 已用 ${Math.max(0, Math.round((Date.now() - t0) / 1000))} 秒`;
  }, 1000);
}
function stopAsrClock() {
  if (asrTickTimer) { clearInterval(asrTickTimer); asrTickTimer = null; }
}

function resetState() {
  stopAsrClock();
  asrNote = '';
  if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); }
  if (S.analyzeTimer) { clearInterval(S.analyzeTimer); S.analyzeMask?.remove(); }
  if (S.notesTimer) { clearTimeout(S.notesTimer); S.notesTimer = null; }
  if (S.cueTimer) { clearTimeout(S.cueTimer); S.cueTimer = null; }
  Object.assign(S, {
    rec: null, phase: 'setup', unitId: null, unit: null, topic: '', subject: '', goal: '', notes: '',
    persona: state.settings.persona || 'peer', intensity: state.settings.intensity || 'medium',
    transcript: '', interim: '', speechFinal: '', blob: null, durationSec: 0, audioOnly: false, previewUrl: '', importName: '',
    draftKind: 'import', draftName: '', draftParts: 0,
    transcribing: false, notesTimer: null, cueTimer: null,
    speechState: 'idle', speechText: '等待开始', camError: '', typedMode: false, checked: new Set(),
    analyzeTimer: null, analyzeMask: null, elapsed: 0,
    ppt: { classId: '', klass: null, idx: 0, loading: false, error: '', stale: false, collapsed: false, open: false },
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

/** 把图片压到不超过 maxSide 的 JPEG dataURL（给手写识别用） */
async function imageToDataUrl(file, maxSide = 1600) {
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('浏览器打不开这张图片（HEIC 等格式请先转成 JPG / PNG）');
  }
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#ffffff';
  cx.fillRect(0, 0, w, h);
  cx.drawImage(bmp, 0, 0, w, h);
  try { bmp.close(); } catch { /* ignore */ }
  return cv.toDataURL('image/jpeg', 0.86);
}

export async function render(page, params) {
  unmounted = false;
  asrSeq++;
  resetState();
  const unit = params.unit ? getUnit(params.unit) : currentUnit();
  if (unit) {
    S.unit = unit; S.unitId = unit.id; S.topic = unit.title; S.subject = unit.subject; S.goal = unit.goal || ''; S.notes = unit.notes || '';
    setCurrentUnit(unit.id);
  }
  const lastReport = unit && unit.reportIds.length ? state.reports.find((r) => r.id === unit.reportIds[0]) : null;
  const asrModel = ASR_MODELS[state.settings.asrModel] ? state.settings.asrModel : DEFAULT_ASR_MODEL;

  /** 开讲前的提示卡内容（笔记变化后可以原地重绘） */
  const cueCardInner = () => {
    const lines = [];
    const push = (s) => {
      const t = String(s || '').trim().replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, '');
      if (t.length >= 2 && !lines.includes(t)) lines.push(t);
    };
    for (const k of S.unit?.keypoints || []) push(k);
    for (const l of S.notes.split('\n')) push(l);
    const notesLines = lines.slice(0, 14);
    return `
      <div class="cue-head">
        <h3>${icon('lightbulb')} 开讲前看一眼</h3>
        <span class="muted" style="font-size:12px">${S.topic ? esc(S.topic) : '自由讲解'}</span>
      </div>
      ${S.goal ? `<div class="cue" style="margin-bottom:10px">${icon('target')}<span><b style="color:var(--ink)">本讲目标：</b>${esc(S.goal)}</span></div>` : ''}
      ${notesLines.length ? `
        <div class="cue-list" id="cue-list">
          ${notesLines.map((l, i) => `<label class="cue ${S.checked.has(i) ? 'checked' : ''}" data-cue="${i}"><input type="checkbox" ${S.checked.has(i) ? 'checked' : ''}><span>${esc(snip(l, 130))}</span></label>`).join('')}
        </div>
        <div class="muted" style="font-size:12px;margin-top:8px">每讲清楚一条就勾掉一条；这些是这节课的<b style="color:var(--ink-2)">知识清单</b>和你上课记的要点。</div>` : `
        <ul class="cue-tips">
          <li>开头先说一句：“今天我要讲清楚三件事——……”</li>
          <li>每讲一个概念，就举一个自己的例子，别念定义。</li>
          <li>卡住了别停，说出“这里我还没想明白”，这也是有效信息。</li>
        </ul>`}`;
  };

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

        <div class="card ppt-card" id="ppt-card" aria-live="polite"></div>

        <div class="card cue-card">${cueCardInner()}</div>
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
          <div class="tr-progress hidden" id="tr-progress">
            <div class="tp-bar" id="tp-bar"><i id="tp-fill"></i></div>
            <span id="tp-text"></span>
          </div>
          <div class="tr-foot">
            <span id="tr-count">0 字</span>
            <span id="tr-rate"></span>
            <span id="tr-warn" class="warn"></span>
          </div>
          <div class="sr-status" id="sr-status"><span class="dot"></span><span id="sr-text">等待开始</span></div>
          <div class="tr-tools" id="tr-tools">
            <label for="asr-model">语音转写模型</label>
            <select id="asr-model">
              ${Object.entries(ASR_MODELS).map(([k, v]) => `<option value="${k}" ${k === asrModel ? 'selected' : ''} title="${esc(v.desc)}">${esc(v.label)} · ${esc(v.size)}${k === 'small' ? '（推荐）' : ''}</option>`).join('')}
            </select>
            <button type="button" class="link-btn hidden" id="btn-retranscribe">重新转写</button>
          </div>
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

        <div class="card side-card" id="notes-card">
          <div class="transcript-head">
            <h3>${icon('bookOpen')} 上课笔记</h3>
            <button class="btn ghost sm" id="btn-ocr" type="button" title="把纸上的手写笔记拍下来，自动转成文字">${icon('camera')} 拍图识别</button>
          </div>
          <textarea class="textarea notes-edit" id="notes-edit" placeholder="上课时记的要点，会作为背景知识一起给 AI 学生；也可以点右上角「拍图识别」，把纸上的手写笔记拍下来自动转成文字。">${esc(S.notes)}</textarea>
          <div class="ocr-status hidden" id="ocr-status"><span class="mini-spin"></span><span id="ocr-text"></span></div>
          <input type="file" id="file-note" accept="image/*" multiple hidden>
        </div>

        <div class="card side-card" id="free-card">
          <div class="side-row" style="margin-bottom:10px"><span>${icon('bookOpen')} 讲解主题</span><span class="tag" id="free-sub">${esc(S.subject || '自由')}</span></div>
          <input class="input" id="in-topic" maxlength="60" placeholder="例如：热力学第二定律" value="${esc(S.topic)}" autocomplete="off">
          <div class="free-links">
            <button type="button" class="link-btn" id="btn-import-link">${icon('upload')} 导入已录好的讲解视频 / 录音 →</button>
            <button type="button" class="link-btn" id="btn-typed">不想开摄像头？直接写 / 粘贴讲稿 →</button>
          </div>
        </div>
      </div>
    </div>

    <input type="file" id="file-media" accept="${IMPORT_ACCEPT}" hidden>`;

  // ---------- 元素引用 ----------
  const $ = (id) => document.getElementById(id);
  const cam = $('cam'), stage = $('stage'), place = $('place'), live = $('live'), trEdit = $('tr-edit');
  const notesEdit = $('notes-edit');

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
        <button class="btn sm ghost" id="btn-import-place" type="button">${icon('upload')} 导入视频 / 录音</button>
      </div>`);
    $('btn-retry')?.addEventListener('click', initCamera);
    $('btn-typed2')?.addEventListener('click', enterTypedMode);
    $('btn-import-place')?.addEventListener('click', pickMedia);
  }

  function showReviewPlace() {
    if (S.blob) { hidePlace(); return; }
    setPlace(`
      <div class="ph-ico">${icon('fileText')}</div>
      <b>文字讲稿模式</b>
      <span>没有录像，也没有关系：右侧把讲稿写好，同样可以让 AI 学生听、追问、纠错。</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="btn sm" id="btn-recam" type="button">${icon('camera')} 打开摄像头录一段</button>
        <button class="btn sm ghost" id="btn-import-place2" type="button">${icon('upload')} 导入视频 / 录音</button>
      </div>`);
    $('btn-recam')?.addEventListener('click', () => { S.typedMode = false; S.blob = null; S.phase = 'setup'; syncUI(); initCamera(); });
    $('btn-import-place2')?.addEventListener('click', pickMedia);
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

  function updateGoMeta() {
    const el = $('go-meta');
    if (!el) return;
    const c = counters(S.transcript, S.durationSec);
    el.textContent = `${fmtDur(S.durationSec)} · ${c.chars} 字`;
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

  function setAsrProgress(pct, text, indeterminate = false) {
    const box = $('tr-progress');
    if (!box) return;
    if (pct == null) {
      box.classList.add('hidden');
      $('tp-bar')?.classList.remove('indeterminate');
      asrNote = '';
      return;
    }
    box.classList.remove('hidden');
    $('tp-bar').classList.toggle('indeterminate', !!indeterminate);
    if (!indeterminate) $('tp-fill').style.width = `${clamp(pct, 0, 100)}%`;
    asrNote = text || '';
    $('tp-text').textContent = asrNote;
  }

  function paintCues() {
    const card = document.querySelector('.cue-card');
    if (card) card.innerHTML = cueCardInner();
  }

  function persistNotes(now = false) {
    if (S.notesTimer) { clearTimeout(S.notesTimer); S.notesTimer = null; }
    const write = () => {
      if (!S.unitId) return;
      const u = updateUnit(S.unitId, { notes: S.notes });
      if (u) S.unit = u;
    };
    if (now) write();
    else S.notesTimer = setTimeout(() => { S.notesTimer = null; write(); }, 400);
  }

  // ---------- 讲解 PPT（绑定的 OpenMAIC 课堂） ----------
  const pptCard = $('ppt-card');
  function pptUnit() { return S.unit || (S.unitId ? getUnit(S.unitId) : null) || currentUnit(); }

  function paintPpt() {
    if (!pptCard) return;
    const bound = boundClass(pptUnit());
    const st = S.ppt;
    if (!bound) {
      pptCard.innerHTML = `
        <div class="ppt-head">
          <span class="ppt-kicker">${icon('chalkboard')} 讲解 PPT</span>
          <span class="ppt-title muted">还没选课堂</span>
          <span class="ppt-acts"><button class="btn ghost sm" type="button" data-ppt="pick">${icon('plus')} 选择课堂</button></span>
        </div>
        <div class="ppt-empty">选一节 OpenMAIC 课堂当这份讲解的 PPT：讲的时候它在旁边陪你看；讲完 AI 学生会照这份 PPT 看你讲了什么、漏了什么，追问也从 PPT 的要点里出。</div>`;
      return;
    }
    const klass = st.klass && st.classId === bound.classId ? st.klass : null;
    const head = `
      <div class="ppt-head">
        <span class="ppt-kicker">${icon('chalkboard')} 讲解 PPT</span>
        <span class="ppt-title" title="${esc(bound.title)}">${esc((klass && klass.title) || bound.title)}</span>
        <span class="ppt-acts"><button class="btn ghost sm" type="button" data-ppt="pick" title="换一节课堂">${icon('rotate')} 换一个</button></span>
      </div>`;
    const minFoot = `
      <div class="ppt-foot ppt-foot-min">
        <button class="link-btn" type="button" data-ppt="toggle">${st.collapsed ? '展开 PPT' : '收起 PPT'}</button>
        <span class="grow"></span>
        <a class="link-btn" href="${esc((klass && klass.sourceUrl) || '#')}" target="_blank" rel="noopener">${icon('external')} 在 OpenMAIC 打开</a>
      </div>`;
    if (st.loading) {
      pptCard.innerHTML = `${head}<div class="ppt-empty"><span class="mini-spin"></span> 正在读取这节课堂的 PPT…</div>`;
      return;
    }
    if (st.error) {
      pptCard.innerHTML = `${head}<div class="ppt-empty err">${esc(st.error)}<br><button class="btn sm ghost" type="button" data-ppt="retry">${icon('refresh')} 再试一次</button></div>${minFoot}`;
      return;
    }
    if (!klass) { pptCard.innerHTML = `${head}<div class="ppt-empty">正在准备 PPT…</div>${minFoot}`; return; }
    const slides = klass.slides || [];
    if (!slides.length) {
      pptCard.innerHTML = `${head}<div class="ppt-empty">这节课堂还没有分页内容。<button class="btn sm ghost" type="button" data-ppt="pick">换一个</button></div>`;
      return;
    }
    const idx = clamp(st.idx, 0, slides.length - 1);
    st.idx = idx;
    const s = slides[idx];
    pptCard.innerHTML = `
      ${head}
      ${st.collapsed ? '' : `
        <div class="ppt-stage" data-ppt-stage>${slideHTML(s, idx, slides.length)}</div>
        <div class="ppt-foot">
          <button class="btn sm ghost" type="button" data-ppt="prev" ${idx <= 0 ? 'disabled' : ''} title="上一页（←）">${icon('arrowLeft')} 上一页</button>
          <span class="ppt-count">${idx + 1} / ${slides.length}</span>
          <button class="btn sm ghost" type="button" data-ppt="next" ${idx >= slides.length - 1 ? 'disabled' : ''} title="下一页（→）">下一页 ${icon('arrowRight')}</button>
          <span class="grow"></span>
          <button class="btn sm" type="button" data-ppt="big" title="放大看 PPT（← → 翻页，录制不会停）">${icon('eye')} 放大看</button>
          <button class="btn sm ghost" type="button" data-ppt="take" title="把这些要点收进这节课的知识清单">${icon('inbox')} 收要点</button>
        </div>
        ${st.stale ? '<div class="ppt-stale">学习中枢暂时连不上，先显示上次读到的 PPT；整理完会自动刷新。</div>' : ''}`}
      ${minFoot}`;
  }

  function pptAct(name) {
    const u = pptUnit();
    return pptCard ? pptCard.querySelector(`[data-ppt="${name}"]`) : null;
  }

  async function loadPpt(force = false) {
    const st = S.ppt;
    const bound = boundClass(pptUnit());
    if (!bound) { st.classId = ''; st.klass = null; st.error = ''; st.loading = false; paintPpt(); return; }
    if (!force && st.klass && st.classId === bound.classId) { paintPpt(); return; }
    st.classId = bound.classId; st.klass = null; st.idx = 0; st.error = ''; st.loading = true; st.stale = false;
    paintPpt();
    const res = await getClass(bound.classId, { force, allowStale: false });
    if (unmounted || S.ppt !== st) return;
    if (!res.ok) {
      st.loading = false; st.error = res.message || '读取不到这节课堂的 PPT';
      paintPpt();
      return;
    }
    if ((boundClass(pptUnit()) || {}).classId !== bound.classId) return; // 期间又换绑了
    st.loading = false; st.klass = res.klass; st.stale = !!res.stale;
    st.idx = clamp(st.idx, 0, Math.max(0, (res.klass.slides || []).length - 1));
    paintPpt();
  }

  function pptGo(delta) {
    const st = S.ppt;
    const slides = (st.klass && st.klass.slides) || [];
    if (!slides.length) return;
    const next = clamp(st.idx + delta, 0, slides.length - 1);
    if (next === st.idx) return;
    st.idx = next;
    if (st.collapsed) st.collapsed = false;
    paintPpt();
  }

  function openBigPpt() {
    const st = S.ppt;
    if (!st.klass) return;
    openSlideViewer(st.klass, st.idx, {
      onIndex: (i) => { if (S.ppt === st) { st.idx = i; paintPpt(); } },
    });
  }

  function takePpt() {
    const st = S.ppt;
    const unit = pptUnit();
    if (!st.klass || !unit) { toast('先开一个专题，再收要点', 'err'); return; }
    const added = takeClassPoints(unit.id, st.klass);
    if (!added) { toast('这份 PPT 的要点都已经在知识清单里了'); return; }
    S.unit = getUnit(unit.id) || S.unit;
    paintCues();
    toast(`已收进 ${added} 条要点，写题和讲评都会用到`);
  }

  function pickPpt() {
    let unit = pptUnit();
    if (!unit) {
      const t = (S.topic || '').trim();
      if (!t) { toast('先在「今天」开一个专题（或先填一个讲解主题），再选 PPT 课堂', 'err', 4200); return; }
      try {
        const u = createUnit({ subject: S.subject || '其他', title: t });
        S.unit = u; S.unitId = u.id; S.topic = u.title; S.subject = u.subject;
      } catch (e) { toast(e.message || '建专题失败', 'err'); return; }
      unit = S.unit;
    }
    openClassPicker({
      unitId: unit.id,
      onPick: () => {
        S.unit = getUnit(unit.id) || S.unit;
        loadPpt(true);
      },
    });
  }

  if (pptCard) {
    pptCard.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ppt]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.ppt;
      if (act === 'pick') pickPpt();
      else if (act === 'prev') pptGo(-1);
      else if (act === 'next') pptGo(1);
      else if (act === 'big') openBigPpt();
      else if (act === 'take') takePpt();
      else if (act === 'toggle') { S.ppt.collapsed = !S.ppt.collapsed; paintPpt(); }
      else if (act === 'retry') loadPpt(true);
    });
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
    $('ctl').classList.toggle('hidden', p === 'review' || p === 'setup');

    $('badge-text').textContent = p === 'paused' ? '已暂停' : 'REC · 录制中';
    $('timer').textContent = fmtClock(p === 'review' ? S.durationSec : S.elapsed);

    // 讲稿区域
    const editMode = p === 'review';
    live.classList.toggle('hidden', editMode);
    trEdit.classList.toggle('hidden', !editMode);
    $('tr-mode').textContent = editMode ? '可编辑校对' : '实时转写';
    $('go-card').classList.toggle('hidden', !editMode);
    $('free-card').classList.toggle('hidden', !!S.unit && editMode);

    // 语音转写工具条（模型选择 / 重新转写）
    const showTools = p === 'setup' || p === 'ready' || p === 'review';
    $('tr-tools')?.classList.toggle('hidden', !showTools);
    const rt = $('btn-retranscribe');
    if (rt) {
      const showRt = editMode && !!S.blob && !S.typedMode && !S.transcribing;
      rt.classList.toggle('hidden', !showRt);
      rt.disabled = !!S.transcribing;
    }
    $('asr-model').disabled = p === 'recording' || p === 'paused' || !!S.transcribing;

    if (editMode) {
      if (trEdit.value !== S.transcript) trEdit.value = S.transcript;
      updateGoMeta();
    }

    // 学生人设只能在开录前改
    const locked = p === 'recording' || p === 'paused' || p === 'analyzing';
    document.querySelectorAll('#seg-persona button, #seg-intensity button').forEach((b) => { b.disabled = locked; b.style.opacity = locked ? '.55' : ''; });
    $('side-note').textContent = `${PERSONAS[S.persona].desc}；${INTENSITIES[S.intensity].desc}。`;

    // 摄像头 video 与回放（视频）
    cam.classList.toggle('hidden', p === 'review' || S.audioOnly);
    let take = $('take-video');
    const showVideoTake = p === 'review' && !!S.blob && !!S.previewUrl && !S.audioOnly;
    if (showVideoTake) {
      if (!take) {
        take = document.createElement('video');
        take.id = 'take-video'; take.className = 'take'; take.controls = true; take.playsInline = true;
        stage.insertBefore(take, place);
        take.addEventListener('loadedmetadata', () => {
          const d = take.duration;
          if (Number.isFinite(d) && d > 0.5 && !S.transcribing && Math.abs(d - S.durationSec) > 1.2) {
            S.durationSec = Math.round(d);
            if (S.phase === 'review') { $('timer').textContent = fmtClock(S.durationSec); updateGoMeta(); updateCounters(); }
          }
        });
      }
      if (take.src !== S.previewUrl) {
        take.src = S.previewUrl;
        fixVideoDuration(take);
      }
      take.classList.remove('hidden');
    } else if (take) {
      take.classList.add('hidden');
    }

    // 回放（纯录音）
    let awrap = $('take-audio');
    const showAudioTake = p === 'review' && !!S.blob && !!S.previewUrl && S.audioOnly;
    if (showAudioTake) {
      if (!awrap) {
        awrap = document.createElement('div');
        awrap.id = 'take-audio'; awrap.className = 'take-audio';
        awrap.innerHTML = `<div class="ta-ico">${icon('mic')}</div><div class="ta-name" id="ta-name"></div><div class="ta-sub">纯录音 · 只有声音，转写后一样可以交给 AI 学生</div><audio id="take-audio-el" controls playsinline></audio>`;
        stage.insertBefore(awrap, place);
        const ael = $('take-audio-el');
        ael.addEventListener('loadedmetadata', () => {
          const d = ael.duration;
          if (Number.isFinite(d) && d > 0.5 && !S.transcribing && Math.abs(d - S.durationSec) > 1.2) {
            S.durationSec = Math.round(d);
            if (S.phase === 'review') { $('timer').textContent = fmtClock(S.durationSec); updateGoMeta(); updateCounters(); }
          }
        });
      }
      if (awrap.dataset.src !== S.previewUrl) {
        awrap.dataset.src = S.previewUrl;
        $('take-audio-el').src = S.previewUrl;
      }
      $('ta-name').textContent = S.importName || '我的录音讲解';
      awrap.classList.remove('hidden');
    } else if (awrap) {
      awrap.classList.add('hidden');
    }

    updateCounters();
  }

  // ---------- 录制器 ----------
  function releaseCamera() {
    if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } S.rec = null; }
    try { cam.srcObject = null; } catch { /* ignore */ }
  }

  function bindRecorder() {
    if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } }
    S.rec = new StudioRecorder(cam, {
      onTick(sec) {
        S.elapsed = sec;
        const t = $('timer');
        if (t) t.textContent = fmtClock(sec);
        if (S.phase === 'recording') updateCounters();
        // 录制中每秒把新分片写进草稿，防止崩溃 / 刷新把整段录制吞掉
        if (S.phase === 'recording' || S.phase === 'paused') queueRecordingCheckpoint();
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
    const rec = S.rec;
    try {
      const { audioOnly } = await rec.init();
      if (unmounted || rec.destroyed || S.rec !== rec) return;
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
      if (unmounted || S.rec !== rec) return;
      showCamError(e.message || String(e));
      setSpeechStatus('warn', '摄像头未打开，可改用文字讲稿或导入视频');
    }
  }

  async function startRecording() {
    if (!S.rec || !S.rec.stream) { await initCamera(); if (S.phase !== 'ready') return; }
    try {
      S.speechFinal = ''; S.interim = ''; S.transcript = ''; S.elapsed = 0; S.checked.clear();
      S.importName = '';
      stopAsrClock();
      setAsrProgress(null);
      paintLive();
      await clearDraft();
      S.draftKind = 'record';
      S.draftName = `录制于 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
      S.draftParts = 0;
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
    S.importName = '';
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
    // 录制一结束就先落盘成草稿：接着转写 / 让 AI 听的过程中刷新或崩溃，也不会把视频弄丢
    S.draftKind = 'record';
    syncUI();
    if (S.blob) {
      try {
        const saved = await saveRecordingDraft(S.blob);
        if (!saved && !unmounted) toast('这段录制没能存到本地草稿：先别刷新页面，点「让 AI 听」后才会长期保存', 'err', 4600);
      } catch (e) {
        console.warn('[draft] 保存录制草稿失败', e);
      }
    } else {
      await clearDraft();
    }
    if (unmounted) return;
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
      asrSeq++; S.transcribing = false; setAsrProgress(null); stopAsrClock();
      $('btn-analyze').disabled = false;
      if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); S.previewUrl = ''; }
      S.blob = null; S.transcript = ''; S.durationSec = 0; S.speechFinal = ''; S.interim = ''; S.importName = '';
      S.draftKind = 'import'; S.draftName = ''; S.draftParts = 0;
      trEdit.value = ''; live.innerHTML = '';
      await clearDraft();
      hidePlace();
      await initCamera();
      return;
    }
    if (S.rec) {
      await S.rec.restart();
      S.speechFinal = ''; S.interim = ''; S.elapsed = 0; S.checked.clear();
      S.transcript = '';
      S.draftKind = 'record'; S.draftName = ''; S.draftParts = 0;
      await clearDraft();
      paintLive();
      S.phase = 'ready';
      setSpeechStatus('idle', '已重置，点红色按钮重新开始');
      syncUI();
    }
  }

  function enterTypedMode() {
    asrSeq++; S.transcribing = false; setAsrProgress(null); stopAsrClock();
    $('btn-analyze').disabled = false;
    S.typedMode = true;
    S.blob = null;
    S.importName = '';
    S.draftKind = 'import'; S.draftName = ''; S.draftParts = 0;
    clearDraft().catch(() => {});
    releaseCamera();
    S.phase = 'review';
    S.durationSec = 0;
    setSpeechStatus('idle', '文字讲稿模式：写完 / 粘贴后让 AI 听');
    syncUI();
    showReviewPlace();
    setTimeout(() => trEdit.focus(), 60);
  }

  // ---------- 导入视频 / 录音 ----------
  function pickMedia() {
    const inp = $('file-media');
    if (!inp) return;
    inp.value = '';
    inp.click();
  }

  async function importMediaFile(file) {
    if (!file) return;
    if (S.phase === 'recording' || S.phase === 'paused') { toast('先结束当前录制，再导入视频', 'err'); return; }
    const type = file.type || '';
    let isVideo = type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i.test(file.name);
    if (type.startsWith('audio/')) isVideo = false;
    if (file.size > 600 * 1024 * 1024) { toast('文件太大了（超过 600 MB），可以剪成一小段再导入', 'err', 5200); return; }

    asrSeq++;
    releaseCamera();
    S.typedMode = false;
    S.blob = file;
    S.importName = file.name || '导入的讲解';
    S.audioOnly = !isVideo;
    S.transcript = ''; S.interim = ''; S.speechFinal = ''; S.elapsed = 0; S.durationSec = 0;
    if (S.previewUrl) URL.revokeObjectURL(S.previewUrl);
    S.previewUrl = URL.createObjectURL(file);
    S.checked.clear();
    S.phase = 'review';
    paintLive();
    trEdit.value = '';
    fitImportedStage();
    syncUI();
    hidePlace();
    updateGoMeta();
    // 先把视频落盘（IndexedDB）+ 记下草稿元信息，再开始转写：
    // 转写再久、页面被刷新或崩掉，回来都能自动找回这段视频和已转写的讲稿
    await clearDraft();
    S.draftKind = 'import'; S.draftName = ''; S.draftParts = 0;
    let persisted = true;
    try { await putVideo(DRAFT_VIDEO_KEY, file); }
    catch (e) { persisted = false; console.warn('[draft] 视频落盘失败', e); }
    writeDraftMeta(draftMetaFromState());
    if (!persisted) toast('视频没能存到浏览器本地：转写期间尽量别关页面，让 AI 听完存成报告才稳妥', 'err', 5200);
    await runTranscription(`已导入「${file.name}」，正在自动转写…`);
  }

  /** 导入的视频尺寸/时长各不相同，给播放器一个合适的外框 */
  function fitImportedStage() {
    stage.classList.add('take-mode');
    place.classList.add('hidden');
  }

  // ---------- 本地语音转写（Whisper） ----------
  /** 每听完一段，就把「到目前为止的文字」实时填进讲稿并写进草稿 */
  function applyAsrPartial(text) {
    if (typeof text !== 'string' || S.transcript === text) return;
    S.transcript = text;
    if (trEdit.value !== text) trEdit.value = text;
    updateCounters();
    updateGoMeta();
    syncDraftMeta();
  }

  async function runTranscription(statusNote) {
    if (!S.blob || S.transcribing) return;
    const seq = ++asrSeq;
    S.transcribing = true;
    $('btn-analyze').disabled = true;
    setSpeechStatus('on', statusNote || '正在转写…');
    setAsrProgress(6, statusNote || '正在准备转写…', false);
    startAsrClock();
    syncUI();
    try {
      const modelKey = $('asr-model')?.value || DEFAULT_ASR_MODEL;
      if (ASR_MODELS[modelKey]) setSetting('asrModel', modelKey);
      const res = await transcribeBlob(S.blob, {
        model: modelKey,
        onProgress: (p) => {
          if (seq !== asrSeq || unmounted) return;
          if (p.phase === 'decode') {
            setAsrProgress(8, p.text || '正在读取音轨…', false);
            setSpeechStatus('on', '正在读取音轨…');
          } else if (p.phase === 'model') {
            setAsrProgress(10 + (p.percent || 0) * 0.28, p.text || '正在准备语音模型…', false);
            setSpeechStatus('on', '正在准备本地语音模型…');
          } else if (p.phase === 'asr') {
            // 边听边出字：已经听完的段落先填进来（同时落进草稿），不用干等全部结束
            if (p.partial) applyAsrPartial(p.partial);
            else if (p.percent === 0 && typeof p.partial === 'string' && S.transcript) applyAsrPartial('');
            const known = typeof p.percent === 'number';
            setAsrProgress(known ? 42 + p.percent * 0.53 : 42, p.text || '正在听写…', !known);
            setSpeechStatus('on', p.text || '正在听写…');
          }
        },
      });
      if (seq !== asrSeq || unmounted) return;
      if (res.duration && res.duration > 0.5) S.durationSec = Math.round(res.duration);
      S.transcript = res.text || '';
      trEdit.value = S.transcript;
      setAsrProgress(null);
      stopAsrClock();
      syncDraftMeta(true); // 讲稿落进草稿：刷新/崩溃后找回视频时，讲稿也一起回来
      if (S.transcript) {
        const c = counters(S.transcript, S.durationSec);
        setSpeechStatus('idle', `转写完成：${c.chars} 字，建议对照音视频快速校对一遍`);
        toast(`转写完成，识别出 ${c.chars} 个字`);
      } else {
        setSpeechStatus('warn', '没有识别到清晰的语音，请检查音轨或手动补充讲稿');
        toast('没有识别到语音内容——检查视频里有没有声音，或直接手打讲稿', 'err', 5200);
      }
    } catch (e) {
      if (seq !== asrSeq || unmounted) return;
      setAsrProgress(null);
      stopAsrClock();
      syncDraftMeta(true);
      const msg = e?.message || String(e);
      setSpeechStatus('warn', `自动转写失败：${msg}`);
      toast(`自动转写失败：${msg}。视频还在草稿里，可以再点「重新转写」重试`, 'err', 6500);
    } finally {
      if (seq === asrSeq && !unmounted) {
        S.transcribing = false;
        $('btn-analyze').disabled = false;
        syncUI();
      }
    }
  }

  async function retranscribeAsk() {
    if (!S.blob || S.transcribing) return;
    const hasText = !!S.transcript.trim();
    if (hasText) {
      const ok = await confirmDialog({
        title: '重新转写？',
        message: '会用语音模型重新听一遍这段讲解，并<b>覆盖当前讲稿</b>。你已经手动改过的内容会丢失。',
        okText: '重新转写',
      });
      if (!ok) return;
    }
    runTranscription('正在用语音模型重新转写…');
  }

  // ---------- 手写笔记识别（多模态模型） ----------
  let ocrBusy = false;
  async function runOcrFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length || ocrBusy) return;
    if (!aiReady()) {
      toast('手写笔记识别和 AI 学生共用模型通道，请先配置 API Key', 'err', 5200);
      return;
    }
    ocrBusy = true;
    const status = $('ocr-status'), txt = $('ocr-text');
    status?.classList.remove('hidden');
    let ok = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        if (txt) txt.textContent = files.length > 1 ? `正在识别手写笔记：第 ${i + 1}/${files.length} 张…` : '正在识别手写笔记…';
        try {
          const dataUrl = await imageToDataUrl(files[i], 1600);
          const hint = S.topic ? `主题：${S.topic}${S.subject ? `，学科：${S.subject}` : ''}。` : '';
          const text = (await ocrHandwriting(dataUrl, { hint })).trim();
          if (text) {
            ok++;
            const cur = S.notes.trim();
            S.notes = cur ? `${cur}\n${text}` : text;
            if (notesEdit) notesEdit.value = S.notes;
            persistNotes(true);
            paintCues();
          }
        } catch (e) {
          toast(`第 ${i + 1} 张识别失败：${e.message || e}`, 'err', 4800);
        }
      }
    } finally {
      ocrBusy = false;
      status?.classList.add('hidden');
    }
    if (ok) toast(`识别完成：${ok} 张图片已追加到上课笔记，可以对照图片改一改错字`);
  }

  // ---------- 交给 AI ----------
  function ensureUnit() {
    if (S.unitId) return S.unitId;
    const topic = (S.topic || '').trim() || '自由讲解';
    try {
      const u = createUnit({ subject: S.subject || '其他', title: topic, goal: S.goal || '' });
      if (S.notes.trim()) updateUnit(u.id, { notes: S.notes });
      S.unit = getUnit(u.id) || u; S.unitId = u.id; S.topic = u.title; S.subject = u.subject;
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
    if (S.transcribing) { toast('还在转写中，等转写完成再让 AI 学生听', 'err', 3600); return; }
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
      const studyNotes = [...(S.unit?.keypoints || []), S.notes].filter((x) => String(x || '').trim()).join('\n');
      const uidNow = S.unitId || S.unit?.id || null;
      const recallQuery = [S.topic, S.goal, ...(S.unit?.keypoints || [])].join(' ');
      // 本地资料 + DeepTutor 学习中枢上下文合并后交给 AI 学生讲评
      const ctxData = await mergedContext(S.unit, recallQuery, {
        localKb: S.unit ? kbSearch(S.unit, recallQuery, 3).map((h) => h.chunk) : [],
        localMemory: memoryPrompt(uidNow, recallQuery),
        localProfile: profilePrompt(uidNow),
        k: 3,
      });
      // 绑定了 OpenMAIC 课堂：把 PPT 一起交给 AI 学生对照（没载入就现取一次）
      let ppt = S.ppt.klass;
      if (!ppt) {
        const bound = boundClass(pptUnit());
        if (bound) {
          const pres = await getClass(bound.classId, { allowStale: false });
          if (pres.ok) { ppt = pres.klass; S.ppt.classId = bound.classId; S.ppt.klass = ppt; paintPpt(); }
          else toast(`PPT 没读到（${pres.message}），这次先只按讲稿评`, 'err', 4200);
        }
      }
      const fb = await askFeedback({
        topic: S.topic || '自由讲解', subject: S.subject, goal: S.goal, notes: studyNotes,
        slides: ppt ? slidesForPrompt(ppt) : [], pptTitle: ppt ? ppt.title : '',
        memory: ctxData.memory,
        profile: ctxData.profile,
        kb: ctxData.kb,
        persona: S.persona, intensity: S.intensity, durationSec: S.durationSec, transcript: text,
      });
      const unitId = ensureUnit();
      if (unitId && S.notes.trim()) updateUnit(unitId, { notes: S.notes });
      const id = uid('r');
      let videoKey = null;
      if (S.blob) {
        videoKey = `vid_${id}`;
        try { await putVideo(videoKey, S.blob); } catch (e) { console.warn('[video] 保存失败', e); videoKey = null; }
      }
      const c = counters(text, S.durationSec);
      const pptBound = boundClass(pptUnit());
      const openmaic = ppt
        ? {
          classId: ppt.id, title: ppt.title, slideCount: (ppt.slides || []).length,
          slideTitles: (ppt.slides || []).map((s) => s.title || ''), sourceUrl: ppt.sourceUrl || '',
        }
        : (pptBound ? { classId: pptBound.classId, title: pptBound.title, slideCount: 0, slideTitles: [], sourceUrl: '' } : null);
      const report = {
        id, unitId, title: S.topic || '自由讲解', subject: S.subject, goal: S.goal, notes: S.notes,
        createdAt: Date.now(), durationSec: S.durationSec, chars: c.chars, transcript: text,
        persona: S.persona, intensity: S.intensity, videoKey, audioOnly: S.audioOnly,
        imported: !!S.importName, feedback: fb, score: fb.overall, answers: {}, openmaic,
      };
      saveReport(report);
      clearDraft().catch(() => {}); // 已存成报告（视频另存在 vid_<id> 下），导入草稿可以清掉了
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
    updateGoMeta();
    syncDraftMeta();
  });

  notesEdit.addEventListener('input', () => {
    S.notes = notesEdit.value;
    persistNotes();
    if (S.cueTimer) clearTimeout(S.cueTimer);
    S.cueTimer = setTimeout(() => { S.cueTimer = null; paintCues(); }, 260);
  });
  notesEdit.addEventListener('blur', () => persistNotes(true));

  // 提示要点勾选（事件委托，笔记变化重绘提示卡后依然有效）
  document.querySelector('.cue-card')?.addEventListener('change', (e) => {
    const cb = e.target.closest('input[type="checkbox"]');
    if (!cb) return;
    const i = Number(cb.closest('[data-cue]').dataset.cue);
    if (cb.checked) S.checked.add(i); else S.checked.delete(i);
    cb.closest('.cue').classList.toggle('checked', cb.checked);
  });

  // 导入视频 / 录音
  $('file-media').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) importMediaFile(f);
  });
  $('btn-import-link')?.addEventListener('click', pickMedia);
  $('btn-retranscribe')?.addEventListener('click', retranscribeAsk);
  $('asr-model').addEventListener('change', (e) => {
    if (ASR_MODELS[e.target.value]) setSetting('asrModel', e.target.value);
    toast(`转写模型已切换为「${ASR_MODELS[e.target.value].label}」`);
  });

  // 手写笔记识别
  $('btn-ocr')?.addEventListener('click', () => {
    const inp = $('file-note');
    if (inp) { inp.value = ''; inp.click(); }
  });
  $('file-note')?.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length) runOcrFiles(files);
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

  // 快捷键：← → 翻 PPT（正在输入或弹层打开时不抢键）
  keyHandler = (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (document.querySelector('.modal-mask')) return;
    if (!S.ppt.klass) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); pptGo(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pptGo(1); }
  };
  document.addEventListener('keydown', keyHandler);

  /** 上次的录制 / 导入还在草稿里就自动接回来：回到回放 + 讲稿（含已转写的文字），不用重新录 / 导入 */
  async function restoreDraft() {
    const m = readDraftMeta();
    if (!m || S.blob) return false;
    let blob = null;
    let fromParts = false;
    try { blob = await getVideo(DRAFT_VIDEO_KEY); } catch { blob = null; }
    if (blob && !blob.size) blob = null;
    // 整段草稿不存在（比如录制中途崩溃、还没走到停止）：用边录边存的分片拼回来
    if (!blob && Number(m.parts) > 0) {
      const list = [];
      for (let i = 0; i < Number(m.parts); i++) {
        let c = null;
        try { c = await getVideo(draftPartKey(i)); } catch { c = null; }
        if (c && c.size) list.push(c);
      }
      if (list.length) {
        blob = new Blob(list, { type: m.mime || (m.audioOnly ? 'audio/webm' : 'video/webm') });
        fromParts = true;
      }
    }
    if (unmounted) return false;
    if (!blob || !blob.size) {
      writeDraftMeta(null);
      await delVideoByPrefix(DRAFT_PART_PREFIX);
      toast('上次的录制 / 视频没能找回来（本地缓存可能被清了），重新录一次或导入一次就行', 'err', 4600);
      return false;
    }
    asrSeq++;
    releaseCamera();
    S.typedMode = false;
    S.blob = blob;
    S.draftKind = m.kind === 'record' ? 'record' : 'import';
    S.draftName = m.name || '';
    S.draftParts = fromParts ? (Number(m.parts) || 0) : 0;
    S.importName = S.draftKind === 'import' ? (m.name || '导入的讲解') : '';
    S.audioOnly = !!m.audioOnly || /^audio\//.test(blob.type || '');
    S.transcript = m.transcript || '';
    S.speechFinal = S.transcript; S.interim = '';
    S.durationSec = Number(m.durationSec) || 0;
    S.elapsed = 0;
    S.transcribing = false;
    S.checked.clear();
    if (!S.topic && m.topic && !S.unitId) {
      S.topic = m.topic;
      const ti = $('in-topic'); if (ti) ti.value = m.topic;
    }
    if (S.previewUrl) URL.revokeObjectURL(S.previewUrl);
    S.previewUrl = URL.createObjectURL(blob);
    S.phase = 'review';
    paintLive();
    trEdit.value = S.transcript;
    fitImportedStage();
    syncUI();
    hidePlace();
    updateGoMeta();
    const isRec = S.draftKind === 'record';
    const mediaWord = S.audioOnly ? '录音' : '视频';
    if (fromParts) {
      // 把拼好的分片合并存回整段，下次恢复更快；同时保持草稿元信息里讲稿 / 时长是最新的
      draftChain = draftChain.catch(() => {}).then(async () => {
        try { await putVideo(DRAFT_VIDEO_KEY, blob); S.draftParts = 0; writeDraftMeta(draftMetaFromState({ parts: 0 })); await delVideoByPrefix(DRAFT_PART_PREFIX); } catch { /* ignore */ }
      });
      setSpeechStatus('warn', `上次${isRec ? '录制' : '导入'}中途断了，已恢复已存下的部分（约 ${Math.max(1, Math.round(S.durationSec))} 秒）；可以接着校对、重新转写或让 AI 听`);
      toast(`已恢复上次中断的${isRec ? '录制' : '文件'}（约 ${Math.max(1, Math.round(S.durationSec))} 秒），内容没有丢`);
      return true;
    }
    setSpeechStatus('idle', S.transcript
      ? `已找回上次${isRec ? '录制' : '导入'}的${mediaWord}和讲稿，接着校对或让 AI 听`
      : `已找回上次${isRec ? '录制' : '导入'}的${mediaWord}；讲稿还没转写，点「重新转写」听写一遍`);
    toast(S.transcript ? `上次的${isRec ? '录制' : '文件'}和讲稿都还在，接着来` : `上次的${mediaWord}还在，讲稿还没转写`);
    return true;
  }

  syncUI();
  paintPpt();
  loadPpt();
  (async () => {
    const restored = await restoreDraft();
    if (unmounted || restored) return;
    if (!S.unit) {
      S.phase = 'setup';
      setPlace(`
        <div class="ph-ico">${icon('camera')}</div>
        <b>准备好了吗？</b>
        <span>点红色按钮开始讲，也可以导入已经录好的讲解视频。</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <button class="btn sm" id="btn-start-cam" type="button">${icon('camera')} 打开摄像头</button>
          <button class="btn sm ghost" id="btn-import-place0" type="button">${icon('upload')} 导入视频 / 录音</button>
          <button class="btn sm ghost" id="btn-typed3" type="button">${icon('fileText')} 用文字讲稿</button>
        </div>`);
      $('btn-start-cam')?.addEventListener('click', initCamera);
      $('btn-import-place0')?.addEventListener('click', pickMedia);
      $('btn-typed3')?.addEventListener('click', () => {
        const t = $('in-topic').value.trim();
        if (t) { S.topic = t; try { const u = createUnit({ subject: '其他', title: t }); S.unit = u; S.unitId = u.id; S.subject = u.subject; $('free-sub').textContent = u.subject; } catch { /* ignore */ } }
        enterTypedMode();
      });
      // 无专题时：若已经填了主题，点录制按钮时自动建专题
    } else {
      initCamera();
    }
  })();
}

export function unmount() {
  unmounted = true;
  asrSeq++;
  stopAsrClock();
  if (S.analyzeTimer) { clearInterval(S.analyzeTimer); S.analyzeTimer = null; }
  if (S.analyzeMask) { S.analyzeMask.remove(); S.analyzeMask = null; }
  if (S.notesTimer) { clearTimeout(S.notesTimer); S.notesTimer = null; }
  if (S.cueTimer) { clearTimeout(S.cueTimer); S.cueTimer = null; }
  if (S.rec) { try { S.rec.destroy(); } catch { /* ignore */ } S.rec = null; }
  if (S.previewUrl) { URL.revokeObjectURL(S.previewUrl); S.previewUrl = ''; }
  if (keyHandler) { document.removeEventListener('keydown', keyHandler); keyHandler = null; }
}
