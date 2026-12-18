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

  // v2.4 · 侧栏接近感应（Rare UI · Proximity）：指针靠近哪一项，哪一项就轻轻抬头
  const rail = document.querySelector('.rail');
  if (rail && finePointer() && !reduced()) {
    let raf = 0;
    let py = 0;
    const mobile = window.matchMedia('(max-width: 780px)');
    const paint = () => {
      raf = 0;
      if (mobile.matches) return;
      rail.querySelectorAll('.nav-item').forEach((el) => {
        const r = el.getBoundingClientRect();
        const d = Math.abs(py - (r.top + r.height / 2));
        const k = Math.max(0, 1 - d / 150);
        el.style.setProperty('--prox', (k * k * (3 - 2 * k)).toFixed(3));
      });
    };
    rail.addEventListener('pointermove', (e) => {
      py = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
    }, { passive: true });
    rail.addEventListener('pointerleave', () => {
      rail.querySelectorAll('.nav-item').forEach((el) => el.style.setProperty('--prox', '0'));
    }, { passive: true });
  }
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

/* ---------------- 数字滚轮（Rare UI · Animated Counter） ----------------
   把 0–9 十个数竖着叠进一个 1em 高的遮罩窗口里，滚到目标数字再落定；
   遮罩上下各留 22% 的空气，静止的数字看起来仍是实心的。 */
function makeOdoDigit(digit, idx) {
  const odo = document.createElement('span');
  odo.className = 'odo';
  odo.setAttribute('aria-hidden', 'true');
  const track = document.createElement('span');
  track.className = 'odo-track';
  track.style.setProperty('--n', String(digit));
  track.style.setProperty('--d', `${Math.min(idx * 85, 560)}ms`);
  for (let n = 0; n <= 9; n++) {
    const cell = document.createElement('i');
    cell.textContent = String(n);
    track.appendChild(cell);
  }
  odo.appendChild(track);
  return odo;
}

function buildOdometer(el) {
  if (el.dataset.odoBuilt || !/\d/.test(el.textContent || '')) return;
  el.dataset.odoLabel = (el.textContent || '').replace(/\s+/g, ' ').trim();
  let idx = 0;
  const walk = (node) => {
    Array.from(node.childNodes).forEach((kid) => {
      if (kid.nodeType === Node.TEXT_NODE) {
        const val = kid.nodeValue || '';
        if (!/\d/.test(val)) return;
        const frag = document.createDocumentFragment();
        val.split(/(\d+)/).forEach((part) => {
          if (!part) return;
          if (/^\d+$/.test(part)) {
            for (const ch of part) frag.appendChild(makeOdoDigit(Number(ch), idx++));
          } else {
            frag.appendChild(document.createTextNode(part));
          }
        });
        node.replaceChild(frag, kid);
      } else if (kid.nodeType === Node.ELEMENT_NODE && !kid.classList.contains('odo')) {
        walk(kid);
      }
    });
  };
  walk(el);
  if (!idx) { delete el.dataset.odoLabel; return; }
  el.dataset.odoBuilt = '1';
  el.setAttribute('aria-label', el.dataset.odoLabel);
}

function setupCount(root) {
  if (reduced()) return;
  root.querySelectorAll('.stat-num, .sum-num').forEach((el) => {
    buildOdometer(el);
    if (!el.dataset.odoBuilt || el.dataset.odoArmed) return;
    el.dataset.odoArmed = '1';
    const roll = () => el.querySelectorAll('.odo-track').forEach((t) => t.classList.add('is-rolling'));
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    if (r.top < vh * 0.96 && r.bottom > 0) {
      requestAnimationFrame(() => requestAnimationFrame(roll));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        roll();
        io.disconnect();
      }
    }, { threshold: 0.3 });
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

/* ==========================================================================
   v2.4 · 稀有交互层（Rare UI 抄作业，零依赖原生重写）
   ========================================================================== */
const escHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- 分段控件果冻滑块（Rare UI · Gooey Nav 的果冻感） ---------------- */
function setupSegJelly(root) {
  root.querySelectorAll('.seg').forEach((seg) => {
    if (seg.dataset.fxJelly) return;
    seg.dataset.fxJelly = '1';
    seg.classList.add('fx-jelly');
    const blob = document.createElement('span');
    blob.className = 'seg-blob';
    blob.setAttribute('aria-hidden', 'true');
    seg.prepend(blob);
    let first = true;
    const place = (squash) => {
      const on = seg.querySelector('button.on');
      if (!on) { blob.style.opacity = '0'; return; }
      const sr = seg.getBoundingClientRect();
      const br = on.getBoundingClientRect();
      blob.style.opacity = '1';
      blob.style.left = `${(br.left - sr.left - seg.clientLeft).toFixed(2)}px`;
      blob.style.top = `${(br.top - sr.top - seg.clientTop).toFixed(2)}px`;
      blob.style.width = `${br.width.toFixed(2)}px`;
      blob.style.height = `${br.height.toFixed(2)}px`;
      if (first) {
        blob.style.transition = 'none';
        first = false;
        requestAnimationFrame(() => { blob.style.transition = ''; });
      } else if (squash && !reduced()) {
        blob.animate(
          [{ transform: 'scale(1, 1)' }, { transform: 'scale(1.09, .8)' }, { transform: 'scale(1, 1)' }],
          { duration: 460, easing: 'cubic-bezier(.22, 1.3, .36, 1)' },
        );
      }
    };
    requestAnimationFrame(() => place(false));
    const mo = new MutationObserver(() => place(true));
    mo.observe(seg, { subtree: true, attributes: true, attributeFilter: ['class'] });
    observers.push(mo);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => place(false));
      ro.observe(seg);
      observers.push(ro);
    }
  });
}

/* ---------------- 滚动进度胶囊 → 章节菜单（Rare UI · Scroll Progress） ---------------- */
let pillTeardown = null;

function cleanHeadingLabel(el, sel) {
  const node = el.querySelector(sel);
  if (!node) return '';
  const clone = node.cloneNode(true);
  clone.querySelectorAll('.count, svg, .ico, small').forEach((x) => x.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function setupScrollPill(root) {
  if (pillTeardown) { try { pillTeardown(); } catch (e) { /* noop */ } pillTeardown = null; }
  document.querySelectorAll('.fx-prog').forEach((n) => n.remove());

  const picks = [];
  root.querySelectorAll('.page-head, .hero, .composer, .sec-head').forEach((el) => {
    let label = '';
    if (el.classList.contains('hero')) label = cleanHeadingLabel(el, '.hero-title') || '开篇';
    else if (el.classList.contains('page-head')) label = cleanHeadingLabel(el, '.page-title');
    else if (el.classList.contains('composer')) label = cleanHeadingLabel(el, '.composer-head h2');
    else label = cleanHeadingLabel(el, 'h2, h3');
    if (!label) return;
    label = label.replace(/[，。,.!！?？、\s]+$/g, '').slice(0, 15);
    if (!label) return;
    if (picks.length && picks[picks.length - 1].label === label) return;
    picks.push({ el, label });
  });
  if (picks.length < 2) return;

  const wrap = document.createElement('div');
  wrap.className = 'fx-prog';
  wrap.dataset.open = '0';
  wrap.innerHTML = `
    <div class="fx-prog-surface">
      <button class="fx-prog-pill" type="button" aria-expanded="false" aria-label="页面章节导航">
        <svg class="fx-prog-ring" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" class="ring-bg"></circle>
          <circle cx="12" cy="12" r="9" class="ring-arc"></circle>
        </svg>
        <span class="fx-prog-label"></span>
      </button>
      <ul class="fx-prog-menu" aria-label="页面章节">
        ${picks.map((p, i) => `<li style="--i:${i}"><button type="button" data-prog-i="${i}"><i></i><span>${escHTML(p.label)}</span></button></li>`).join('')}
      </ul>
    </div>`;
  document.body.appendChild(wrap);

  const surface = wrap.querySelector('.fx-prog-surface');
  const pill = wrap.querySelector('.fx-prog-pill');
  const labelEl = wrap.querySelector('.fx-prog-label');
  const menu = wrap.querySelector('.fx-prog-menu');
  const arc = wrap.querySelector('.ring-arc');
  const C = 2 * Math.PI * 9;
  arc.style.strokeDasharray = `${C.toFixed(2)}`;
  arc.style.strokeDashoffset = `${C.toFixed(2)}`;

  let open = false;
  let activeIdx = -1;
  let cur = 0;
  let target = 0;
  let rafProg = 0;
  let scrollRaf = 0;

  const refreshSizes = () => {
    const w = open ? menu.offsetWidth : pill.offsetWidth;
    const h = open ? menu.offsetHeight : pill.offsetHeight;
    if (w) surface.style.setProperty('--w', `${w}px`);
    if (h) surface.style.setProperty('--h', `${h}px`);
    surface.style.setProperty('--rad', open ? '22px' : '999px');
  };

  const setOpen = (next) => {
    if (open === next) return;
    open = next;
    wrap.dataset.open = open ? '1' : '0';
    pill.setAttribute('aria-expanded', String(open));
    refreshSizes();
  };

  const getMax = () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const tick = () => {
    rafProg = 0;
    const diff = target - cur;
    if (Math.abs(diff) < 0.0015) cur = target;
    else { cur += diff * 0.16; rafProg = requestAnimationFrame(tick); }
    arc.style.strokeDashoffset = `${(C * (1 - cur)).toFixed(2)}`;
  };
  const kick = () => { if (!rafProg) rafProg = requestAnimationFrame(tick); };

  const measure = () => {
    scrollRaf = 0;
    target = Math.min(1, Math.max(0, window.scrollY / getMax()));
    kick();
    const anchor = window.innerHeight * 0.36;
    let idx = 0;
    for (let i = 0; i < picks.length; i++) {
      if (picks[i].el.getBoundingClientRect().top <= anchor) idx = i;
    }
    if (target > 0.992) idx = picks.length - 1;
    if (idx !== activeIdx) {
      activeIdx = idx;
      labelEl.textContent = picks[idx].label;
      labelEl.classList.remove('is-swap');
      void labelEl.offsetWidth;
      labelEl.classList.add('is-swap');
      menu.querySelectorAll('button').forEach((b, i) => {
        b.classList.toggle('is-on', i === idx);
        if (i === idx) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
    }
  };
  const onScroll = () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(measure); };

  pill.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!open); });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-prog-i]');
    if (!b) return;
    const p = picks[Number(b.dataset.progI)];
    setOpen(false);
    activeIdx = -1;
    p.el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    setTimeout(measure, 80);
  });
  const onDocDown = (e) => { if (open && !wrap.contains(e.target)) setOpen(false); };
  const onKey = (e) => { if (e.key === 'Escape' && open) setOpen(false); };
  document.addEventListener('pointerdown', onDocDown);
  document.addEventListener('keydown', onKey);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => refreshSizes());
    ro.observe(pill);
    ro.observe(menu);
  }
  refreshSizes();
  measure();
  cur = target;
  kick();

  pillTeardown = () => {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    document.removeEventListener('pointerdown', onDocDown);
    document.removeEventListener('keydown', onKey);
    if (ro) ro.disconnect();
    if (rafProg) cancelAnimationFrame(rafProg);
    if (scrollRaf) cancelAnimationFrame(scrollRaf);
    wrap.remove();
  };
}

/* ---------------- 文件夹空状态（Rare UI · Folder Component） ---------------- */
const FOLDER_FLAP = 'M0 25C0 11.1929 11.1929 0 25 0H136.084C143.044 0 149.689 2.90139 154.42 8.00608L178.08 33.5343C182.811 38.639 189.456 41.5404 196.416 41.5404H296C309.807 41.5404 321 52.7333 321 66.5404V216C321 229.807 309.807 241 296 241H25C11.1929 241 0 229.807 0 216V25Z';

function setupFolders(root) {
  root.querySelectorAll('[data-fx-folder]').forEach((host) => {
    if (host.dataset.fxBuilt) return;
    host.dataset.fxBuilt = '1';
    const card = (cls) => `<span class="fx-folder-card ${cls}"><i></i><i></i><i></i><i></i></span>`;
    host.innerHTML = `
      <button class="fx-folder-btn" type="button" aria-label="打开报告文件夹" aria-pressed="false">
        <span class="fx-folder-back"></span>
        ${card('c1')}${card('c2')}${card('c3')}
        <svg class="fx-folder-flap" viewBox="0 0 321 241" fill="none" aria-hidden="true"><path d="${FOLDER_FLAP}"></path></svg>
      </button>`;
    const btn = host.querySelector('.fx-folder-btn');
    const toggle = (force) => {
      const next = typeof force === 'boolean' ? force : !host.classList.contains('is-open');
      host.classList.toggle('is-open', next);
      btn.setAttribute('aria-pressed', String(next));
    };
    btn.addEventListener('click', () => toggle());
    if (finePointer()) host.addEventListener('pointerleave', () => toggle(false));
  });
}

/* ---------------- 重力标题字（Rare UI · Gravity Letters） ----------------
   点朱砂印章（触屏点标题），字受重力落下、互相堆叠；再点一次回到原位。 */
function setupGravity(root) {
  const hero = root.querySelector('.hero');
  const title = hero && hero.querySelector('.hero-title');
  const seal = hero && hero.querySelector('.hero-seal');
  if (!hero || !title || !seal || seal.dataset.fxGrav) return;
  seal.dataset.fxGrav = '1';

  let fallen = false;
  let restoring = false;
  let chars = [];
  let raf = 0;
  let autoRestore = 0;
  let titleH = 0;

  const restore = () => {
    if (!fallen) return;
    fallen = false;
    restoring = true;
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(autoRestore);
    hero.classList.remove('is-fallen');
    const list = chars;
    const th = titleH;
    chars = [];
    list.forEach((c, i) => {
      c.el.style.transition = `transform .72s cubic-bezier(.16, 1, .3, 1) ${Math.min(i * 24, 250)}ms`;
      c.el.style.transform = 'translate(0px, 0px) rotate(0deg)';
    });
    setTimeout(() => {
      list.forEach(({ el }) => {
        el.classList.remove('fx-grav');
        ['position', 'left', 'top', 'width', 'height', 'margin', 'overflow', 'transition', 'transform', 'z-index'].forEach((p) => el.style.removeProperty(p));
      });
      title.style.removeProperty('height');
      titleH = th;
      restoring = false;
    }, 1060);
  };

  const fall = () => {
    if (reduced() || fallen || restoring) return;
    const inners = Array.from(title.querySelectorAll('.m-char-in'));
    if (inners.length < 2) return;
    fallen = true;
    const tr = title.getBoundingClientRect();
    titleH = tr.height;
    title.style.height = `${Math.round(tr.height)}px`;
    hero.classList.add('is-fallen');

    const W = tr.width;
    const FLOOR = tr.height + 6;
    const COL = 10;
    const cols = Math.max(1, Math.ceil(W / COL));
    const floor = new Array(cols).fill(FLOOR);
    const G = 2600;

    // 先全部量完再改绝对定位：否则前一个字脱离文档流后，后面的字会先回流、量到错位。
    // 标题里的「才算学会」包在 <em> 里（em 自己是 position:relative），
    // 所以 left/top 要按各自 offsetParent 的坐标系换算，渲染位置才和物理坐标一致。
    const spots = inners.map((inner) => {
      const outer = inner.parentElement;
      const r = outer.getBoundingClientRect();
      const op = outer.offsetParent;
      const opr = op ? op.getBoundingClientRect() : tr;
      return {
        outer,
        x: r.left - tr.left,
        y: r.top - tr.top,
        w: r.width,
        h: r.height,
        lx: r.left - opr.left,
        ly: r.top - opr.top,
      };
    });

    chars = spots.map(({ outer, x, y, w, h, lx, ly }) => {
      outer.classList.add('fx-grav');
      outer.style.position = 'absolute';
      outer.style.left = `${lx.toFixed(1)}px`;
      outer.style.top = `${ly.toFixed(1)}px`;
      outer.style.width = `${w.toFixed(1)}px`;
      outer.style.height = `${h.toFixed(1)}px`;
      outer.style.margin = '0';
      outer.style.overflow = 'visible';
      return {
        el: outer, x, y, w, h, hx: x, hy: y,
        // 印章一按像震了一下：先轻轻向上弹起、带点横向散开，再被重力拉回来堆好
        vx: (Math.random() - 0.5) * 520,
        vy: -(140 + Math.random() * 380),
        a: 0,
        va: (Math.random() - 0.5) * 6,
        rest: false,
      };
    });

    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
      last = now;
      let alive = false;
      for (const c of chars) {
        if (c.rest) continue;
        alive = true;
        c.vy += G * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.a += c.va * dt;
        if (c.x < 0) { c.x = 0; c.vx = Math.abs(c.vx) * 0.4; }
        if (c.x + c.w > W) { c.x = W - c.w; c.vx = -Math.abs(c.vx) * 0.4; }
        // 只取字身「实体」部分落脚（左右各缩 16%）：相邻字的边界列就不会互相垫高、连锁堆成塔
        const inset = Math.min(c.w * 0.16, 14);
        const c0 = Math.max(0, Math.min(cols - 1, Math.floor((c.x + inset) / COL)));
        const c1 = Math.max(c0, Math.min(cols - 1, Math.floor((c.x + c.w - inset) / COL)));
        let ground = FLOOR;
        for (let k = c0; k <= c1; k++) if (floor[k] < ground) ground = floor[k];
        const bottom = c.y + c.h;
        if (bottom >= ground) {
          if (c.vy > 300) {
            c.y = ground - c.h;
            c.vy = -c.vy * 0.26;
            c.vx *= 0.55;
            c.va *= 0.5;
          } else {
            c.y = ground - c.h;
            c.a = Math.max(-15, Math.min(15, c.a));
            c.vx = 0; c.vy = 0; c.va = 0;
            c.rest = true;
            for (let k = c0; k <= c1; k++) floor[k] = Math.min(floor[k], c.y);
          }
        }
        c.el.style.transform = `translate(${(c.x - c.hx).toFixed(1)}px, ${(c.y - c.hy).toFixed(1)}px) rotate(${c.a.toFixed(1)}deg)`;
      }
      if (alive) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame((t) => { last = t; tick(t); });
    autoRestore = setTimeout(() => { if (fallen) restore(); }, 15000);
  };

  seal.addEventListener('click', (e) => {
    e.preventDefault();
    if (fallen) restore(); else fall();
  });
  title.addEventListener('click', () => {
    if (fallen) { restore(); return; }
    if (!finePointer()) fall();
  });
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
  setupSegJelly(root);
  setupScrollPill(root);
  setupFolders(root);
  setupGravity(root);
}
