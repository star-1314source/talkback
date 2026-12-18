// DeepTutor 学习中枢桥接（v2.2）
// 讲回去把专题 / 资料 / 报告 / 错题 / 记忆推送到 DeepTutor 的原生存储（知识库、三层记忆、笔记本），
// 再从 DeepTutor 拉取上下文（知识库命中 + 记忆 + 画像）喂给出题与讲评——两边共用同一份学习数据。
import { state, saveNow, unitKeypoints, setPersistHook } from './store.js';

export const HUB_DEFAULT = 'http://127.0.0.1:8001';

export function hubUrl() {
  const raw = String(state.settings?.hubUrl || state.hub?.url || HUB_DEFAULT).trim();
  return raw.replace(/\/+$/, '');
}

function _timeout(ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return { signal: c.signal, done: () => clearTimeout(t) };
}

/** 构造推给 DeepTutor 的快照：每个专题带上它关联的错题、报告、测验、记忆与要点掌握分 */
export function buildSnapshot() {
  const units = (state.units || []).map((u) => {
    const uid = u.id;
    const wrongs = (state.wrongs || []).filter((w) => w.unitId === uid).map((w) => ({
      id: w.id, quizId: w.quizId, type: w.type, errorType: w.errorType, stem: w.stem,
      given: w.given, correct: w.correct, explanation: w.explanation,
      fixed: !!w.fixed, createdAt: w.createdAt,
    }));
    const reports = (state.reports || []).filter((r) => r.unitId === uid).map((r) => ({
      id: r.id, score: r.score, createdAt: r.createdAt, durationSec: r.durationSec || 0,
      transcript: r.transcript || '', notes: r.notes || '', feedback: r.feedback || {},
      title: r.title || u.title,
    }));
    const quizzes = (state.quizzes || []).filter((q) => q.unitId === uid).map((q) => ({
      id: q.id, mode: q.mode || 'quiz', score: q.score, createdAt: q.createdAt,
      items: (q.items || []).map((it) => ({
        id: it.id, type: it.type, stem: it.stem, difficulty: it.difficulty || '', kp: it.kp || '',
        explanation: it.explanation || '',
      })),
      results: (q.results || []).map((r) => ({ id: r.id, score: r.score, given: r.given, givenText: r.givenText })),
      corrections: q.corrections || {},
    }));
    const memory = (state.memory || []).filter((m) => m.unitId === uid).map((m) => ({
      id: m.id, kind: m.kind || 'gap', text: m.text || '', detail: m.detail || '',
      source: m.source || 'auto', refId: m.refId || '', quote: m.quote || '',
      evidence: m.evidence || 1, createdAt: m.createdAt || null,
    }));
    const kpStats = (state.kpStats && state.kpStats[uid]) || {};
    const lastReport = (state.reports || []).find((r) => r.unitId === uid);
    const lastQuiz = (state.quizzes || []).find((q) => q.unitId === uid);
    const updatedAt = Math.max(
      Number(u.createdAt || 0),
      lastReport ? Number(lastReport.createdAt || 0) : 0,
      lastQuiz ? Number(lastQuiz.createdAt || 0) : 0,
    ) || null;
    return {
      id: uid, subject: u.subject || '其他', title: u.title || u.topic || '未命名专题',
      goal: u.goal || '', notes: u.notes || '', keypoints: unitKeypoints(u),
      materials: (u.materials || []).map((m) => ({ id: m.id, title: m.title || '', text: m.text || '', createdAt: m.createdAt || null })),
      classDone: !!u.classDone, classAt: u.classAt || null, createdAt: u.createdAt || null, updatedAt,
      kpStats, wrongs, reports, quizzes, memory,
    };
  });
  return {
    source: 'talkback',
    appVersion: '2.2',
    exportedAt: Date.now(),
    units,
    profile: {
      note: state.profile?.note || '',
      bridges: state.profile?.bridges || [],
      subjects: state.profile?.subjects || {},
    },
  };
}

/** 检测 DeepTutor 学习中枢是否在线 */
export async function hubHealth(url = hubUrl(), timeoutMs = 2500) {
  const { signal, done } = _timeout(timeoutMs);
  try {
    const res = await fetch(`${url}/api/hub/health`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.hub = { ...(state.hub || {}), url, healthAt: Date.now(), health: data };
    return data;
  } finally {
    done();
  }
}

/** 把全部专题同步进 DeepTutor（在档案页点「立即同步」或自动调用） */
/** 去掉易变字段后的内容签名：用来判断「数据是否真的变了」，没变就不重复推送 */
function snapshotSig(snapshot) {
  const units = (snapshot.units || []).map((u) => ({ ...u }));
  return JSON.stringify({ source: snapshot.source, appVersion: snapshot.appVersion, units, profile: snapshot.profile || {} });
}

export async function pushToDeepTutor({ url = hubUrl(), timeoutMs = 120000, snapshot = null, silent = false } = {}) {
  const snap = snapshot || buildSnapshot();
  if (!snap.units.length) throw new Error('还没有专题可以同步');
  const { signal, done } = _timeout(timeoutMs);
  try {
    const res = await fetch(`${url}/api/hub/ingest/talkback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snap),
      signal,
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try { const j = await res.json(); detail = j.detail || detail; } catch { /* ignore */ }
      throw new Error(detail);
    }
    const data = await res.json();
    state.hub = {
      ...(state.hub || {}),
      url, lastSyncAt: Date.now(), lastResult: {
        ok: !!data.ok, units: snap.units.length, auto: !!silent,
        syncedAt: data.syncedAt || null,
        kb: (data.units || []).map((u) => ({ id: u.unitId, title: u.title, status: u.kb?.status, docs: u.kb?.totalDocs || 0, memory: u.memory?.total ?? 0, error: u.kb?.error || '' })),
      },
      lastSig: snapshotSig(snap), autoError: null,
    };
    saveNow();
    return data;
  } finally {
    done();
  }
}

const _baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '知识库';

/**
 * 从 DeepTutor 拉取某个专题的上下文（知识库命中 + 记忆 + 偏好）。
 * 返回结构与 ai.js 的 genQuiz / askFeedback 对齐：
 *   kb      = [{ id: 'H1', src, text }]
 *   memory  = ['[盲点] …', …]（字符串数组）
 *   profile = ['讲回去偏好：…', …]（字符串数组）
 * 网络不通或没有可用的中枢数据时静默返回 null。
 */
export async function pullHubContext(unitId, query = '', { k = 4, timeoutMs = 4000 } = {}) {
  if (!unitId && !query) return null;
  const url = hubUrl();
  const { signal, done } = _timeout(timeoutMs);
  try {
    const qs = new URLSearchParams({ k: String(k), q: query || '' });
    if (unitId) qs.set('unitId', unitId);
    const res = await fetch(`${url}/api/hub/context?${qs.toString()}`, { signal });
    if (!res.ok) return null;
    const data = await res.json();
    const kb = (data.kb || []).map((h, i) => ({
      id: `H${i + 1}`,
      src: `DeepTutor · ${_baseName(h.file || h.doc || h.source || h.kb)}（${h.engine === 'deep-tutor-rag' ? '向量检索' : '词法检索'}）`,
      text: String(h.text || '').trim(),
    })).filter((h) => h.text);
    const unitTitle = (state.units || []).find((u) => u.id === unitId)?.title || '';
    const entries = (data.memory?.entries || []).filter((e) => ['talkback', 'openmaic'].includes(e.surface));
    const mine = entries.filter((e) => !unitTitle || !e.section || e.section === unitTitle || unitTitle.includes(e.section));
    const memory = (mine.length ? mine : entries).slice(0, 8).map((e) => `${e.surface === 'openmaic' ? '〔课堂〕' : '〔讲回去〕'}${e.text}`);
    const l3 = String(data.memory?.L3 || '').trim();
    const profile = l3
      ? l3.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.replace(/^[-*]\s*/, '')).filter(Boolean).slice(0, 4)
      : [];
    if (!kb.length && !memory.length && !profile.length) return null;
    return { kb, memory, profile, mastery: data.mastery || null, raw: data };
  } catch {
    return null;
  } finally {
    done();
  }
}

/**
 * 出题 / 讲评时的上下文合并：本地上下文（知识库块 / 记忆 / 画像）+ DeepTutor 中枢上下文。
 * localKb 为 [{id, src, text}]，localMemory / localProfile 为字符串数组，返回值同构，可直接交给 genQuiz / askFeedback。
 */
export async function mergedContext(unit, query, { localKb = [], localMemory = [], localProfile = [], k = 4 } = {}) {
  const base = {
    kb: Array.isArray(localKb) ? [...localKb] : [],
    memory: Array.isArray(localMemory) ? [...localMemory] : [],
    profile: Array.isArray(localProfile) ? [...localProfile] : [],
    usedHub: false,
    hub: null,
  };
  if (!unit) return base;
  const ctx = await pullHubContext(unit.id, query, { k });
  if (!ctx) return base;
  if (ctx.kb.length) base.kb.push(...ctx.kb);
  if (ctx.memory.length) base.memory.push(...ctx.memory.map((m) => `【DeepTutor 学习中枢】${m}`));
  if (ctx.profile.length) base.profile.push(...ctx.profile.map((p) => `【DeepTutor 长期画像】${p}`));
  base.usedHub = true;
  base.hub = { kb: ctx.kb.length, memory: ctx.memory.length, profile: ctx.profile.length, mastery: ctx.mastery };
  return base;
}


// ------------------------------ 自动同步（v2.2） ------------------------------
// 每次学习数据保存后（新增报告 / 测验 / 错题 / 记忆 / 要点 / 资料 / 偏好），
// 等安静 2.5 秒自动把变化推给 DeepTutor；内容签名没变或中枢没开时什么都不做。
let _autoTimer = null;
let _autoRunning = false;
let _retryTimer = null;
let _retryDelay = 15000;

function _clearRetry() {
  if (_retryTimer) { clearTimeout(_retryTimer); _retryTimer = null; }
  _retryDelay = 15000;
}

function _scheduleRetry() {
  if (_retryTimer || typeof setTimeout !== 'function') return;
  const delay = _retryDelay;
  _retryDelay = Math.min(_retryDelay * 2, 60000);
  _retryTimer = setTimeout(() => {
    _retryTimer = null;
    void autoSyncNow();
  }, delay);
}

export async function autoSyncNow({ force = false, timeoutMs = 60000 } = {}) {
  if (!state.settings || state.settings.hubAuto === false) return null;
  if (!(state.units || []).length) return null;
  if (_autoRunning) return null;
  const snapshot = buildSnapshot();
  const sig = snapshotSig(snapshot);
  if (!force && state.hub && state.hub.lastSig === sig && state.hub.lastResult && state.hub.lastResult.ok) return null;
  _autoRunning = true;
  try {
    const url = hubUrl();
    const data = await pushToDeepTutor({ url, snapshot, timeoutMs, silent: true });
    state.hub.autoSyncedAt = Date.now();
    _clearRetry();
    saveNow();
    return data;
  } catch (e) {
    // 中枢没开、或临时出错：静默记下原因并清掉已同步签名（确保重试不会被“签名没变”跳过），
    // 稍后自动重试（15s → 30s → 60s 封顶）
    state.hub = { ...(state.hub || {}), lastSig: null, autoError: { at: Date.now(), message: String(e?.message || e).slice(0, 160) } };
    _scheduleRetry();
    return null;
  } finally {
    _autoRunning = false;
  }
}

export function scheduleAutoSync(delayMs = 2500) {
  if (!state.settings || state.settings.hubAuto === false) return;
  if (!(state.units || []).length) return;
  if (_autoTimer) clearTimeout(_autoTimer);
  _autoTimer = setTimeout(() => {
    _autoTimer = null;
    void autoSyncNow();
  }, delayMs);
}

/** 手动点「立即同步」前如果有排队的自动同步，先取消，避免两次并发 */
export function cancelAutoSync() {
  if (_autoTimer) { clearTimeout(_autoTimer); _autoTimer = null; }
}

setPersistHook(() => scheduleAutoSync());

/** 页面打开时自动补推：上次没推完 / 推送失败 / 在新浏览器打开，都会直接补上，不用点「立即同步」 */
export function startAutoSync() {
  void autoSyncNow();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => { void autoSyncNow(); });
    window.addEventListener('focus', () => { void autoSyncNow(); });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void autoSyncNow();
    });
  }
}
