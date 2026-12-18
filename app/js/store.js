// 讲回去 TalkBack · 数据层：localStorage 存结构化数据，IndexedDB 存视频 Blob
import { uid, dayKey, clamp, snip } from './util.js';

const KEY = 'talkback.v1';
const DB_NAME = 'talkback-media';
const STORE = 'videos';

function defaults() {
  return {
    version: 2,
    settings: {
      theme: 'light',
      apiKey: '',
      model: '',
      baseUrl: '',
      persona: 'peer',
      intensity: 'medium',
      openmaicUrl: 'http://localhost:3000',
      voiceOn: true,
    },
    units: [],
    reports: [],
    quizzes: [],
    wrongs: [],
    cards: [],
    memory: [],
    logs: [],
    seconds: {},
    currentUnitId: null,
    createdAt: Date.now(),
  };
}

export const state = defaults();

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw);
      Object.assign(state, defaults(), data);
      state.settings = Object.assign(defaults().settings, data.settings || {});
      for (const k of ['units', 'reports', 'quizzes', 'wrongs', 'cards', 'memory', 'logs']) {
        if (!Array.isArray(state[k])) state[k] = [];
      }
      for (const u of state.units) if (!Array.isArray(u.keypoints)) u.keypoints = [];
      if (!state.seconds || typeof state.seconds !== 'object') state.seconds = {};
    }
  } catch (e) {
    console.warn('[store] 读取本地数据失败，使用空白状态', e);
  }
  return state;
}

let saveTimer = null;
export function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('[store] 保存失败（可能是空间已满）', e);
    }
  }, 60);
}

export function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn(e); }
}

export function setSetting(k, v) {
  state.settings[k] = v;
  save();
}

// ------------------------------ 日志与活跃度 ------------------------------
export function log(type, unitId = null, meta = {}) {
  state.logs.unshift({ t: Date.now(), type, unitId, meta });
  if (state.logs.length > 800) state.logs.length = 800;
  save();
}

export function addSeconds(sec) {
  if (!sec || sec <= 0) return;
  const k = dayKey();
  state.seconds[k] = (state.seconds[k] || 0) + Math.round(sec);
  save();
}

export function activeDays() {
  const set = new Set();
  for (const [k, v] of Object.entries(state.seconds)) if (v > 0) set.add(k);
  for (const l of state.logs) set.add(dayKey(l.t));
  return set;
}

export function streak() {
  const days = activeDays();
  if (!days.size) return 0;
  const d = new Date();
  const key = (dt) => dayKey(dt.getTime());
  // 今天还没学：从昨天开始算
  if (!days.has(key(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(key(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export function todaySeconds() {
  return state.seconds[dayKey()] || 0;
}

// ------------------------------ 专题 ------------------------------
export function getUnit(id) {
  return state.units.find((u) => u.id === id) || null;
}

export function currentUnit() {
  return getUnit(state.currentUnitId) || state.units[0] || null;
}

export function setCurrentUnit(id) {
  state.currentUnitId = id;
  save();
}

export function createUnit({ subject = '其他', title, goal = '' }) {
  title = String(title || '').trim();
  if (!title) throw new Error('请先填写要学的主题');
  const unit = {
    id: uid('u'), subject, title, goal: String(goal || '').trim(),
    notes: '', keypoints: [], kpAt: null,
    classDone: false, classAt: null,
    quizIds: [], reportIds: [], createdAt: Date.now(),
  };
  state.units.unshift(unit);
  state.currentUnitId = unit.id;
  log('unit', unit.id);
  saveNow();
  return unit;
}

export function updateUnit(id, patch) {
  const u = getUnit(id);
  if (!u) return null;
  Object.assign(u, patch);
  save();
  return u;
}

export function toggleClassDone(id, done) {
  const u = getUnit(id);
  if (!u) return;
  u.classDone = done;
  u.classAt = done ? Date.now() : null;
  if (done) log('class', id);
  save();
}

export function deleteUnit(id) {
  const u = getUnit(id);
  if (!u) return;
  for (const rid of [...u.reportIds]) deleteReport(rid, { keepUnit: true });
  state.units = state.units.filter((x) => x.id !== id);
  state.quizzes = state.quizzes.filter((q) => q.unitId !== id);
  state.wrongs = state.wrongs.filter((w) => w.unitId !== id);
  state.cards = state.cards.filter((c) => c.unitId !== id);
  state.memory = state.memory.filter((m) => m.unitId !== id);
  if (state.currentUnitId === id) state.currentUnitId = state.units[0]?.id || null;
  saveNow();
}

// ------------------------------ 知识清单（上课收进来） ------------------------------
/** 把乱七八糟的粘贴文本整理成干净的知识点：去编号、去重、限长 */
export function normalizeKp(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : [String(list || '').split('\n')]) {
    const t = String(raw || '').replace(/^\s*(?:[-*•·]|\d+[.、)）]|[（(]\d+[)）])\s*/, '').trim();
    if (t.length < 2) continue;
    const cut = t.slice(0, 220);
    if (!out.includes(cut)) out.push(cut);
  }
  return out;
}

/** 把课堂整理出的知识清单收进专题；顺手把「已上完课」点亮 */
export function addKeypoints(unitId, list) {
  const u = getUnit(unitId);
  if (!u) return [];
  if (!Array.isArray(u.keypoints)) u.keypoints = [];
  const added = [];
  for (const t of normalizeKp(list)) {
    if (u.keypoints.includes(t)) continue;
    u.keypoints.push(t);
    added.push(t);
  }
  if (u.keypoints.length > 24) u.keypoints = u.keypoints.slice(-24);
  if (added.length) {
    u.kpAt = Date.now();
    u.classDone = true;
    u.classAt = u.classAt || Date.now();
    log('import-class', unitId, { n: added.length });
    saveNow();
  }
  return added;
}

export function removeKeypoint(unitId, idx) {
  const u = getUnit(unitId);
  if (!u || !Array.isArray(u.keypoints)) return;
  u.keypoints.splice(idx, 1);
  saveNow();
}

export function unitKeypoints(unit) {
  return unit && Array.isArray(unit.keypoints) ? unit.keypoints : [];
}

/** 这个专题的全部学习依据：知识清单 + 自由笔记，按行去重 */
export function unitCues(unit) {
  if (!unit) return [];
  const out = [];
  const push = (s) => {
    const t = String(s || '').trim().replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, '');
    if (t.length >= 2 && !out.includes(t)) out.push(t);
  };
  for (const k of unitKeypoints(unit)) push(k);
  for (const line of String(unit.notes || '').split('\n')) push(line);
  return out;
}

/** 交给 AI 的「这节课学了什么」文本 */
export function studyText(unit) {
  return unitCues(unit).join('\n');
}

// ------------------------------ 学习记忆（AI 学生记住的证据） ------------------------------
/** 长期学习台式的「可审计记忆」：每条都带来源，能删；出题和讲评会参考它 */
export const MEMORY_KINDS = {
  gap: { label: '盲点', tag: 'amber' },
  error: { label: '误区', tag: 'accent' },
};

export function addMemory({ unitId = null, kind = 'gap', text, detail = '', source = 'auto', refId = null }) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (!MEMORY_KINDS[kind]) kind = 'gap';
  if (!Array.isArray(state.memory)) state.memory = [];
  const dup = state.memory.find((m) => m.unitId === unitId && m.text === t);
  if (dup) return dup;
  const item = {
    id: uid('m'), unitId, kind, text: t.slice(0, 180), detail: String(detail || '').trim().slice(0, 180),
    source, refId, createdAt: Date.now(),
  };
  state.memory.unshift(item);
  const sameUnit = state.memory.filter((m) => m.unitId === unitId);
  if (sameUnit.length > 30) {
    const drop = new Set(sameUnit.slice(30).map((m) => m.id));
    state.memory = state.memory.filter((m) => !drop.has(m.id));
  }
  if (state.memory.length > 400) state.memory.length = 400;
  save();
  return item;
}

export function unitMemory(unitId) {
  return (state.memory || []).filter((m) => m.unitId === unitId);
}

export function deleteMemory(id) {
  state.memory = (state.memory || []).filter((m) => m.id !== id);
  save();
}

/** 交给 AI 提示词的记忆摘要 */
export function memoryPrompt(unitId) {
  if (!unitId) return [];
  return unitMemory(unitId).slice(0, 6).map((m) => `${MEMORY_KINDS[m.kind]?.label || '记录'}：${m.text}${m.detail ? `（纠正：${m.detail}）` : ''}`);
}

export function unitStage(unit) {
  const reports = unit.reportIds.map(getReport).filter(Boolean);
  const quizzes = unit.quizIds.map(getQuiz).filter(Boolean);
  const bestQuiz = quizzes.length ? Math.max(...quizzes.map((q) => q.score || 0)) : null;
  const lastReport = reports[0] || null; // reportIds 头部最新
  const classDone = !!unit.classDone || unitKeypoints(unit).length > 0;
  const quizDone = quizzes.length > 0;
  const talkDone = reports.length > 0;
  const dueUnit = state.cards.filter((c) => c.unitId === unit.id && c.due <= Date.now()).length;
  return {
    classDone, quizDone, talkDone, bestQuiz, lastReport, quizzes, reports,
    kpCount: unitKeypoints(unit).length, dueUnit, memCount: unitMemory(unit.id).length,
  };
}

export function unitMastery(unit) {
  const st = unitStage(unit);
  const parts = {};
  if (st.bestQuiz != null) parts.practice = st.bestQuiz;
  if (st.lastReport) parts.talk = st.lastReport.score;
  const cards = state.cards.filter((c) => c.unitId === unit.id);
  if (cards.length) {
    const v = cards.reduce((a, c) => a + clamp((c.ease - 1.3) / 1.7, 0, 1) * 100, 0) / cards.length;
    parts.review = Math.round(v);
  }
  const weights = { practice: 0.35, talk: 0.45, review: 0.2 };
  let sum = 0, wsum = 0;
  for (const k of Object.keys(parts)) { sum += parts[k] * weights[k]; wsum += weights[k]; }
  const score = wsum ? Math.round(sum / wsum) : 0;
  const level = score >= 80 ? '已掌握' : score >= 55 ? '在学' : score > 0 ? '起步' : '未开始';
  return { score, level, parts };
}

// ------------------------------ 报告 ------------------------------
export function getReport(id) {
  return state.reports.find((r) => r.id === id) || null;
}

/** 保存一份讲解反馈报告，并把“追问 + 纠错”变成复习卡片 */
export function saveReport(report) {
  state.reports.unshift(report);
  const unit = getUnit(report.unitId);
  if (unit && !unit.reportIds.includes(report.id)) unit.reportIds.unshift(report.id);
  const fb = report.feedback || {};
  const created = [];
  (fb.questions || []).forEach((q, i) => {
    if (!q || !q.q) return;
    const card = addCard({
      unitId: report.unitId, reportId: report.id, qidx: i, source: 'followup',
      front: q.q, back: q.answer || '（自己再讲一遍）', tag: '追问',
    });
    if (card) created.push(card);
  });
  (fb.errors || []).slice(0, 2).forEach((e, i) => {
    if (!e || !e.quote) return;
    addCard({
      unitId: report.unitId, reportId: report.id, qidx: `e${i}`, source: 'error',
      front: `你当时说「${snip(e.quote, 46)}」——这句话错在哪？`, back: e.correct || e.problem || '',
      tag: '纠错',
    });
  });
  report.cardIds = created.map((c) => c.id);
  // 把「没讲清」和「说错了」沉淀成学习记忆，下次出题/讲评会参考
  (fb.gaps || []).slice(0, 3).forEach((g) => {
    if (g.issue) addMemory({ unitId: report.unitId, kind: 'gap', text: g.issue, detail: g.fix || '', source: 'report', refId: report.id });
  });
  (fb.errors || []).slice(0, 2).forEach((e) => {
    if (e.problem) addMemory({ unitId: report.unitId, kind: 'error', text: e.problem, detail: e.correct || '', source: 'report', refId: report.id });
  });
  log('talk', report.unitId, { score: report.score });
  saveNow();
  return report;
}

export function deleteReport(id, { keepUnit = false } = {}) {
  const r = getReport(id);
  if (!r) return;
  state.reports = state.reports.filter((x) => x.id !== id);
  for (const c of state.cards.filter((c) => c.reportId === id)) state.cards = state.cards.filter((x) => x.id !== c.id);
  if (!keepUnit) {
    const u = getUnit(r.unitId);
    if (u) u.reportIds = u.reportIds.filter((x) => x !== id);
  }
  if (r.videoKey) delVideo(r.videoKey).catch(() => {});
  saveNow();
}

export function updateReportAnswer(reportId, idx, result) {
  const r = getReport(reportId);
  if (!r) return;
  r.answers = r.answers || {};
  r.answers[idx] = result;
  const card = state.cards.find((c) => c.reportId === reportId && c.qidx === idx);
  if (card) {
    if (result.score >= 70) {
      card.reps = (card.reps || 0) + 1;
      card.ease = clamp((card.ease || 2.5) + 0.05, 1.3, 3);
      card.interval = Math.max(3, card.interval || 0);
      card.due = Date.now() + 3 * 86400e3;
      card.lastGrade = 2;
    } else {
      card.lapses = (card.lapses || 0) + 1;
      card.due = Date.now();
    }
  }
  saveNow();
}

// ------------------------------ 写题 ------------------------------
export function getQuiz(id) {
  return state.quizzes.find((q) => q.id === id) || null;
}

export function saveQuiz(quiz) {
  state.quizzes.unshift(quiz);
  const unit = getUnit(quiz.unitId);
  if (unit && !unit.quizIds.includes(quiz.id)) unit.quizIds.unshift(quiz.id);
  let wrongMemo = 0;
  for (const r of quiz.results || []) {
    const item = quiz.items.find((it) => it.id === r.id);
    if (!item) continue;
    const ok = r.score >= 70;
    if (!ok) {
      const correctText = item.type === 'choice'
        ? `${'ABCD'[item.answer]}. ${item.options[item.answer]}`
        : (item.answer || '');
      state.wrongs.unshift({
        id: uid('w'), unitId: quiz.unitId, quizId: quiz.id, type: item.type,
        stem: item.stem, given: r.given, correct: correctText, explanation: item.explanation || '',
        createdAt: Date.now(), fixed: false,
      });
      if (wrongMemo < 2) {
        wrongMemo++;
        addMemory({ unitId: quiz.unitId, kind: 'error', text: `做错了：${item.stem}`, detail: correctText, source: 'quiz', refId: quiz.id });
      }
      addCard({
        unitId: quiz.unitId, quizId: quiz.id, source: 'wrong',
        front: item.stem, back: `正确答案：${correctText}${item.explanation ? '\n' + item.explanation : ''}`,
        tag: '错题',
      });
    }
  }
  log('quiz', quiz.unitId, { score: quiz.score });
  saveNow();
  return quiz;
}

export function resolveWrong(id) {
  const w = state.wrongs.find((x) => x.id === id);
  if (!w) return;
  w.fixed = !w.fixed;
  save();
}

export function deleteWrong(id) {
  state.wrongs = state.wrongs.filter((x) => x.id !== id);
  save();
}

// ------------------------------ 复习卡片（SM-2 简化版） ------------------------------
export function addCard({ unitId = null, reportId = null, quizId = null, qidx = null, source = 'manual', front, back, tag = '' }) {
  if (!front || !String(front).trim()) return null;
  // 去重：同一来源同题不重复添加
  const dup = state.cards.find((c) => c.front === front && c.unitId === unitId && c.source === source && c.reportId === reportId && c.quizId === quizId);
  if (dup) return dup;
  const card = {
    id: uid('c'), unitId, reportId, quizId, qidx, source, front: String(front).trim(),
    back: String(back || '').trim(), tag,
    createdAt: Date.now(), due: Date.now(), interval: 0, ease: 2.5, reps: 0, lapses: 0, lastGrade: null,
  };
  state.cards.unshift(card);
  save();
  return card;
}

export function deleteCard(id) {
  state.cards = state.cards.filter((c) => c.id !== id);
  save();
}

export const GRADE_META = [
  { g: 0, label: '忘了', hint: '完全没想起来' },
  { g: 1, label: '模糊', hint: '有印象，说不全' },
  { g: 2, label: '记得', hint: '想了一下能答上' },
  { g: 3, label: '秒答', hint: '脱口而出' },
];

/** 预览下一档间隔，用于按钮下方提示 */
export function previewInterval(card, g) {
  const cur = card.interval || 0;
  let next;
  if (g === 0) return '10 分钟后';
  if (g === 1) next = cur <= 1 ? 1 : Math.max(1, Math.round(cur * 0.6));
  else if (g === 2) next = cur <= 0 ? 1 : Math.round(cur * (card.ease || 2.5));
  else next = cur <= 0 ? 3 : Math.round(cur * (card.ease || 2.5) * 1.3);
  next = Math.min(next, 180);
  return next >= 30 ? `${Math.round(next / 30 * 10) / 10} 个月` : `${next} 天`;
}

export function gradeCard(id, g) {
  const c = state.cards.find((x) => x.id === id);
  if (!c) return;
  const cur = c.interval || 0;
  let interval;
  if (g === 0) {
    interval = 0; c.ease = clamp((c.ease || 2.5) - 0.2, 1.3, 3); c.lapses = (c.lapses || 0) + 1;
  } else if (g === 1) {
    interval = cur <= 1 ? 1 : Math.max(1, Math.round(cur * 0.6));
    c.ease = clamp((c.ease || 2.5) - 0.05, 1.3, 3);
  } else if (g === 2) {
    interval = cur <= 0 ? 1 : Math.round(cur * (c.ease || 2.5));
    c.ease = clamp((c.ease || 2.5) + 0.02, 1.3, 3);
  } else {
    interval = cur <= 0 ? 3 : Math.round(cur * (c.ease || 2.5) * 1.3);
    c.ease = clamp((c.ease || 2.5) + 0.12, 1.3, 3);
  }
  interval = Math.min(interval, 180);
  c.interval = interval;
  c.reps = (c.reps || 0) + 1;
  c.lastGrade = g;
  c.lastReviewedAt = Date.now();
  c.due = g === 0 ? Date.now() + 10 * 60e3 : Date.now() + interval * 86400e3;
  log('review', c.unitId, { g });
  save();
}

export function dueCards() {
  const now = Date.now();
  return state.cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
}

// ------------------------------ 视频存储（IndexedDB） ------------------------------
function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('浏览器不支持 IndexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const out = fn(store);
    tx.oncomplete = () => { db.close(); resolve(out && out.result !== undefined ? out.result : out); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export async function putVideo(key, blob) {
  await withStore('readwrite', (s) => s.put(blob, key));
}

export async function getVideo(key) {
  try {
    return await withStore('readonly', (s) => s.get(key));
  } catch { return null; }
}

export async function delVideo(key) {
  try { await withStore('readwrite', (s) => s.delete(key)); } catch { /* ignore */ }
}

// ------------------------------ 统计 / 备份 ------------------------------
export function overviewStats() {
  const reports = state.reports;
  const scores = reports.map((r) => r.score).filter((n) => typeof n === 'number');
  return {
    units: state.units.length,
    reports: reports.length,
    minutes: Math.round(reports.reduce((a, r) => a + (r.durationSec || 0), 0) / 6) / 10,
    avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    cards: state.cards.length,
    due: dueCards().length,
    mastery: state.cards.length ? Math.round(state.cards.reduce((a, c) => a + clamp((c.ease - 1.3) / 1.7, 0, 1) * 100, 0) / state.cards.length) : 0,
    streak: streak(),
  };
}

export function exportBackup() {
  const data = JSON.parse(JSON.stringify(state));
  for (const r of data.reports) delete r.videoKey; // 视频太大，不放进 JSON 备份
  data.exportedAt = new Date().toISOString();
  data.note = '本备份包含专题、报告、题目、错题与卡片，不含视频文件。';
  return JSON.stringify(data, null, 2);
}

export function importBackup(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || typeof data !== 'object' || !Array.isArray(data.units)) throw new Error('这不是一份有效的讲回去备份文件');
  Object.assign(state, defaults(), data);
  state.settings = Object.assign(defaults().settings, data.settings || {});
  saveNow();
}

export async function resetAll() {
  localStorage.removeItem(KEY);
  Object.assign(state, defaults());
  try {
    const db = await openDB();
    await new Promise((res) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => { db.close(); res(); };
      tx.onerror = () => { db.close(); res(); };
    });
  } catch { /* ignore */ }
  saveNow();
}
