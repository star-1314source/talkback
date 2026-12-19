// 讲解 PPT · 把 OpenMAIC 课堂的幻灯片接进 TalkBack
// 数据来自本地服务 /api/openmaic/classes 与 /api/openmaic/class（经 DeepTutor 学习中枢读取已同步的课堂）。
import { getUnit, updateUnit, addKeypoints, log } from './store.js';
import { icon, esc, toast, modal, fmtDate } from './util.js';

const LIST_TTL = 60e3;
const DETAIL_TTL = 120e3;
let classListCache = null;
let classListAt = 0;
const detailCache = new Map();

/** 读取可选的 OpenMAIC 课堂列表 */
export async function fetchClasses(force = false) {
  if (!force && classListCache && Date.now() - classListAt < LIST_TTL) return { ok: true, classes: classListCache };
  try {
    const r = await fetch(`/api/openmaic/classes${force ? '?force=1' : ''}`, { cache: 'no-store' });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) return { ok: false, classes: [], message: (j && j.message) || '读取不到 OpenMAIC 课堂列表。' };
    classListCache = Array.isArray(j.classes) ? j.classes : [];
    classListAt = Date.now();
    return { ok: true, classes: classListCache };
  } catch (e) {
    return { ok: false, classes: [], message: `本地服务没应：${e.message || e}` };
  }
}

/** 读取一节课堂的 PPT（每页标题 / 要点 / 讲解词 / 备注） */
export async function getClass(classId, { force = false, allowStale = true } = {}) {
  if (!classId) return { ok: false, message: '还没有绑定课堂。' };
  const hit = detailCache.get(classId);
  if (!force && hit && Date.now() - hit.at < DETAIL_TTL) return { ok: true, klass: hit.klass, stale: false };
  try {
    const r = await fetch(`/api/openmaic/class?id=${encodeURIComponent(classId)}${force ? '&force=1' : ''}`, { cache: 'no-store' });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) {
      if (allowStale && hit) return { ok: true, klass: hit.klass, stale: true };
      return { ok: false, message: (j && j.message) || '读取不到这节课堂的 PPT。' };
    }
    detailCache.set(classId, { at: Date.now(), klass: j.klass });
    return { ok: true, klass: j.klass, stale: false };
  } catch (e) {
    if (allowStale && hit) return { ok: true, klass: hit.klass, stale: true };
    return { ok: false, message: `本地服务没应：${e.message || e}` };
  }
}

/** 专题绑定的课堂（没有则 null） */
export function boundClass(unit) {
  const o = unit && unit.openmaic;
  if (!o || !o.classId) return null;
  return { classId: o.classId, title: o.title || 'OpenMAIC 课堂', boundAt: o.boundAt || null };
}

/** 绑定 / 解绑（cls 传 null 即解绑） */
export function bindClass(unitId, cls) {
  const patch = cls
    ? { openmaic: { classId: cls.id || cls.classId, title: cls.title || 'OpenMAIC 课堂', boundAt: Date.now() } }
    : { openmaic: null };
  const u = updateUnit(unitId, patch);
  log('ppt', unitId, { classId: cls ? (cls.id || cls.classId) : null });
  return u;
}

/** 整份课堂的全部要点（去重、按页顺序） */
export function classKeypoints(klass) {
  const out = [];
  for (const s of (klass && klass.slides) || []) {
    for (const p of s.points || []) {
      const t = String(p || '').trim();
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

/** 把这份 PPT 的要点收进专题的知识清单，返回新增条数 */
export function takeClassPoints(unitId, klass) {
  const pts = classKeypoints(klass);
  if (!pts.length) return 0;
  return addKeypoints(unitId, pts).length;
}

/** 给 AI 学生看的最小 PPT 结构（不含画面文字与备注，省 token） */
export function slidesForPrompt(klass) {
  return ((klass && klass.slides) || []).map((s) => ({
    n: s.n, title: s.title, points: s.points || [], speech: s.speech || '',
  }));
}

/** 一页 PPT 的 HTML（录制棚的 PPT 卡、放大查看、报告里点开的幻灯片共用） */
export function slideHTML(slide, idx = 0, total = 0, extra = '') {
  const pts = (slide.points || []).map((p) => `<li>${esc(p)}</li>`).join('');
  const speech = String(slide.speech || '');
  return `
    <div class="slide">
      <div class="slide-top">
        <span class="slide-no">第 ${slide.n || idx + 1} 页${total ? ` / 共 ${total} 页` : ''}</span>
        ${extra || ''}
      </div>
      <h3 class="slide-title">${esc(slide.title || `第 ${idx + 1} 页`)}</h3>
      ${pts ? `<ul class="slide-points">${pts}</ul>` : '<p class="slide-no-points">这一页没有单独列出要点，看看讲解词。</p>'}
      ${slide.screen ? `<p class="slide-screen"><b>画面：</b>${esc(slide.screen)}</p>` : ''}
      ${speech ? `<details class="slide-speech"><summary>这页的讲解词（约 ${speech.length} 字）</summary><p>${esc(speech)}</p></details>` : ''}
      ${slide.note ? `<p class="slide-note">${esc(slide.note)}</p>` : ''}
    </div>`;
}

export const COVERAGE_META = {
  '讲了': { cls: 'ok' },
  '部分': { cls: 'warn' },
  '漏了': { cls: 'bad' },
  '讲错': { cls: 'bad' },
};
export function coverageMeta(status) {
  return COVERAGE_META[status] || { cls: 'warn' };
}

/** 放大看 PPT（弹层，支持 ← → 翻页；录制不会停） */
export function openSlideViewer(klass, startIdx = 0, opts = {}) {
  const slides = (klass && klass.slides) || [];
  if (!slides.length) { toast('这节课堂没有可显示的页', 'err'); return null; }
  let idx = Math.max(0, Math.min(slides.length - 1, startIdx || 0));
  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
  };
  const m = modal({
    title: esc(klass.title || 'OpenMAIC 课堂 · PPT'),
    wide: true,
    body: `
      <div class="ppt-viewer">
        <div class="ppt-viewer-head">
          <span class="ppt-viewer-name">${icon('chalkboard')} 讲解 PPT${klass.slideCount ? ` · 共 ${klass.slideCount} 页` : ''}</span>
          ${klass.sourceUrl ? `<a class="link-btn" href="${esc(klass.sourceUrl)}" target="_blank" rel="noopener">${icon('external')} 在 OpenMAIC 打开</a>` : ''}
        </div>
        <div class="ppt-viewer-stage" data-pv-stage></div>
        <div class="ppt-foot">
          <button class="btn sm ghost" type="button" data-pv="prev">${icon('arrowLeft')} 上一页</button>
          <span class="ppt-count" data-pv-count></span>
          <button class="btn sm ghost" type="button" data-pv="next">下一页 ${icon('arrowRight')}</button>
          <span class="grow"></span>
          <span class="ppt-hint">← → 翻页 · Esc 关闭</span>
        </div>
      </div>`,
    onClose: () => document.removeEventListener('keydown', onKey),
  });
  const stage = m.body.querySelector('[data-pv-stage]');
  const count = m.body.querySelector('[data-pv-count]');
  const paint = () => {
    const s = slides[idx];
    const badge = opts.badgeOf ? opts.badgeOf(s, idx) : '';
    stage.innerHTML = slideHTML(s, idx, slides.length, badge);
    count.textContent = `${idx + 1} / ${slides.length}`;
  };
  const go = (d) => {
    const next = idx + d;
    if (next < 0 || next >= slides.length) return;
    idx = next;
    paint();
    if (opts.onIndex) { try { opts.onIndex(idx); } catch { /* ignore */ } }
  };
  m.body.querySelector('[data-pv="prev"]').addEventListener('click', () => go(-1));
  m.body.querySelector('[data-pv="next"]').addEventListener('click', () => go(1));
  document.addEventListener('keydown', onKey);
  paint();
  return m;
}

/** 选一节 OpenMAIC 课堂绑定到专题（onPick 收到的可能是 null＝已解绑） */
export async function openClassPicker({ unitId, onPick } = {}) {
  const unit = getUnit(unitId);
  if (!unit) { toast('先开一个专题，再把课堂绑成 PPT', 'err'); return; }
  const curId = (unit.openmaic && unit.openmaic.classId) || '';
  const m = modal({
    title: '选一节 OpenMAIC 课堂当 PPT',
    wide: true,
    body: `
      <div class="ppt-pick">
        <p class="ppt-pick-lead">给《${esc(unit.title)}》选一节 OpenMAIC 课堂。之后讲的时候旁边就显示它的 PPT；AI 学生会照着这份 PPT 对一遍你讲了什么，追问也从 PPT 的要点里出。</p>
        <div class="ppt-pick-bar">
          <input class="input" id="ppt-search" type="search" placeholder="搜课堂标题，例如：熵、行列式、泰勒、命题…" autocomplete="off">
          <button class="btn ghost sm" id="ppt-refresh" type="button" title="重新读取课堂列表">${icon('refresh')} 刷新</button>
        </div>
        <div class="ppt-pick-list" id="ppt-pick-list"><div class="ppt-pick-empty">正在读取课堂列表…</div></div>
        <div class="ppt-pick-foot">
          <span class="muted" id="ppt-pick-count"></span>
          ${curId ? `<button class="btn ghost sm" id="ppt-unbind" type="button">${icon('x')} 解绑当前课堂</button>` : ''}
        </div>
      </div>`,
  });
  const listEl = m.body.querySelector('#ppt-pick-list');
  const searchEl = m.body.querySelector('#ppt-search');
  const countEl = m.body.querySelector('#ppt-pick-count');
  let all = [];
  const paint = () => {
    const q = searchEl.value.trim().toLowerCase();
    const items = q ? all.filter((c) => `${c.title} ${c.subject || ''}`.toLowerCase().includes(q)) : all;
    countEl.textContent = q ? `找到 ${items.length} / 共 ${all.length} 节` : `共 ${all.length} 节课堂`;
    if (!items.length) {
      listEl.innerHTML = `<div class="ppt-pick-empty">没有匹配「${esc(searchEl.value.trim())}」的课堂</div>`;
      return;
    }
    listEl.innerHTML = items.map((c) => {
      const when = c.syncedAt ? Date.parse(c.syncedAt) : 0;
      const meta = [c.subject ? esc(c.subject) : '', when ? `同步于 ${esc(fmtDate(when))}` : '', c.docs ? `${c.docs} 篇文档` : ''].filter(Boolean).join(' · ');
      return `
        <button class="ppt-pick-row ${c.id === curId ? 'on' : ''}" type="button" data-cls="${esc(c.id)}">
          <span class="pp-main">
            <span class="pp-name">${esc(c.title)}</span>
            <span class="pp-meta">${meta}</span>
          </span>
          ${c.id === curId ? `<span class="tag jade">${icon('check')} 当前</span>` : ''}
        </button>`;
    }).join('');
  };
  const load = async (force = false) => {
    listEl.innerHTML = '<div class="ppt-pick-empty">正在读取课堂列表…</div>';
    const res = await fetchClasses(force);
    if (!res.ok) {
      listEl.innerHTML = `<div class="ppt-pick-empty err">${esc(res.message)}<br><button class="btn sm ghost" type="button" id="ppt-retry">${icon('refresh')} 再试一次</button></div>`;
      m.body.querySelector('#ppt-retry')?.addEventListener('click', () => load(true));
      countEl.textContent = '';
      return;
    }
    all = res.classes;
    paint();
  };
  searchEl.addEventListener('input', paint);
  m.body.querySelector('#ppt-refresh')?.addEventListener('click', () => load(true));
  listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.ppt-pick-row');
    if (!row) return;
    const c = all.find((x) => x.id === row.dataset.cls);
    if (!c) return;
    bindClass(unitId, c);
    m.close();
    toast(`已绑定 PPT：${c.title}`);
    if (onPick) onPick(c);
  });
  m.body.querySelector('#ppt-unbind')?.addEventListener('click', () => {
    bindClass(unitId, null);
    m.close();
    toast('已解绑 PPT 课堂');
    if (onPick) onPick(null);
  });
  load(false);
  setTimeout(() => { try { searchEl.focus(); } catch { /* ignore */ } }, 80);
}
