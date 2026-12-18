// 讲回去 TalkBack · 动效层（motion.js）
// 思路来自 anime.js 的时间线/交错/拆字/乱码解码/滚动触发，
// 以及 Aceternity、ReactBits 的极光背景、聚光卡片、Bento、边框光束、倾斜卡与点击火花；
// 全部用零依赖原生实现，离线可用，并尊重 prefers-reduced-motion。

const REDUCE_Q = '(prefers-reduced-motion: reduce)';
const FINE_Q = '(hover: hover) and (pointer: fine)';
let observers = [];
let booted = false;

const reduced = () => window.matchMedia(REDUCE_Q).matches;
const finePointer = () => window.matchMedia(FINE_Q).matches;

/* ---------------- 背景：极光 + 网格 + 鼠标光晕 ---------------- */
export function initBackdrop() {
  if (booted) return;
  booted = true;
  const bg = document.createElement('div');
  bg.className = 'fx-bg';
  bg.setAttribute('aria-hidden', 'true');
  bg.innerHTML = '<i class="fx-aurora a"></i><i class="fx-aurora b"></i><i class="fx-aurora c"></i><i class="fx-grid"></i><i class="fx-cursor"></i>';
  document.body.prepend(bg);

  if (!reduced() && finePointer()) {
    let raf = 0;
    let tx = window.innerWidth * 0.5;
    let ty = window.innerHeight * 0.28;
    window.addEventListener('pointermove', (e) => {
      tx = e.clientX;
      ty = e.clientY;
      document.documentElement.classList.add('fx-has-pointer');
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        bg.style.setProperty('--gx', `${tx}px`);
        bg.style.setProperty('--gy', `${ty}px`);
      });
    }, { passive: true });
  }

  // 侧栏品牌字标：入场时做一次乱码解码
  const brandEn = document.querySelector('.brand-en');
  if (brandEn) scrambleText(brandEn, 760);
}

/* ---------------- 点击火花（ReactBits · Click Spark） ---------------- */
export function initSparks() {
  if (initSparks.done) return;
  initSparks.done = true;
  const SEED = ['#d44a2c', '#ef8a5e', '#e7b566', '#1b7a5c', '#f3e6cc'];
  document.addEventListener('pointerdown', (e) => {
    if (reduced()) return;
    const btn = e.target.closest && e.target.closest('.btn.accent, .btn.primary, .grade-btn');
    if (!btn || btn.disabled) return;
    const host = document.createElement('div');
    host.className = 'fx-spark';
    host.setAttribute('aria-hidden', 'true');
    host.style.left = `${e.clientX}px`;
    host.style.top = `${e.clientY}px`;
    for (let i = 0; i < 8; i++) {
      const s = document.createElement('i');
      const ang = (Math.PI * 2 * i) / 8 + Math.random() * 0.6;
      const dist = 20 + Math.random() * 26;
      s.style.setProperty('--dx', `${(Math.cos(ang) * dist).toFixed(1)}px`);
      s.style.setProperty('--dy', `${(Math.sin(ang) * dist).toFixed(1)}px`);
      s.style.background = SEED[i % SEED.length];
      host.appendChild(s);
    }
    document.body.appendChild(host);
    setTimeout(() => host.remove(), 620);
  }, { passive: true });
}

/* ---------------- 拆字（anime.js · SplitText 的极简版） ---------------- */
function splitChars(el) {
  if (!el || el.dataset.fxSplit || reduced()) return;
  // 标题里如果混着标签/按钮，就只做淡入，不拆字
  if (el.querySelector('input, button, .tag, small, svg, img')) {
    el.classList.add('fx-fade');
    requestAnimationFrame(() => el.classList.add('is-in'));
    return;
  }
  const label = el.textContent.replace(/\s+/g, ' ').trim();
  if (!label) return;
  const source = Array.from(el.childNodes);
  const inners = [];
  const frag = document.createDocumentFragment();
  const convert = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const box = document.createDocumentFragment();
      for (const ch of Array.from(node.nodeValue || '')) {
        if (/\s/.test(ch)) { box.appendChild(document.createTextNode(ch)); continue; }
        const outer = document.createElement('span');
        outer.className = 'm-char';
        outer.setAttribute('aria-hidden', 'true');
        const inner = document.createElement('span');
        inner.className = 'm-char-in';
        inner.textContent = ch;
        outer.appendChild(inner);
        inners.push(inner);
        box.appendChild(outer);
      }
      return box;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName === 'BR') return node.cloneNode(true);
      const clone = node.cloneNode(false);
      for (const kid of Array.from(node.childNodes)) {
        const part = convert(kid);
        if (part) clone.appendChild(part);
      }
      return clone;
    }
    return null;
  };
  for (const kid of source) {
    const part = convert(kid);
    if (part) frag.appendChild(part);
  }
  el.textContent = '';
  el.appendChild(frag);
  el.setAttribute('aria-label', label);
  el.dataset.fxSplit = '1';
  el.classList.add('fx-split');
  inners.forEach((c, i) => c.style.setProperty('--d', `${Math.min(i * 42, 760)}ms`));
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('fx-split-in')));
}

/* ---------------- 乱码解码（anime.js · Text Scramble） ---------------- */
function scrambleText(el, duration = 820) {
  if (!el || el.dataset.fxScrambled || reduced()) return;
  const finalText = el.textContent;
  if (!finalText.trim()) return;
  el.dataset.fxScrambled = '1';
  el.setAttribute('aria-label', finalText);
  el.classList.add('fx-scramble');
  const GLYPHS = '░▒▓█<>/#@*+=-01';
  const total = Math.max(14, Math.round(duration / 36));
  let frame = 0;
  const tick = () => {
    frame += 1;
    const p = Math.min(1, frame / total);
    const reveal = Math.floor(p * finalText.length);
    let out = '';
    for (let i = 0; i < finalText.length; i++) {
      const ch = finalText[i];
      if (/\s/.test(ch)) out += ch;
      else if (i < reveal) out += ch;
      else out += GLYPHS[(Math.random() * GLYPHS.length) | 0];
    }
    el.textContent = out;
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = finalText;
  };
  requestAnimationFrame(tick);
}

/* ---------------- 滚动进场（anime.js · Scroll Observer） ---------------- */
const REVEAL_SEL = [
  '.sec-head', '.composer', '.step', '.unit-row', '.kp-card', '.mem-card',
  '.panel', '.stat', '.heat-card', '.trend-card', '.ana-card', '.mem3-card',
  '.settings-card', '.logs-card', '.sum-card', '.mp-card', '.list-card',
  '.flash-wrap', '.quiz-card', '.practice-setup', '.plan-card', '.result-hero',
  '.rev-q', '.kp-change', '.retest-card', '.next-list', '.callout', '.report-row',
  '.verdict-card', '.class-shell', '.stage', '.cue-card', '.side-card',
  '.analyze-card',
].join(', ');

function setupReveal(root) {
  if (reduced()) return;
  const els = Array.from(root.querySelectorAll(REVEAL_SEL));
  if (!els.length) return;
  els.forEach((el) => el.classList.add('fx-reveal'));
  const vh = window.innerHeight || 800;
  const first = [];
  const rest = [];
  els.forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top < vh * 0.96 && r.bottom > 0) first.push(el);
    else rest.push(el);
  });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    first.forEach((el, i) => {
      el.style.setProperty('--rev-d', `${Math.min(i * 55, 340)}ms`);
      el.classList.add('is-in');
    });
  }));
  if (!rest.length) return;
  const io = new IntersectionObserver((entries) => {
    const hits = entries.filter((e) => e.isIntersecting);
    if (!hits.length) return;
    hits.forEach((en, i) => {
      en.target.style.setProperty('--rev-d', `${Math.min(i * 60, 240)}ms`);
      en.target.classList.add('is-in');
      io.unobserve(en.target);
    });
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });
  rest.forEach((el) => io.observe(el));
  observers.push(io);
}

/* ---------------- 聚光卡片（Aceternity / ReactBits · Spotlight Card） ---------------- */
const SPOT_SEL = [
  '.card', '.step', '.unit-row', '.quiz-card', '.composer', '.result-hero',
  '.flash-face', '.rev-q', '.kp-change', '.retest-card', '.next-list', '.callout',
  '.kp-card', '.mem-card', '.sum-card', '.list-card', '.panel', '.mp-card',
  '.plan-card', '.practice-setup', '.report-row', '.verdict-card', '.stage',
  '.cue-card', '.side-card', '.class-shell', '.class-empty',
].join(', ');

function setupSpotlight(root) {
  if (reduced() || !finePointer()) return;
  root.querySelectorAll(SPOT_SEL).forEach((el) => {
    if (el.dataset.fxSpot) return;
    el.dataset.fxSpot = '1';
    el.classList.add('fx-spot');
    const light = document.createElement('span');
    light.className = 'fx-spot-light';
    light.setAttribute('aria-hidden', 'true');
    el.prepend(light);
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      light.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
      light.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
      light.style.opacity = '1';
    }, { passive: true });
    el.addEventListener('pointerleave', () => { light.style.opacity = '0'; }, { passive: true });
  });
}

/* ---------------- 磁吸按钮（ReactBits · Magnetic） ---------------- */
function setupMagnetic(root) {
  if (reduced() || !finePointer()) return;
  root.querySelectorAll('.btn.accent, .btn.primary, .chip').forEach((el) => {
    if (el.dataset.fxMag) return;
    el.dataset.fxMag = '1';
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      el.style.translate = `${(dx * 2.6).toFixed(2)}px ${(dy * 2.2).toFixed(2)}px`;
    }, { passive: true });
    el.addEventListener('pointerleave', () => { el.style.translate = ''; }, { passive: true });
  });
}

/* ---------------- 倾斜卡片（ReactBits · Tilted Card，用在统计卡） ---------------- */
function setupTilt(root) {
  if (reduced() || !finePointer()) return;
  root.querySelectorAll('.stat').forEach((el) => {
    if (el.dataset.fxTilt) return;
    el.dataset.fxTilt = '1';
    el.classList.add('fx-tilt');
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(900px) rotateX(${(-py * 5).toFixed(2)}deg) rotateY(${(px * 6).toFixed(2)}deg) translateY(-3px)`;
    }, { passive: true });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; }, { passive: true });
  });
}

/* ---------------- 数字滚动（ReactBits · Count Up） ---------------- */
function setupCount(root) {
  if (reduced()) return;
  root.querySelectorAll('.stat-num, .sum-num').forEach((el) => {
    const node = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && /\d/.test(n.nodeValue || ''));
    if (!node) return;
    const m = (node.nodeValue || '').match(/^(\s*)(\d+)(.*)$/);
    if (!m) return;
    const target = Number(m[2]);
    if (!target || target > 100000) return;
    const pre = m[1];
    const post = m[3];
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      const dur = 850;
      const t0 = performance.now();
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 4);
        node.nodeValue = pre + Math.round(target * eased) + post;
        if (p < 1) requestAnimationFrame(step);
        else node.nodeValue = pre + target + post;
      };
      requestAnimationFrame(step);
    };
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        io.disconnect();
        run();
      }
    }, { threshold: 0.35 });
    io.observe(el);
    observers.push(io);
  });
}

/* ---------------- 首页装饰：费曼闭环轨道 + 滚动字带 ---------------- */
const ORBIT_SVG = `
<svg viewBox="-26 -22 412 412" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="orbStroke" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#d44a2c"/>
      <stop offset=".55" stop-color="#c7a25a"/>
      <stop offset="1" stop-color="#1b7a5c"/>
    </linearGradient>
    <radialGradient id="orbCore" cx=".35" cy=".28" r=".9">
      <stop offset="0" stop-color="#2b3447"/>
      <stop offset="1" stop-color="#10151f"/>
    </radialGradient>
  </defs>
  <circle cx="180" cy="180" r="152" stroke="var(--line-2)" stroke-width="1" stroke-dasharray="2 7" opacity=".75"/>
  <circle cx="180" cy="180" r="116" stroke="var(--line)" stroke-width="1"/>
  <circle cx="180" cy="180" r="76" stroke="var(--line-2)" stroke-width="1" stroke-dasharray="1 6"/>
  <g class="orb-spin slow">
    <circle cx="180" cy="180" r="152" stroke="url(#orbStroke)" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="150 805"/>
    <circle cx="180" cy="28" r="5.5" fill="#d44a2c"/>
    <circle cx="180" cy="28" r="12" fill="#d44a2c" opacity=".16"/>
  </g>
  <g class="orb-spin rev">
    <circle cx="180" cy="180" r="116" stroke="var(--accent)" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="46 683" opacity=".8"/>
    <circle cx="180" cy="64" r="4" fill="#c7a25a"/>
  </g>
  <g class="orb-spin fast">
    <circle cx="180" cy="180" r="76" stroke="var(--jade)" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="120 358" opacity=".55"/>
    <circle cx="180" cy="104" r="3.4" fill="#1b7a5c"/>
  </g>
  <circle cx="180" cy="180" r="40" fill="url(#orbCore)"/>
  <circle cx="180" cy="180" r="40" stroke="rgba(255,255,255,.18)" stroke-width="1"/>
  <text x="180" y="190" text-anchor="middle" class="orb-glyph">讲</text>
  <g class="orb-labels" font-size="11" fill="var(--ink-2)" font-family="var(--sans)" letter-spacing="2">
    <text x="180" y="-4" text-anchor="middle">上课</text>
    <text x="392" y="184" text-anchor="middle">写题</text>
    <text x="180" y="386" text-anchor="middle">讲回去</text>
    <text x="-32" y="184" text-anchor="middle">复习</text>
  </g>
  <g class="orb-label-dots">
    <circle cx="180" cy="14" r="2.4" fill="#d44a2c"/>
    <circle cx="378" cy="180" r="2.4" fill="#1b7a5c"/>
    <circle cx="180" cy="368" r="2.4" fill="#c7a25a"/>
    <circle cx="-18" cy="180" r="2.4" fill="#4e5b74"/>
  </g>
</svg>`;

function decorateHero(root) {
  const hero = root.querySelector('.hero');
  if (!hero) return;
  if (!hero.querySelector('.hero-orbit')) {
    const orbit = document.createElement('div');
    orbit.className = 'hero-orbit';
    orbit.setAttribute('aria-hidden', 'true');
    orbit.innerHTML = ORBIT_SVG;
    hero.appendChild(orbit);
  }
  if (!hero.querySelector('.hero-marquee')) {
    const items = ['讲明白了才算学会', 'FEYNMAN LOOP', '① 上课', '② 写题', '③ 讲回去', '④ 复习', '以教为学', '主动回忆', '间隔重复'];
    const track = items.map((t) => `<span>${t}</span><i></i>`).join('');
    const mq = document.createElement('div');
    mq.className = 'hero-marquee';
    mq.setAttribute('aria-hidden', 'true');
    mq.innerHTML = `<div class="mq-track">${track}${track}</div>`;
    hero.appendChild(mq);
  }
}

/* ---------------- 每次渲染后的统一入口 ---------------- */
export function initMotion(root) {
  if (!root) return;
  observers.forEach((o) => { try { o.disconnect(); } catch (e) { /* noop */ } });
  observers = [];

  decorateHero(root);
  const hero = root.querySelector('.hero');
  if (hero) {
    scrambleText(hero.querySelector('.eyebrow'), 820);
    splitChars(hero.querySelector('.hero-title'));
  }
  root.querySelectorAll('.page-title, .unit-topic').forEach((el) => splitChars(el));

  setupReveal(root);
  setupSpotlight(root);
  setupMagnetic(root);
  setupTilt(root);
  setupCount(root);
}
