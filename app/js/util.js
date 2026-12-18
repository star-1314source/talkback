// 讲回去 TalkBack · 基础工具：图标、转义、提示、弹窗、环形进度、格式化

const P = {
  flow: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2.1 5-4.9 2 2.1-5z"/>',
  studio: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="M15 10.5l6-3.5v10l-6-3.5"/>',
  practice: '<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 6l3 3"/>',
  review: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9"/><path d="M10 13h4"/>',
  chalkboard: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M7 9h6M7 12h4"/>',
  inbox: '<path d="M4 13l2-8h12l2 8v6H4z"/><path d="M4 13h5l1 2h4l1-2h5"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5 3 3 0 0 0 2 4 3 3 0 0 0 5 2V5a2 2 0 0 0-3-1z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5 3 3 0 0 1-2 4 3 3 0 0 1-5 2V5a2 2 0 0 1 3-1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.8.6-1.5 1.1-1.5 2"/><path d="M12 17h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  redo: '<path d="M20 11a8 8 0 0 0-14-5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14 5l2-2"/><path d="M20 20v-4h-4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
  micOff: '<path d="M3 3l18 18"/><path d="M9 9v2a3 3 0 0 0 5 2"/><path d="M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.5 5.3"/><path d="M19 11a7 7 0 0 1-.6 2.8"/><path d="M12 18v3"/>',
  video: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="M15 10.5l6-3.5v10l-6-3.5"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>',
  flip: '<path d="M12 3v18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  quote: '<path d="M9 11H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4"/><path d="M19 11h-3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-6 1-9z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14 5l2-2"/><path d="M20 20v-4h-4"/>',
  message: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M8.5 13.5L7 22l5-3 5 3-1.5-8.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  camera: '<path d="M4 7h3l2-2h6l2 2h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4V4h11v1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  star: '<path d="M12 3l2.7 5.6 6.3.9-4.5 4.3 1 6.2-5.5-3-5.5 3 1-6.2L3 9.5l6.3-.9z"/>',
  fileText: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  lightbulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.8 1 1.5 1 2.5h6c0-1 .3-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
  rocket: '<path d="M5 15c-1 2-1 4-1 5 1 0 3 0 5-1"/><path d="M9 15l-3-3c1-5 5-9 12-9 0 7-4 11-9 12z"/><circle cx="14" cy="9" r="1.6"/><path d="M9 15l3 3"/>',
  bookOpen: '<path d="M2 5h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z"/><path d="M22 5h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2" y="14" width="5" height="7" rx="2"/><rect x="17" y="14" width="5" height="7" rx="2"/>',
};

/** 生成一个描边图标 SVG */
export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.info}</svg>`;
}

/** HTML 转义 */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ------------------------------ 时间 ------------------------------
export function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fmtDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  const base = sameYear ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${base} ${hm}`;
}

export function relTime(ts) {
  const diff = Date.now() - ts;
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  if (diff < 2 * 86400e3) return '昨天';
  if (diff < 7 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`;
  return `${new Date(ts).getMonth() + 1}月${new Date(ts).getDate()}日`;
}

export function dueText(ts) {
  const diff = ts - Date.now();
  if (diff <= 0) return '现在';
  if (diff < 3600e3) return `${Math.max(1, Math.round(diff / 60e3))} 分钟后`;
  if (diff < 86400e3) return `${Math.round(diff / 3600e3)} 小时后`;
  return `${Math.round(diff / 86400e3)} 天后`;
}

// ------------------------------ 提示 & 弹窗 ------------------------------
export function toast(msg, kind = 'ok', ms = 3200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${kind === 'err' ? 'err' : ''}`;
  el.innerHTML = `${icon(kind === 'err' ? 'alert' : 'check')}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 280);
  }, ms);
}

export function modal({ title = '', body = '', wide = false, onClose = null } = {}) {
  const root = document.getElementById('modal-root');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3 class="modal-title">${title}</h3>
        <button class="modal-x" type="button" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
    </div>`;
  const close = () => {
    mask.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
  mask.querySelector('.modal-x').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  root.appendChild(mask);
  return { el: mask.querySelector('.modal'), body: mask.querySelector('.modal-body'), close };
}

export function confirmDialog({ title = '确认', message = '', okText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `
        <p style="margin:0 0 18px;color:var(--ink-2);line-height:1.75;font-size:14.5px">${message}</p>
        <div style="display:flex;justify-content:flex-end;gap:10px">
          <button class="btn" data-act="cancel" type="button">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'accent' : 'primary'}" data-act="ok" type="button">${esc(okText)}</button>
        </div>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.body.querySelector('[data-act="cancel"]').addEventListener('click', () => { done = true; m.close(); resolve(false); });
    m.body.querySelector('[data-act="ok"]').addEventListener('click', () => { done = true; m.close(); resolve(true); });
  });
}

/** 环形进度，返回 SVG 字符串 */
export function ring(pct, { size = 84, stroke = 7, color = null, numClass = '', cap = '' } = {}) {
  const v = clamp(Number(pct) || 0, 0, 100);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const col = color || (v >= 80 ? 'var(--jade)' : v >= 55 ? 'var(--amber)' : v > 0 ? 'var(--accent)' : 'var(--line-2)');
  const fs = Math.round(size * 0.3);
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex:none;display:block">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--paper-3)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="${stroke}"
        stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - v / 100)).toFixed(1)}"
        transform="rotate(-90 ${size / 2} ${size / 2})"/>
      <text x="50%" y="${cap ? '48%' : '50%'}" dominant-baseline="central" text-anchor="middle"
        class="${numClass}" style="font-family:var(--serif);font-weight:700;font-size:${fs}px;fill:var(--ink)">${Math.round(v)}</text>
      ${cap ? `<text x="50%" y="68%" dominant-baseline="central" text-anchor="middle" style="font-family:var(--mono);font-size:${Math.max(8, Math.round(size * 0.1))}px;fill:var(--muted)">${esc(cap)}</text>` : ''}
    </svg>`;
}

/** 用浏览器朗读一段文字（可选功能，失败静默） */
export function speak(text) {
  try {
    if (!('speechSynthesis' in window) || !text) return false;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
    return true;
  } catch { return false; }
}


/** MediaRecorder 产出的 webm 常常没有时长元数据（duration = Infinity）。
 *  这里让浏览器跳到极远处再跳回来，触发它补算真实时长；失败也不影响播放。 */
export function fixVideoDuration(v) {
  if (!v) return;
  let done = false;
  const tryFix = () => {
    if (done || !v) return;
    if (v.duration === Infinity) {
      try {
        v.currentTime = 1e101;
        const back = () => {
          v.removeEventListener('timeupdate', back);
          try { v.currentTime = 0; } catch { /* ignore */ }
          done = true;
        };
        v.addEventListener('timeupdate', back);
        setTimeout(() => { if (!done) { try { v.currentTime = 0; } catch { /* ignore */ } done = true; } }, 2000);
      } catch { done = true; }
    } else if (Number.isFinite(v.duration) && v.duration > 0) {
      done = true;
    }
  };
  v.addEventListener('loadedmetadata', tryFix);
  v.addEventListener('durationchange', tryFix);
  v.addEventListener('loadeddata', tryFix);
  setTimeout(tryFix, 150);
  setTimeout(tryFix, 600);
}

export function download(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } finally { ta.remove(); }
  return Promise.resolve();
}

/** 把一段较长文字按句子切短，避免卡片过长 */
export function snip(s, n = 110) {
  s = String(s || '').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// ------------------------------ 领域常量 ------------------------------
export const PERSONAS = {
  peer: { name: '认真的同学', short: '同学', desc: '基础不错，会顺着你的话追问细节' },
  novice: { name: '零基础小白', short: '小白', desc: '听不懂术语，需要你举例子、说人话' },
  skeptic: { name: '爱抬杠的辩手', short: '辩手', desc: '总爱问“为什么成立、反过来行不行、有没有反例”' },
};

export const INTENSITIES = {
  gentle: { name: '轻轻问', short: '轻轻问', desc: '2 个追问，评分偏宽，先建立信心' },
  medium: { name: '适中', short: '适中', desc: '3 个追问，标准严格，该指出的都会指出' },
  hard: { name: '追着问', short: '追着问', desc: '4 个追问，专挑边界、反例和“为什么不能反过来”' },
};

export const SUBJECTS = ['数学', '物理', '计算机', '智能优化', '其他'];

export const SCORE_DIMS = [
  { key: 'accuracy', name: '准确性', tip: '有没有说错、说漏前提' },
  { key: 'clarity', name: '清晰度', tip: '外行能不能一次听懂' },
  { key: 'logic', name: '逻辑链', tip: '因果、推导是否一步步接得上' },
  { key: 'examples', name: '例子与类比', tip: '有没有把抽象的东西落地' },
  { key: 'completeness', name: '完整性', tip: '定义、条件、结论、边界是否齐全' },
];

// 演示：一段“讲热力学第二定律”的模拟转写（离线也能走完整个体验）
export const DEMO_TRANSCRIPT = `今天我来讲一下热力学第二定律。简单说就是，热量不能自发地从低温物体传到高温物体，而不引起其他变化。克劳修斯是这么说的，开尔文是说不可能从单一热源吸热全部拿来对外做功，而不产生其他影响。

为什么它很重要呢？因为它告诉我们，自然界里和热有关的过程是有方向的。比如说，一杯热水放在桌子上会变凉，但一杯凉水不会自己变热。再比如，气体自由膨胀会充满整个容器，但不会自己缩回一半去。

这个定律还有一个说法叫熵增原理，就是孤立系统的熵总是增加的。熵可以理解成混乱的程度。所以宇宙最终会走向热寂，一切温度都相同，就再也没有能用来做功的能量了。

我觉得它和第一定律的区别是，第一定律说能量守恒，第二定律说能量的品质会下降。所以第二定律其实是给第一定律加了一个方向。做完功以后有一部分能量变成了热，就再也收不回来了，这就是为什么永动机造不出来。

大概就是这样。`;

export const DEMO_FEEDBACK = {
  verdict: '你把“方向性”这条主线讲清楚了，但“熵”和“可逆”都只停在口号上，经不起一个较真的学生追问。',
  praise: '“第一定律管能量守恒，第二定律管能量的品质会下降”——这句话很准，是你自己的理解，不是背出来的。',
  scores: { accuracy: 82, clarity: 84, logic: 76, examples: 80, completeness: 64 },
  understood: [
    '热力学第二定律的核心是“方向性”：热水会变凉、凉水不会自发变热，气体自由膨胀不会自己缩回去。',
    '克劳修斯表述和开尔文表述你都点到了，而且知道它们在说同一件事的不同侧面。',
    '你能把第一定律和第二定律放在一起比较：一个管守恒，一个管品质下降，这个框架是对的。',
  ],
  gaps: [
    { quote: '熵可以理解成混乱的程度', issue: '“混乱程度”只是科普说法，碰到“为什么可逆过程熵变是零”“为什么熵是状态量”就接不住了。', fix: '补一句更准确的说法：熵是描述系统微观状态数多少的物理量（玻尔兹曼 S = k ln Ω），熵增意味着系统从少数状态走向更多状态。' },
    { quote: '宇宙最终会走向热寂，一切温度都相同', issue: '直接跳到了宇宙尺度，中间缺了“孤立系统”这个前提，也没说“可逆过程”和“不可逆过程”的区别。', fix: '先把适用条件说清楚：熵增原理只对孤立系统成立；可逆过程熵不变，不可逆过程熵增加；然后再举宇宙的例子。' },
    { quote: '克劳修斯是这么说的，开尔文是说不可能从单一热源吸热全部拿来对外做功', issue: '两种表述都少了“而不引起其他变化”这个关键限定，去掉它两种说法都不成立。', fix: '把限定条件补完整，并顺带说明等价性：违反克劳修斯表述就一定违反开尔文表述。' },
  ],
  errors: [
    { quote: '热量不能自发地从低温物体传到高温物体', problem: '漏掉了“而不引起其他变化”。冰箱就是把热量从低温搬到高温，只是消耗了电能。', correct: '热量不能自发地从低温物体传到高温物体，而不引起其他变化。（关键词：自发、不引起其他变化）' },
    { quote: '第二定律说能量的品质会下降', problem: '“品质下降”是工程上的说法，不是定律本身；而且它只在孤立系统的自发过程中成立。', correct: '更严谨的说法是：孤立系统中的自发过程总是朝熵增加的方向进行，能量总量不变，但可用来做功的部分减少了。' },
  ],
  questions: [
    { q: '你说热量不能自发从低温传到高温，那我家冰箱是怎么把里面的热量“搬”到外面更热的房间里的？这不违反第二定律吗？', why: '想确认你是否真的理解“自发”和“不引起其他变化”这两个限定。', answer: '不违反。冰箱需要消耗电能（外界做功）才能把热量从低温（箱内）搬到高温（箱外），这属于“引起了其他变化”，不是自发的。克劳修斯表述限制的正是“不引起其他变化”的情况。', level: '基础' },
    { q: '可逆过程熵变是零，那是不是说明可逆过程里什么都没有发生？', why: '检查你对“熵是状态量”和“可逆”的理解，防止把“熵不变”误解成“没有变化”。', answer: '不是。可逆过程中系统不断在变化（比如等温可逆膨胀），只是系统与热源之间交换的热量刚好让总熵不变。熵是状态量，只取决于初末状态；可逆过程中 ΔS = 0，指的是系统加环境的总熵变为零，或者说过程在每一步都保持平衡、没有耗散。', level: '进阶' },
    { q: '如果宇宙最后真的热寂了，那是不是说能量就消失了？', why: '想看看你会不会把“能量的品质下降”和“能量消失”混在一起。', answer: '能量没有消失，总能量仍然守恒（第一定律）。热寂的意思是温度处处相同，不再有温差，也就没有“可以自发做功”的部分了，但能量总量还在，只是“不好用了”。', level: '基础' },
  ],
  next: [
    '把克劳修斯表述和开尔文表述的完整说法（含“而不引起其他变化”）各背一遍，并说出它们为什么等价。',
    '用“微观状态数”重新解释一遍熵，不要再用“混乱程度”四个字一笔带过。',
    '补上熵增原理的前提：孤立系统；分清可逆过程（ΔS = 0）与不可逆过程（ΔS > 0）。',
    '举一个“冰箱/空调”的例子说明：不是不能从低温传向高温，而是不能自发放热。',
  ],
  nextTopic: '下一轮只讲一件事：为什么熵增和“可逆/不可逆”是同一枚硬币的两面，用一个具体过程把 ΔS 算出来。',
};

export function demoQuiz(topic = '热力学第二定律') {
  return [
    { id: 'dq1', type: 'choice', stem: '下列关于热力学第二定律克劳修斯表述的说法，正确的是：', options: [
      '热量绝对不可能从低温物体传到高温物体',
      '热量不能自发地从低温物体传到高温物体，而不引起其他变化',
      '热量只能从高温物体传到低温物体',
      '只要不消耗能量，热量就能从低温物体传到高温物体',
    ], answer: 1, explanation: '克劳修斯表述的两个关键词缺一不可：“自发”和“而不引起其他变化”。电冰箱消耗电能把热量从低温搬向高温，并不违反。', tag: '概念', points: 20 },
    { id: 'dq2', type: 'choice', stem: '关于孤立系统中的熵，下列说法正确的是：', options: [
      '任何过程中熵都一定增加',
      '可逆过程熵不变，不可逆过程熵增加',
      '熵减小的过程一定不存在',
      '熵只与温度有关',
    ], answer: 1, explanation: '熵增原理：孤立系统中 ΔS ≥ 0，可逆过程取等号，不可逆过程 ΔS > 0。', tag: '概念', points: 20 },
    { id: 'dq3', type: 'short', stem: '为什么第二类永动机不可能造成？请用第二定律说明。', answer: '第二类永动机试图从单一热源吸热全部用来对外做功而不产生其他影响，这直接违反开尔文表述；其根本原因是能量在转化过程中品质会下降，必然有一部分以热的形式耗散到低温热源，不可能全部转化为有用功。', keyPoints: ['违反开尔文表述', '单一热源、效率 100%', '能量品质下降 / 必然有耗散'], tag: '简答', points: 30 },
    { id: 'dq4', type: 'short', stem: '“一杯热水放在桌上变凉”是熵增还是熵减？请分别从水和环境的角度说明。', answer: '对水（系统）来说温度降低、熵减小；但热量流入周围空气（环境），环境的熵增加，且增加量大于水的熵减少量。水加环境（孤立系统）的总熵增加，过程不可逆。', keyPoints: ['系统熵减小', '环境熵增加更多', '总熵增加'], tag: '简答', points: 30 },
  ];
}
