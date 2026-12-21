// 讲回去 TalkBack · 数据层：localStorage 存结构化数据，IndexedDB 存视频 Blob
import { uid, dayKey, clamp, snip } from './util.js';

const KEY = 'talkback.v1';
const DB_NAME = 'talkback-media';
const STORE = 'videos';

// ------------------------------ DeepTutor 机制常量 ------------------------------
/** 题目难度：基础 / 适中 / 偏难 */
export const DIFFS = {
  easy: { label: '基础', short: '基础' },
  medium: { label: '适中', short: '适中' },
  hard: { label: '偏难', short: '偏难' },
};
/** 不同难度答对一次给掌握度的权重（难题更能证明掌握） */
export const DIFF_WEIGHT = { easy: 0.6, medium: 0.8, hard: 1 };
/** 掌握门槛：分数 ≥75、连对 ≥2、且至少答对 1 道难题才放行 */
export const KP_GATE = { score: 75, streak: 2, hard: 1 };
/** 累计答对次数对应的掌握度上限：第 1 次 50、第 2 次 80、第 3 次起 100（防“蒙对就算会”） */
export const KP_CAP = [50, 50, 80, 100];
/** 过门槛 12 小时后的保持测试 */
export const RETEST_MS = 12 * 3600e3;

function defaults() {
  return {
    version: 4,
    settings: {
      theme: 'light',
      apiKey: '',
      model: '',
      baseUrl: '',
      persona: 'peer',
      intensity: 'medium',
      openmaicUrl: 'http://localhost:3000',
      hubUrl: 'http://127.0.0.1:8001',
      hubAuto: true,
      voiceOn: true,
    },
    units: [],
    reports: [],
    quizzes: [],
    wrongs: [],
    cards: [],
    memory: [],
    traces: [],
    profile: { note: '', bridges: [], subjects: {}, updatedAt: null },
    kpStats: {},
    kbMetrics: { queries: 0, hits: 0 },
    hub: { url: '', lastSyncAt: null, lastResult: null, health: null },
    logs: [],
    seconds: {},
    currentUnitId: null,
    createdAt: Date.now(),
  };
}

export const state = defaults();

function normalizeState() {
  for (const k of ['units', 'reports', 'quizzes', 'wrongs', 'cards', 'memory', 'logs', 'traces']) {
    if (!Array.isArray(state[k])) state[k] = [];
  }
  for (const u of state.units) {
    if (!Array.isArray(u.keypoints)) u.keypoints = [];
    if (!Array.isArray(u.materials)) u.materials = [];
  }
  if (!state.seconds || typeof state.seconds !== 'object') state.seconds = {};
  if (!state.kpStats || typeof state.kpStats !== 'object') state.kpStats = {};
  if (!state.kbMetrics || typeof state.kbMetrics !== 'object') state.kbMetrics = { queries: 0, hits: 0 };
  if (!state.profile || typeof state.profile !== 'object') state.profile = { note: '', bridges: [], subjects: {}, updatedAt: null };
  if (!Array.isArray(state.profile.bridges)) state.profile.bridges = [];
  if (!state.profile.subjects || typeof state.profile.subjects !== 'object') state.profile.subjects = {};
  if (typeof state.profile.note !== 'string') state.profile.note = '';
  if (!state.hub || typeof state.hub !== 'object') state.hub = { url: '', lastSyncAt: null, lastResult: null, health: null };
  if (state.settings && !state.settings.hubUrl) state.settings.hubUrl = 'http://127.0.0.1:8001';
  if (state.settings && state.settings.hubAuto === undefined) state.settings.hubAuto = true;
  for (const m of state.memory) {
    if (!Array.isArray(m.traceIds)) m.traceIds = [];
    if (m.evidence == null) m.evidence = m.traceIds.length || 1;
  }
}

export function load() {
  let data = null;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) data = JSON.parse(raw);
  } catch (e) {
    console.warn('[store] 本地数据读取失败，尝试用上一份备份恢复', e);
  }
  if (!data || typeof data !== 'object') {
    // 主存档损坏 / 半截写入时，退回上一次保存前的备份，而不是把全部记录当成空白
    try {
      const bak = localStorage.getItem(KEY + '.bak');
      if (bak) data = JSON.parse(bak);
    } catch { data = null; }
  }
  try {
    if (data && typeof data === 'object') {
      Object.assign(state, defaults(), data);
      state.settings = Object.assign(defaults().settings, data.settings || {});
      normalizeState();
    }
  } catch (e) {
    console.warn('[store] 读取本地数据失败，使用空白状态', e);
  }
  return state;
}

let saveTimer = null;
// 学习数据保存后的回调（由 hub.js 注册：触发 DeepTutor 自动同步）
let persistHook = null;
export function setPersistHook(fn) { persistHook = fn; }
function notifyPersist() {
  if (!persistHook) return;
  try { persistHook(); } catch (e) { /* 自动同步出错不影响本地保存 */ }
}

function writeState(raw) {
  const bakKey = KEY + '.bak';
  try {
    // 写之前把上一份完好的存档留作 .bak：万一写盘中途出岔子，还能退回上一份
    const prev = localStorage.getItem(KEY);
    let backed = false;
    if (prev && prev !== raw) {
      try { localStorage.setItem(bakKey, prev); backed = true; } catch { /* 空间紧就不留备份，主存档要紧 */ }
    }
    try {
      localStorage.setItem(KEY, raw);
    } catch (e) {
      if (!backed) throw e;
      // 主存档写不进去（多半是配额）：先把备份让出来，再写主存档
      try { localStorage.removeItem(bakKey); } catch { /* ignore */ }
      localStorage.setItem(KEY, raw);
    }
  } catch (e) {
    console.warn('[store] 保存失败（可能是空间已满）', e);
  }
}

export function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { writeState(JSON.stringify(state)); } catch (e) { console.warn('[store] 保存失败', e); }
    notifyPersist();
  }, 60);
}

export function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { writeState(JSON.stringify(state)); } catch (e) { console.warn(e); }
  notifyPersist();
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
    notes: '', keypoints: [], materials: [], kpAt: null,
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
  state.traces = (state.traces || []).filter((t) => t.unitId !== id);
  if (state.kpStats) delete state.kpStats[id];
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
  const [gone] = u.keypoints.splice(idx, 1);
  if (gone && state.kpStats && state.kpStats[unitId]) delete state.kpStats[unitId][gone];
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

// ------------------------------ 课程知识库（资料 + 检索 + 引用） ------------------------------
export function unitMaterials(unit) {
  return unit && Array.isArray(unit.materials) ? unit.materials : [];
}

export function addMaterial(unitId, { title = '', text = '' } = {}) {
  const u = getUnit(unitId);
  if (!u) return null;
  const t = String(text || '').trim();
  if (t.length < 2) return null;
  if (!Array.isArray(u.materials)) u.materials = [];
  const dup = u.materials.find((m) => m.text === t);
  if (dup) return dup;
  const name = String(title || '').trim().slice(0, 60) || `资料 ${u.materials.length + 1}`;
  const item = { id: uid('mat'), title: name, text: t.slice(0, 30000), createdAt: Date.now() };
  u.materials.push(item);
  log('material', unitId, { n: u.materials.length });
  saveNow();
  return item;
}

export function removeMaterial(unitId, matId) {
  const u = getUnit(unitId);
  if (!u || !Array.isArray(u.materials)) return;
  u.materials = u.materials.filter((m) => m.id !== matId);
  saveNow();
}

/** 把专题的资料切成可检索、可引用的小块：[K1]、[K2]… */
export function kbChunks(unit) {
  if (!unit) return [];
  const out = [];
  const push = (text, src, kind) => {
    const t = String(text || '').replace(/[ \t]+/g, ' ').trim();
    if (t.length < 2) return;
    if (t.length > 420) {
      const segs = t.match(/[\s\S]{1,400}/g) || [];
      for (const s of segs) out.push({ id: `K${out.length + 1}`, text: s.trim(), src, kind });
    } else {
      out.push({ id: `K${out.length + 1}`, text: t, src, kind });
    }
  };
  for (const k of unitKeypoints(unit)) push(k, '知识清单', 'kp');
  for (const line of String(unit.notes || '').split('\n')) {
    push(line.replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, ''), '课堂笔记', 'note');
  }
  for (const m of unitMaterials(unit)) {
    const paras = String(m.text || '').split(/\n{2,}/).map((s) => s.trim()).filter((s) => s.length >= 4);
    for (const p of (paras.length ? paras : [m.text])) push(p, m.title || '资料', 'material');
  }
  return out;
}

function kbTokens(q) {
  const t = String(q || '').toLowerCase();
  const out = new Set();
  const cn = t.replace(/[^\u4e00-\u9fff]/g, '');
  for (let i = 0; i < cn.length - 1; i++) out.add(cn.slice(i, i + 2));
  for (const w of t.split(/[^a-z0-9]+/)) if (w.length >= 3) out.add(w);
  return out;
}

/** 关键词检索：返回命中的知识库片段（含引用编号 [K#]） */
export function kbSearch(unit, query, limit = 3) {
  const chunks = kbChunks(unit);
  const tk = kbTokens(query);
  if (state.kbMetrics) {
    state.kbMetrics.queries = (state.kbMetrics.queries || 0) + 1;
  }
  if (!tk.size || !chunks.length) return [];
  const scored = chunks.map((c) => {
    const ct = String(c.text).toLowerCase();
    let s = 0;
    for (const t of tk) if (ct.includes(t)) s += 1;
    // 知识清单权重略高，资料次之
    if (s > 0 && c.kind === 'kp') s += 0.3;
    return { chunk: c, score: Math.round(s * 100) / 100 };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  if (state.kbMetrics && scored.length) state.kbMetrics.hits = (state.kbMetrics.hits || 0) + 1;
  return scored;
}

/** 按题目内容给每道题挂上最相关的知识库出处（本地确定性匹配，可核验） */
export function attachCitations(items, unit) {
  if (!unit || !Array.isArray(items)) return items;
  for (const it of items) {
    const hit = kbSearch(unit, `${it.stem || ''} ${it.explanation || ''} ${it.tag || ''}`, 1)[0];
    if (hit) it.cite = { id: hit.chunk.id, src: hit.chunk.src, text: snip(hit.chunk.text, 72), score: hit.score };
  }
  save();
  return items;
}

export function kbStats(unit) {
  const chunks = kbChunks(unit);
  return {
    chunks: chunks.length,
    kp: chunks.filter((c) => c.kind === 'kp').length,
    materials: unitMaterials(unit).length,
    queries: state.kbMetrics?.queries || 0,
    hitRate: state.kbMetrics?.queries ? Math.round(((state.kbMetrics.hits || 0) / state.kbMetrics.queries) * 100) : null,
  };
}

// ------------------------------ 知识点掌握（0–100，门槛放行） ------------------------------
function blankKpStat() {
  return {
    score: 0, attempts: 0, correct: 0, streak: 0, hardCorrect: 0,
    lastAt: 0, gateAt: null, retestDue: null, capHit: null, retestPasses: 0, history: [],
  };
}

function ensureKpStats(unitId) {
  if (!state.kpStats || typeof state.kpStats !== 'object') state.kpStats = {};
  if (!state.kpStats[unitId] || typeof state.kpStats[unitId] !== 'object') state.kpStats[unitId] = {};
  return state.kpStats[unitId];
}

export function kpStatOf(unitId, kp) {
  if (!unitId || !kp) return blankKpStat();
  const map = state.kpStats && state.kpStats[unitId];
  const s = map && map[kp];
  return s && typeof s === 'object' ? { ...blankKpStat(), ...s, history: Array.isArray(s.history) ? s.history : [] } : blankKpStat();
}

export function kpGatePassed(stat) {
  return !!(stat && stat.score >= KP_GATE.score && (stat.streak || 0) >= KP_GATE.streak && (stat.hardCorrect || 0) >= KP_GATE.hard);
}

export function kpLabel(stat) {
  if (!stat || !stat.attempts) return '未开始';
  return kpGatePassed(stat) ? '已掌握' : '在学';
}

/** 当前累计答对次数对应的掌握度上限（首答 50 / 第二次 80 / 第三次起 100） */
export function kpCapFor(stat) {
  const n = Math.max(1, stat?.correct || 1);
  return KP_CAP[Math.min(3, n)];
}

/** 记录一次知识点层面的答题证据：近因加权更新分数 + 封顶 + 门槛判定 */
export function recordKpEvidence(unitId, kp, { correct, difficulty = 'medium', source = 'quiz', attempt = 1 } = {}) {
  if (!unitId || !kp) return null;
  const map = ensureKpStats(unitId);
  const stat = map[kp] && typeof map[kp] === 'object' ? { ...blankKpStat(), ...map[kp], history: Array.isArray(map[kp].history) ? map[kp].history : [] } : blankKpStat();
  const w = DIFF_WEIGHT[difficulty] || DIFF_WEIGHT.medium;
  const prev = stat.score || 0;
  let next = correct ? prev + (100 * w - prev) * 0.45 : prev * 0.55;
  stat.attempts += 1;
  stat.capHit = null;
  if (correct) {
    stat.correct += 1;
    stat.streak += 1;
    if (difficulty === 'hard') stat.hardCorrect += 1;
    const cap = kpCapFor(stat);
    if (next > cap) { next = cap; stat.capHit = cap; }
  } else {
    stat.streak = 0;
    stat.gateAt = null;
    stat.retestDue = null;
  }
  stat.score = clamp(Math.round(next), 0, 100);
  stat.lastAt = Date.now();
  stat.history = [{ t: Date.now(), correct: !!correct, difficulty, attempt, source, score: stat.score }, ...stat.history].slice(0, 20);
  if (kpGatePassed(stat)) {
    if (!stat.gateAt) { stat.gateAt = stat.lastAt; stat.retestDue = stat.gateAt + RETEST_MS; }
  } else {
    stat.gateAt = null;
    stat.retestDue = null;
  }
  map[kp] = stat;
  save();
  return stat;
}

/** 12 小时保持测试：通过 → 下次 3 天后再测；没过 → 门槛作废、压回「在学」 */
export function applyRetest(unitId, kp, correct) {
  if (!unitId || !kp) return null;
  const map = ensureKpStats(unitId);
  const stat = map[kp] && typeof map[kp] === 'object' ? { ...blankKpStat(), ...map[kp], history: Array.isArray(map[kp].history) ? map[kp].history : [] } : blankKpStat();
  if (!stat.gateAt) {
    return recordKpEvidence(unitId, kp, { correct, difficulty: 'hard', source: 'retest', attempt: 1 });
  }
  if (correct) {
    stat.lastAt = Date.now();
    stat.retestDue = stat.lastAt + 3 * 86400e3;
    stat.retestPasses = (stat.retestPasses || 0) + 1;
  } else {
    stat.score = clamp(Math.round(stat.score * 0.55), 0, 100);
    stat.streak = 0;
    stat.gateAt = null;
    stat.retestDue = null;
    stat.capHit = null;
    stat.lastAt = Date.now();
  }
  stat.history = [{ t: Date.now(), correct: !!correct, difficulty: 'hard', attempt: 1, source: 'retest', score: stat.score }, ...stat.history].slice(0, 20);
  map[kp] = stat;
  log('retest', unitId, { kp: snip(kp, 30), pass: !!correct });
  save();
  return stat;
}

export function dueRetests() {
  const now = Date.now();
  const out = [];
  for (const u of state.units) {
    for (const kp of unitKeypoints(u)) {
      const s = kpStatOf(u.id, kp);
      if (s.gateAt && s.retestDue && s.retestDue <= now) out.push({ unit: u, kp, stat: s });
    }
  }
  return out;
}

export function dueRetestKps(unit) {
  const now = Date.now();
  return unitKeypoints(unit).filter((kp) => {
    const s = kpStatOf(unit.id, kp);
    return s.gateAt && s.retestDue && s.retestDue <= now;
  });
}

/** 自适应难度计划：按每个要点的掌握度决定下一题难度 */
export function kpDifficultyPlan(unit) {
  const kps = unitKeypoints(unit);
  return kps.map((kp) => {
    const s = kpStatOf(unit.id, kp);
    if (!s.attempts) return { kp, difficulty: 'medium', why: '还没考过' };
    if (kpGatePassed(s)) return { kp, difficulty: 'hard', why: '已过门槛，用难题复核' };
    if (s.score < 50) return { kp, difficulty: 'easy', why: '刚起步，先打基础' };
    return { kp, difficulty: 'medium', why: '巩固中' };
  });
}

/** 最近 N 小时内出过的题干（同题冷却） */
export function recentStems(unitId, hours = 24) {
  const since = Date.now() - hours * 3600e3;
  const out = [];
  for (const q of state.quizzes) {
    if (q.unitId !== unitId || (q.createdAt || 0) < since) continue;
    for (const it of q.items || []) out.push(snip(it.stem, 70));
  }
  return Array.from(new Set(out)).slice(0, 20);
}

/** 字符串二元组 Dice 相似度：语义去重 / 冲突审计 / 跨专题关联都用它 */
export function textSimilarity(a, b) {
  const clean = (s) => String(s || '').toLowerCase().replace(/[\s，。；、：,.;:()（）\[\]「」“”"'!?！？\-—_]/g, '');
  const A = clean(a), B = clean(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  const grams = (t) => {
    const out = new Set();
    if (t.length === 1) out.add(t);
    for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
    return out;
  };
  const ga = grams(A), gb = grams(B);
  let inter = 0;
  for (const x of ga) if (gb.has(x)) inter++;
  return Math.round((inter / (ga.size + gb.size - inter)) * 1000) / 1000;
}

// ------------------------------ 学习记忆（L1 原始证据 → L2 事实 → L3 综合） ------------------------------
/** L2 事实的类型 */
export const MEMORY_KINDS = {
  gap: { label: '盲点', tag: 'amber' },
  error: { label: '误区', tag: 'accent' },
};

/** L1 原始证据：每次报告、错题、订正、手工记录都先留一条可追溯的原文 */
export function addTrace({ unitId = null, kind = 'manual', refId = null, quote = '', text = '', detail = '' }) {
  if (!Array.isArray(state.traces)) state.traces = [];
  const tr = {
    id: uid('tr'), unitId, kind, refId,
    quote: String(quote || '').slice(0, 300),
    text: String(text || '').slice(0, 300),
    detail: String(detail || '').slice(0, 300),
    createdAt: Date.now(),
  };
  state.traces.unshift(tr);
  if (state.traces.length > 800) state.traces.length = 800;
  return tr;
}

/** L2 事实：带证据链（traceIds）、语义去重合并、冲突标记；可单条删除 */
export function addMemory({ unitId = null, kind = 'gap', text, detail = '', source = 'auto', refId = null, quote = '' }) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (!MEMORY_KINDS[kind]) kind = 'gap';
  if (!Array.isArray(state.memory)) state.memory = [];
  const cut = t.slice(0, 180);
  const det = String(detail || '').trim().slice(0, 180);
  const trace = addTrace({ unitId, kind: `${source}:${kind}`, refId, quote, text: cut, detail: det });
  // 1) 先分辨：该合并（同一条事实、纠正不冲突）还是该标冲突（说法相近但纠正不同）
  let dup = null, dupSim = 0, conflict = null;
  for (const m of state.memory) {
    if (m.unitId !== unitId || m.resolved) continue;
    const sim = textSimilarity(m.text, cut);
    const bothDetail = det && m.detail;
    const detailDiffers = bothDetail && textSimilarity(m.detail, det) < 0.55;
    if (sim >= 0.72) {
      if (detailDiffers) {
        if (!conflict) conflict = { id: m.id, text: m.text, detail: m.detail };
      } else if (sim > dupSim) {
        dup = m; dupSim = sim;
      }
    } else if (sim >= 0.45 && detailDiffers) {
      if (!conflict) conflict = { id: m.id, text: m.text, detail: m.detail };
    }
  }
  // 2) 可合并 → 证据链变长（语义去重）；已有冲突时仍单独留档，不覆盖旧证据
  if (dup && !conflict) {
    if (!Array.isArray(dup.traceIds)) dup.traceIds = [];
    dup.traceIds.push(trace.id);
    dup.evidence = dup.traceIds.length;
    dup.updatedAt = Date.now();
    if (!dup.detail && det) dup.detail = det;
    if (dup.kind === 'gap' && kind === 'error') dup.kind = 'error';
    save();
    return dup;
  }
  const item = {
    id: uid('m'), unitId, kind, text: cut, detail: det, source, refId,
    traceIds: [trace.id], evidence: 1, conflict, resolved: false,
    createdAt: Date.now(), updatedAt: Date.now(),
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

export function memoryTraces(m) {
  if (!m || !Array.isArray(m.traceIds) || !m.traceIds.length) return [];
  const byId = new Map((state.traces || []).map((t) => [t.id, t]));
  return m.traceIds.map((id) => byId.get(id)).filter(Boolean);
}

export function deleteMemory(id) {
  state.memory = (state.memory || []).filter((m) => m.id !== id);
  // 顺手清掉该条专属的 L1 证据，保证“忘掉”是真的忘掉
  // （仍被其它记忆引用的证据保留）
  const used = new Set();
  for (const m of state.memory) for (const tid of m.traceIds || []) used.add(tid);
  state.traces = (state.traces || []).filter((t) => used.has(t.id) || !t.text);
  save();
  synthesizeProfile();
}

/** 解决冲突：采纳新记录，移除旧记录 */
export function resolveMemoryConflict(newId) {
  const m = (state.memory || []).find((x) => x.id === newId);
  if (!m || !m.conflict) return;
  state.memory = state.memory.filter((x) => x.id !== m.conflict.id);
  m.conflict = null;
  m.updatedAt = Date.now();
  save();
  synthesizeProfile();
}

/** 按需召回：优先当前专题，同时把其它专题里与 query 相关的记忆拉进来 */
export function recallMemory(unitId, query = '', limit = 6) {
  const all = state.memory || [];
  if (!all.length) return [];
  const qb = kbTokens(query);
  const scored = [];
  for (const m of all) {
    let sc = 0;
    if (unitId && m.unitId === unitId) sc += 3;
    if (qb.size) {
      const hay = `${m.text} ${m.detail || ''}`;
      let hit = 0;
      for (const t of qb) if (hay.includes(t)) hit++;
      sc += Math.min(3, hit * 0.4);
    }
    if (sc > 0) scored.push({ m, sc });
  }
  scored.sort((a, b) => b.sc - a.sc || (b.m.updatedAt || 0) - (a.m.updatedAt || 0));
  let out = scored.slice(0, limit).map((x) => x.m);
  if (!out.length) out = all.slice(0, limit);
  return out;
}

/** 交给 AI 提示词的 L2 摘要（含跨专题标注） */
export function memoryPrompt(unitId, query = '') {
  if (!unitId && !query) return [];
  return recallMemory(unitId, query, 6).map((m) => {
    const cross = unitId && m.unitId && m.unitId !== unitId ? '〔跨专题〕' : '';
    const ev = (m.traceIds && m.traceIds.length) || 1;
    return `${cross}${MEMORY_KINDS[m.kind]?.label || '记录'}（证据×${ev}）：${m.text}${m.detail ? `（纠正：${m.detail}）` : ''}`;
  });
}

/** L3 综合档案：学科概览 + 跨专题关联 + 明确偏好（确定性合成，不花 token） */
export function synthesizeProfile() {
  if (!state.profile || typeof state.profile !== 'object') state.profile = { note: '', bridges: [], subjects: {}, updatedAt: null };
  const bridges = [];
  const seen = new Set();
  const mem = state.memory || [];
  for (let i = 0; i < mem.length; i++) {
    for (let j = i + 1; j < mem.length; j++) {
      const a = mem[i], b = mem[j];
      if (a.unitId === b.unitId) continue;
      if (a.resolved || b.resolved) continue;
      const sim = textSimilarity(a.text, b.text);
      if (sim < 0.45) continue;
      const key = [a.id, b.id].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const ua = getUnit(a.unitId), ub = getUnit(b.unitId);
      bridges.push({ id: uid('br'), kind: 'weak', a: a.text, b: b.text, unitA: ua?.title || '', unitB: ub?.title || '', sim });
    }
  }
  const units = state.units || [];
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      for (const ka of unitKeypoints(units[i])) {
        for (const kb of unitKeypoints(units[j])) {
          const sim = textSimilarity(ka, kb);
          if (sim < 0.5) continue;
          const key = `${units[i].id}|${units[j].id}|${ka.slice(0, 12)}|${kb.slice(0, 12)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          bridges.push({ id: uid('br'), kind: 'concept', a: ka, b: kb, unitA: units[i].title, unitB: units[j].title, sim });
        }
      }
    }
  }
  const subjects = {};
  for (const u of units) {
    const m = unitMastery(u);
    const s = subjects[u.subject] || (subjects[u.subject] = { units: 0, mastered: 0, kpTotal: 0, kpMastered: 0, scoreSum: 0 });
    s.units += 1;
    s.scoreSum += m.score;
    if (m.level === '已掌握') s.mastered += 1;
    s.kpTotal += m.kpTotal || 0;
    s.kpMastered += m.kpMastered || 0;
  }
  for (const k of Object.keys(subjects)) {
    const s = subjects[k];
    s.avg = s.units ? Math.round(s.scoreSum / s.units) : 0;
    delete s.scoreSum;
  }
  state.profile.bridges = bridges.slice(0, 12);
  state.profile.subjects = subjects;
  state.profile.updatedAt = Date.now();
  return state.profile;
}

export function setProfileNote(note) {
  if (!state.profile) state.profile = { note: '', bridges: [], subjects: {}, updatedAt: null };
  state.profile.note = String(note || '').trim().slice(0, 300);
  saveNow();
}

/** 交给 AI 提示词的 L3 摘要 */
export function profilePrompt(unitId = null) {
  const p = state.profile || {};
  const out = [];
  if (p.note) out.push(`明确偏好：${p.note}`);
  const u = unitId ? getUnit(unitId) : null;
  if (u) {
    const s = (p.subjects || {})[u.subject];
    if (s) out.push(`学科概览（${u.subject}）：${s.units} 个专题，已掌握 ${s.mastered} 个，知识要点 ${s.kpMastered}/${s.kpTotal} 已过门槛`);
  }
  const list = (p.bridges || []).filter((b) => !unitId || !u || b.unitA === u.title || b.unitB === u.title).slice(0, 3);
  for (const b of list) out.push(`跨专题关联：${b.unitA}「${snip(b.a, 40)}」 ↔ ${b.unitB}「${snip(b.b, 40)}」`);
  return out;
}

export function getTrace(id) {
  return (state.traces || []).find((t) => t.id === id) || null;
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
  const kps = unitKeypoints(unit);
  let kpMastered = 0, kpAttempted = 0, retestDue = 0;
  for (const k of kps) {
    const s = kpStatOf(unit.id, k);
    if (s.attempts) kpAttempted += 1;
    if (kpGatePassed(s)) kpMastered += 1;
    if (s.gateAt && s.retestDue && s.retestDue <= Date.now()) retestDue += 1;
  }
  return {
    classDone, quizDone, talkDone, bestQuiz, lastReport, quizzes, reports,
    kpCount: kps.length, kpMastered, kpAttempted, retestDue,
    materialCount: unitMaterials(unit).length, dueUnit, memCount: unitMemory(unit.id).length,
  };
}

export function unitMastery(unit) {
  const st = unitStage(unit);
  const parts = {};
  const kps = unitKeypoints(unit);
  let kpTotal = 0, kpMastered = 0, allKpsPassed = true;
  if (kps.length) {
    let sum = 0, passed = 0;
    for (const k of kps) {
      const s = kpStatOf(unit.id, k);
      sum += s.attempts ? s.score : 0;
      if (kpGatePassed(s)) passed += 1;
    }
    parts.knowledge = Math.round(sum / kps.length);
    kpTotal = kps.length;
    kpMastered = passed;
    allKpsPassed = passed === kps.length;
  }
  if (st.bestQuiz != null) parts.practice = st.bestQuiz;
  if (st.lastReport) parts.talk = st.lastReport.score;
  const cards = state.cards.filter((c) => c.unitId === unit.id);
  if (cards.length) {
    const v = cards.reduce((a, c) => a + clamp((c.ease - 1.3) / 1.7, 0, 1) * 100, 0) / cards.length;
    parts.review = Math.round(v);
  }
  const weights = kps.length
    ? { knowledge: 0.4, practice: 0.2, talk: 0.3, review: 0.1 }
    : { practice: 0.35, talk: 0.45, review: 0.2 };
  let sum = 0, wsum = 0;
  for (const k of Object.keys(parts)) { sum += parts[k] * weights[k]; wsum += weights[k]; }
  const score = wsum ? Math.round(sum / wsum) : 0;
  // 掌握门槛：有知识清单时，必须所有要点都过门槛，才允许显示「已掌握」
  const level = (score >= 80 && allKpsPassed) ? '已掌握' : score >= 55 ? '在学' : score > 0 ? '起步' : '未开始';
  return { score, level, parts, kpTotal, kpMastered, kpGatePassed: allKpsPassed };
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
  // 把「没讲清」和「说错了」沉淀成 L2 记忆（带 L1 原始证据）
  (fb.gaps || []).slice(0, 3).forEach((g) => {
    if (g.issue) addMemory({ unitId: report.unitId, kind: 'gap', text: g.issue, detail: g.fix || '', source: 'report', refId: report.id, quote: g.quote || '' });
  });
  (fb.errors || []).slice(0, 2).forEach((e) => {
    if (e.problem) addMemory({ unitId: report.unitId, kind: 'error', text: e.problem, detail: e.correct || '', source: 'report', refId: report.id, quote: e.quote || '' });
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

function errorTypeOf(item, r) {
  const blank = r.givenText === '未作答';
  if (blank) return '未作答';
  if (item.type === 'choice') return '概念混淆';
  return (r.score || 0) >= 50 ? '要点不全' : '答偏了';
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
        errorType: errorTypeOf(item, r),
        stem: item.stem, given: r.givenText || r.given, correct: correctText, explanation: item.explanation || '',
        createdAt: Date.now(), fixed: false,
      });
      if (wrongMemo < 2) {
        wrongMemo++;
        addMemory({
          unitId: quiz.unitId, kind: 'error', text: `做错了：${item.stem}`, detail: correctText,
          source: 'quiz', refId: quiz.id, quote: r.givenText || '',
        });
      }
      addCard({
        unitId: quiz.unitId, quizId: quiz.id, source: 'wrong',
        front: item.stem, back: `正确答案：${correctText}${item.explanation ? '\n' + item.explanation : ''}`,
        tag: '错题',
      });
    }
    if (item.kp && quiz.unitId) {
      if (quiz.mode === 'retest') {
        applyRetest(quiz.unitId, item.kp, ok);
      } else {
        recordKpEvidence(quiz.unitId, item.kp, {
          correct: ok, difficulty: item.difficulty || 'medium',
          source: quiz.mode === 'demo' ? 'demo' : 'quiz', attempt: 1,
        });
      }
    }
  }
  log(quiz.mode === 'retest' ? 'retest' : 'quiz', quiz.unitId, { score: quiz.score });
  saveNow();
  synthesizeProfile();
  return quiz;
}

/** 结果页「错题订正 · 第二次作答」：答对后补记一次证据（掌握度上限升到 80） */
export function applyCorrection(quizId, itemId, { correct }) {
  const quiz = getQuiz(quizId);
  if (!quiz) return null;
  const item = quiz.items.find((it) => it.id === itemId);
  if (!item) return null;
  quiz.corrections = quiz.corrections || {};
  if (quiz.corrections[itemId]) return { ...quiz.corrections[itemId], duplicate: true };
  quiz.corrections[itemId] = { correct: !!correct, at: Date.now() };
  if (correct) {
    for (const w of state.wrongs) {
      if (w.quizId === quizId && w.stem === item.stem) w.fixed = true;
    }
  }
  let stat = null;
  if (item.kp && quiz.unitId) {
    stat = recordKpEvidence(quiz.unitId, item.kp, {
      correct, difficulty: item.difficulty || 'medium', source: 'correction', attempt: 2,
    });
  }
  log('correction', quiz.unitId, { ok: !!correct });
  saveNow();
  synthesizeProfile();
  return { correct: !!correct, stat };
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

/** 未来 N 天复习排期（今天含所有已到期） */
export function reviewSchedule(days = 7) {
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = 0; i < days; i++) {
    const start = base.getTime() + i * 86400e3;
    const end = start + 86400e3;
    const count = state.cards.filter((c) => (i === 0 ? c.due < end : c.due >= start && c.due < end)).length;
    const d = new Date(start);
    out.push({ start, count, label: i === 0 ? '今天' : `${d.getMonth() + 1}/${d.getDate()}` });
  }
  return out;
}

/** 导出 Anki 可导入的 TSV：正面 \t 背面 \t 标签 */
export function exportAnki() {
  const clean = (s) => String(s || '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>').trim();
  const lines = ['#separator:tab', '#html:false', '#deck:讲回去 TalkBack'];
  for (const c of state.cards) {
    const u = c.unitId ? getUnit(c.unitId) : null;
    const tags = ['讲回去', u?.subject || '', c.tag || ''].filter(Boolean).join(' ');
    lines.push(`${clean(c.front)}\t${clean(c.back || '（凭记忆讲一遍）')}\t${clean(tags)}`);
  }
  return lines.join('\n');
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
  // 注意：不能直接把 IDBRequest 交给 withStore 去读 .result——键不存在时它会返回
  // IDBRequest 对象本身（truthy），让「没有草稿」被误判成「有草稿、但没有 size」。
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      let val;
      const rq = tx.objectStore(STORE).get(key);
      rq.onsuccess = () => { val = rq.result; };
      tx.oncomplete = () => { db.close(); resolve(val); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  } catch { return undefined; }
}

export async function delVideo(key) {
  try { await withStore('readwrite', (s) => s.delete(key)); } catch { /* ignore */ }
}

/** 删除所有以 prefix 开头的视频键（用于清理录制草稿分片） */
export async function delVideoByPrefix(prefix) {
  try {
    await withStore('readwrite', (s) => {
      const rq = s.openKeyCursor();
      rq.onsuccess = () => {
        const cur = rq.result;
        if (!cur) return;
        if (typeof cur.key === 'string' && cur.key.startsWith(prefix)) {
          try { s.delete(cur.key); } catch { /* ignore */ }
        }
        cur.continue();
      };
    });
  } catch { /* ignore */ }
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
  data.note = '本备份包含专题、报告、题目、错题、知识清单、记忆三层与卡片，不含视频文件。';
  return JSON.stringify(data, null, 2);
}

export function importBackup(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || typeof data !== 'object' || !Array.isArray(data.units)) throw new Error('这不是一份有效的讲回去备份文件');
  Object.assign(state, defaults(), data);
  state.settings = Object.assign(defaults().settings, data.settings || {});
  normalizeState();
  saveNow();
}

export async function resetAll() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(KEY + '.bak');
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
