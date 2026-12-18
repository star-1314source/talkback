// 档案：统计、历史、设置与备份
import {
  state, load, saveNow, setSetting, deleteUnit, deleteReport, getUnit, setCurrentUnit,
  unitStage, unitMastery, overviewStats, exportBackup, importBackup, resetAll, streak,
  synthesizeProfile, memoryTraces, kbStats, exportAnki, reviewSchedule, setProfileNote,
  deleteMemory, resolveMemoryConflict, MEMORY_KINDS,
} from '../store.js';
import { getEnv, initEnv, setDirectKey, aiStatusText } from '../ai.js';
import { HUB_DEFAULT, hubHealth, pushToDeepTutor, cancelAutoSync } from '../hub.js';
import {
  icon, esc, toast, confirmDialog, ring, fmtDate, fmtDur, fmtClock, download, dayKey, relTime, snip,
  PERSONAS, INTENSITIES, SUBJECTS,
} from '../util.js';
import { ctx } from '../ctx.js';

function heatHTML() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dow = (today.getDay() + 6) % 7; // 周一 = 0
  const monday = new Date(today.getTime() - dow * 86400e3);
  const weeks = 12;
  const cells = [];
  for (let w = weeks - 1; w >= 0; w--) {
    for (let d = 0; d < 7; d++) {
      const dt = new Date(monday.getTime() - w * 7 * 86400e3 + d * 86400e3);
      if (dt > today) { cells.push(`<i class="heat-cell" style="visibility:hidden"></i>`); continue; }
      const k = dayKey(dt.getTime());
      const sec = state.seconds[k] || 0;
      const lv = sec <= 0 ? 0 : sec < 300 ? 1 : sec < 900 ? 2 : sec < 1800 ? 3 : 4;
      cells.push(`<i class="heat-cell l${lv}" title="${dt.getMonth() + 1}月${dt.getDate()}日 · ${sec ? fmtDur(sec) : '没有学习'}"></i>`);
    }
  }
  const active = Object.values(state.seconds).filter((v) => v > 0).length;
  return `
    <div class="card heat-card">
      <div class="heat-head">
        <h3>学习热力 · 最近 12 周</h3>
        <span>有记录 ${active} 天 · 连续 ${streak()} 天</span>
      </div>
      <div class="heat">${cells.join('')}</div>
      <div class="heat-legend">少 <i class="heat-cell l0"></i><i class="heat-cell l1"></i><i class="heat-cell l2"></i><i class="heat-cell l3"></i><i class="heat-cell l4"></i> 多</div>
    </div>`;
}

function trendHTML() {
  const reps = [...state.reports].reverse(); // 旧 → 新
  const pts = reps.slice(-14);
  const W = 360, H = 140, PADX = 26, TOP = 16, BOT = 108;
  const yOf = (v) => BOT - (Math.max(0, Math.min(100, v)) / 100) * (BOT - TOP);
  const xOf = (i) => pts.length === 1 ? W / 2 : PADX + (i * (W - PADX * 2)) / (pts.length - 1);
  let svg = '';
  for (const g of [60, 80]) {
    svg += `<line x1="${PADX}" x2="${W - PADX}" y1="${yOf(g)}" y2="${yOf(g)}" stroke="var(--line)" stroke-dasharray="3 4" stroke-width="1"/>`;
  }
  if (pts.length) {
    const line = pts.map((r, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(r.score).toFixed(1)}`).join(' ');
    const area = `${line} L${xOf(pts.length - 1).toFixed(1)},${BOT} L${xOf(0).toFixed(1)},${BOT} Z`;
    svg += `<defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".28"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>`;
    if (pts.length > 1) svg += `<path d="${area}" fill="url(#tg)"/>`;
    svg += `<path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
    pts.forEach((r, i) => {
      svg += `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(r.score).toFixed(1)}" r="3.6" fill="var(--paper)" stroke="var(--accent)" stroke-width="2"><title>${esc(r.title)} · ${r.score} 分 · ${fmtDate(r.createdAt)}</title></circle>`;
      if (pts.length <= 8 || i === 0 || i === pts.length - 1 || i === pts.length - 2) {
        svg += `<text x="${xOf(i).toFixed(1)}" y="${yOf(r.score) - 9}" text-anchor="middle" font-size="9.5" fill="var(--ink-2)" font-family="var(--mono)">${r.score}</text>`;
      }
    });
  }
  return `
    <div class="card trend-card">
      <h3>讲解得分走势</h3>
      <div class="muted" style="font-size:12.5px;margin-bottom:8px">${pts.length ? `最近 ${pts.length} 次讲解 · 平均 ${Math.round(pts.reduce((a, r) => a + r.score, 0) / pts.length)} 分` : '还没有讲解记录'}</div>
      ${pts.length ? `<svg class="trend-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="讲解得分走势">${svg}</svg>`
        : `<div class="empty" style="padding:26px 10px">${icon('sparkle')}讲完第一次，这里就会画出你的第一条曲线。</div>`}
    </div>`;
}

function scheduleHTML() {
  const days = reviewSchedule(7);
  const max = Math.max(1, ...days.map((d) => d.count));
  return `
    <div class="card ana-card">
      <h3>${icon('calendar')} 复习排期 · 未来 7 天</h3>
      <div class="sched">
        ${days.map((d) => `
          <div class="sched-col" title="${d.label} · ${d.count} 张">
            <span class="sched-n">${d.count || ''}</span>
            <div class="sched-bar-wrap"><i style="height:${Math.round((d.count / max) * 100)}%"></i></div>
            <span class="sched-l">${d.label}</span>
          </div>`).join('')}
      </div>
      <div class="ana-foot">
        <span class="muted">共 ${state.cards.length} 张卡片 · 今日到期 ${days[0].count} 张 · 保持测试到期 ${state.units.reduce((a, u) => a + unitStage(u).retestDue, 0)} 个要点</span>
        <button class="btn soft sm" type="button" data-anki>${icon('download')} 导出 Anki 卡片</button>
      </div>
    </div>`;
}

function kbHTML() {
  const stats = state.units.map((u) => kbStats(u));
  const chunks = stats.reduce((a, s) => a + s.chunks, 0);
  const kp = stats.reduce((a, s) => a + s.kp, 0);
  const mats = stats.reduce((a, s) => a + s.materials, 0);
  const q = state.kbMetrics?.queries || 0;
  const hit = q ? Math.round(((state.kbMetrics.hits || 0) / q) * 100) : null;
  return `
    <div class="card ana-card">
      <h3>${icon('bookOpen')} 知识库与引用</h3>
      <div class="ana-nums">
        <div><b>${chunks}</b><span>可检索片段</span></div>
        <div><b>${kp}</b><span>知识清单条目</span></div>
        <div><b>${mats}</b><span>挂载资料</span></div>
        <div><b>${q}</b><span>检索次数${hit == null ? '' : ` · 命中 ${hit}%`}</span></div>
      </div>
      <div class="muted" style="font-size:12.5px;line-height:1.7">出题时按关键词检索最相关的片段（最多 18 段）进提示词；每题解析会本地匹配并标出处 <b>[K#]</b>，可回到专题页对照原文。检索仍是单关键词后端，不是向量数据库。</div>
    </div>`;
}

const LOG_LABEL = {
  unit: '开专题', class: '标记上完课', 'class-open': '打开课堂', 'import-class': '收进知识清单',
  material: '挂资料', quiz: '写题', talk: '讲回去', review: '复习卡片', retest: '保持测试', correction: '错题订正',
};

function logsHTML() {
  const logs = (state.logs || []).slice(0, 18);
  return `
    <div class="card ana-card logs-card">
      <h3>${icon('list')} 学习日志 <span class="count">${state.logs.length}</span></h3>
      ${logs.length ? `<div class="log-list">${logs.map((l) => {
        const u = l.unitId ? getUnit(l.unitId) : null;
        const meta = l.meta || {};
        const extra = typeof meta.score === 'number' ? `${meta.score} 分`
          : meta.n ? `${meta.n} 条` : typeof meta.g === 'number' ? `评分 ${meta.g}` : (meta.kp ? snip(meta.kp, 18) : '');
        return `<div class="log-row"><span class="log-dot"></span><span class="log-t">${relTime(l.t)}</span><span class="log-type">${esc(LOG_LABEL[l.type] || l.type)}</span><span class="log-main">${esc(u ? u.title : '')}${extra ? ` · ${esc(extra)}` : ''}</span></div>`;
      }).join('')}</div>` : `<div class="mem-empty">还没有记录。</div>`}
    </div>`;
}

function memoryPanelHTML() {
  const p = synthesizeProfile();
  const mem = state.memory || [];
  const traces = state.traces || [];
  const subs = Object.entries(p.subjects || {});
  return `
    <div class="card mem3-card" data-mem3>
      <div class="mem3-head">${icon('brain')} 三层可审计记忆 <span class="muted">L1 原始证据 ${traces.length} 条 → L2 事实 ${mem.length} 条 → L3 综合档案</span></div>
      <div class="mem3-l3">
        <div class="mem3-sub">${icon('layers')} L3 · 综合档案 <span class="muted">由 L2 确定性合成，不花 token，可读可改</span></div>
        ${subs.length ? `<div class="mem3-chips">${subs.map(([name, s]) => `<span class="mem3-chip"><b>${esc(name)}</b> ${s.units} 个专题 · 已掌握 ${s.mastered} · 要点 ${s.kpMastered}/${s.kpTotal} · 均分 ${s.avg}</span>`).join('')}</div>` : '<div class="mem-empty">还没有学科数据。</div>'}
        ${p.bridges && p.bridges.length ? `<div class="mem3-bridges"><div class="muted" style="font-size:12px;margin:8px 0 4px">跨专题关联（${p.bridges.length}）</div>${p.bridges.slice(0, 6).map((b) => `<div class="bridge-row"><span class="tag ${b.kind === 'weak' ? 'amber' : 'jade'}">${b.kind === 'weak' ? '同类薄弱' : '概念相连'}</span><span>${esc(b.unitA)}「${esc(snip(b.a, 26))}」 ↔ ${esc(b.unitB)}「${esc(snip(b.b, 26))}」</span></div>`).join('')}</div>` : ''}
        <div class="pref-box">
          <label class="muted" for="pref-note">明确偏好（会写进每次出题 / 讲评的提示词）</label>
          <div class="pref-row">
            <input class="input" id="pref-note" maxlength="300" value="${esc(p.note || '')}" placeholder="例如：例子多用物理直觉，少用抽象公式；简答题答要点即可" autocomplete="off">
            <button class="btn soft sm" type="button" data-save-pref>${icon('check')} 保存偏好</button>
          </div>
        </div>
      </div>
      <div class="mem3-l2">
        <div class="mem3-sub">${icon('list')} L2 · 事实（${mem.length}） <span class="muted">语义去重合并证据；冲突标「待复核」，由你决定采纳哪条</span></div>
        ${mem.length ? `<div class="mem3-list">${mem.map((m) => {
          const k = MEMORY_KINDS[m.kind] || MEMORY_KINDS.gap;
          const u = m.unitId ? getUnit(m.unitId) : null;
          const ts = memoryTraces(m);
          return `<div class="mem3-item">
            <div class="mem3-main">
              <span class="tag ${k.tag}">${k.label}</span>
              ${u ? `<span class="mem3-unit">${esc(u.title)}</span>` : ''}
              <span class="mem3-text">${esc(m.text)}${m.detail ? `<em class="mem-detail">→ ${esc(m.detail)}</em>` : ''}</span>
              ${m.conflict ? `<div class="mem3-conflict">${icon('alert')} 与旧说法冲突：「${esc(snip(m.conflict.text, 40))}」（${esc(snip(m.conflict.detail || '无纠正', 40))}）<button class="btn ghost sm" type="button" data-resolve="${esc(m.id)}">采纳新说法</button></div>` : ''}
              <details class="mem-ev"><summary>证据链 ×${m.evidence || (m.traceIds && m.traceIds.length) || 1}</summary>
                <ul class="mem-ev-list">${ts.length ? ts.map((t) => `<li><span class="muted">${fmtDate(t.createdAt)} · ${esc(t.kind)}</span>${t.quote ? `「${esc(t.quote)}」` : ''}${t.text ? ` ${esc(snip(t.text, 60))}` : ''}${t.detail ? ` → ${esc(t.detail)}` : ''}</li>`).join('') : '<li class="muted">早期记录：未拆分原始证据</li>'}</ul>
              </details>
            </div>
            <div class="tb-del" data-tb-del="${esc(m.id)}">
              <button class="tb-del-btn" type="button" title="忘掉这条" aria-label="忘掉这条" aria-expanded="false">${icon('trash')}</button>
              <span class="tb-del-panel">
                <button class="tb-del-ok" type="button" title="确认忘掉" aria-label="确认忘掉">${icon('check')}</button>
                <button class="tb-del-no" type="button" title="先留着" aria-label="先留着">${icon('x')}</button>
              </span>
            </div>
          </div>`;
        }).join('')}</div>` : `<div class="mem-empty">还没有记忆：讲完一遍课、做完一组题，盲点与误区会自动沉淀到这里。</div>`}
      </div>
    </div>`;
}

function hubHTML() {
  const hub = state.hub || {};
  const url = state.settings?.hubUrl || hub.url || HUB_DEFAULT;
  const health = hub.health;
  const res = hub.lastResult;
  let status = '<span class="hub-dot"></span>尚未检测连接';
  if (health && health.ok) {
    status = `<span class="hub-dot ok"></span>已连接 DeepTutor <b>v${esc(health.version || '?')}</b> · 已入库 ${health.units || 0} 个专题 / ${health.classes || 0} 个课堂`;
  } else if (hub.healthAt) {
    status = '<span class="hub-dot bad"></span>上次检测未连上——请确认 DeepTutor 后端（默认 8001 端口）在运行';
  }
  const autoOn = state.settings?.hubAuto !== false;
  const autoNote = autoOn
    ? (hub.autoError ? ` · 自动同步上次没连上（${relTime(hub.autoError.at)}），下次保存学习记录时会自动重试` : (hub.autoSyncedAt ? ` · 自动同步最近一次：${relTime(hub.autoSyncedAt)}` : ''))
    : ' · 自动同步已关闭';
  const syncLine = res
    ? `上次同步：${relTime(hub.lastSyncAt)}${res.auto ? '（自动）' : ''} · ${res.units} 个专题${res.kb ? ` · ${res.kb.filter((k) => k.status === 'indexed').length} 个已建索引` : ''}${res.kb && res.kb.some((k) => k.status === 'raw_only') ? '（部分只存了原文，配好嵌入模型后重同步即可建索引）' : ''}${autoNote}`
    : `还没有同步过。同步后，DeepTutor 的知识库、三层记忆和笔记本里就会出现你的专题数据。${autoOn ? '已开启自动同步：之后每次新增报告、测验、错题、记忆或要点，都会自动推给 DeepTutor。' : ''}`;
  return `
    <div class="sec-head" id="hub"><h2>${icon('brain')} DeepTutor 学习中枢</h2></div>
    <div class="card settings-card hub-card">
      <h3>让 DeepTutor 当骨架，讲回去当输入</h3>
      <p>把全部专题（知识清单、课程资料、讲回去报告、错题、学习记忆、偏好）一键同步进本机 DeepTutor 的原生存储：<b>知识库</b>（可检索 / 可引用）、<b>三层记忆</b>（L1 证据 → L2 事实 → L3 偏好）和<b>笔记本</b>（错题本、课堂笔记）。写题和讲评时，讲回去还会从 DeepTutor 拉取知识库命中、跨项目记忆与长期画像一起用。</p>
      <div class="settings-grid">
        <div class="field" style="grid-column:1/-1">
          <label for="st-hub">DeepTutor 地址</label>
          <input class="input" id="st-hub" placeholder="http://127.0.0.1:8001" value="${esc(url)}" autocomplete="off">
        </div>
      </div>
      <div class="hub-status" data-hub-status>${status}</div>
      <label class="hub-auto"><input type="checkbox" id="chk-hub-auto" ${autoOn ? 'checked' : ''}> <span>自动同步 <b>（推荐）</b>：每节课、每次新增报告 / 测验 / 错题 / 记忆后，自动推送变化到 DeepTutor</span></label>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" id="btn-hub-save" type="button">保存地址</button>
        <button class="btn" id="btn-hub-check" type="button">检测连接</button>
        <button class="btn primary" id="btn-hub-sync" type="button">${icon('upload')} 同步全部专题到 DeepTutor</button>
      </div>
      <div class="muted" style="font-size:12.5px;margin-top:12px;line-height:1.7">${esc(syncLine)}</div>
    </div>`;
}

function settingsHTML() {
  const env = getEnv();
  const s = state.settings;
  const server = env.mode === 'server';
  return `
    <div class="sec-head" id="settings"><h2>${icon('settings')} 设置</h2></div>
    <div class="card settings-card" style="${server ? '' : 'border-color:var(--line-2)'}">
      <h3>模型通道</h3>
      <p>让 AI 学生听你讲、出题、判分、答追问，都需要一个 OpenAI 兼容的模型接口（默认 DeepSeek）。</p>
      ${server ? `
        <div class="set-note">${icon('check')}<span><b>本地服务模式</b>：已连接本机 server.py，API Key 放在项目根目录的 <code style="font-family:var(--mono);font-size:12px">.env</code> 里，不会出现在页面上。当前模型：<b>${esc(s.model || env.model)}</b>${env.hasKey ? '' : '（尚未配置 Key，请编辑 .env 后重启服务）'}</span></div>
      ` : `
        <div class="set-note" style="background:var(--amber-soft);color:var(--amber)">${icon('info')}<span><b>直连模式</b>：当前页面没有连上本机 server.py，所以需要在这里填 API Key（只保存在这个浏览器的 localStorage 里）。更推荐双击 <code style="font-family:var(--mono);font-size:12px">start.bat</code> 用本地服务模式。</span></div>
        <div class="settings-grid" style="margin-bottom:14px">
          <div class="field">
            <label for="st-key">API Key</label>
            <input class="input" id="st-key" type="password" placeholder="sk-..." value="${esc(s.apiKey || '')}" autocomplete="off">
          </div>
          <div class="field">
            <label for="st-model">模型</label>
            <input class="input" id="st-model" placeholder="deepseek-chat" value="${esc(s.model || '')}" autocomplete="off">
          </div>
          <div class="field" style="grid-column:1/-1">
            <label for="st-base">接口地址</label>
            <input class="input" id="st-base" placeholder="https://api.deepseek.com/v1" value="${esc(s.baseUrl || '')}" autocomplete="off">
          </div>
        </div>
      `}
      <div class="settings-grid">
        ${server ? `
        <div class="field">
          <label for="st-model2">覆盖模型名（可选）</label>
          <input class="input" id="st-model2" placeholder="留空则跟随 .env 里的 TALKBACK_MODEL" value="${esc(s.model || '')}" autocomplete="off">
        </div>` : '<div></div>'}
        <div class="field">
          <label for="st-openmaic">上课入口（OpenMAIC 地址）</label>
          <input class="input" id="st-openmaic" placeholder="http://localhost:3000" value="${esc(s.openmaicUrl || 'http://localhost:3000')}" autocomplete="off">
        </div>
        <div class="field">
          <label for="st-persona">默认 AI 学生人设</label>
          <select class="select" id="st-persona">
            ${Object.entries(PERSONAS).map(([k, v]) => `<option value="${k}" ${s.persona === k ? 'selected' : ''}>${esc(v.name)} — ${esc(v.desc)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="st-intensity">默认追问强度</label>
          <select class="select" id="st-intensity">
            ${Object.entries(INTENSITIES).map(([k, v]) => `<option value="${k}" ${s.intensity === k ? 'selected' : ''}>${esc(v.name)} — ${esc(v.desc)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:16px">
        <label style="display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--ink-2);cursor:pointer">
          <input type="checkbox" id="st-voice" ${s.voiceOn ? 'checked' : ''} style="accent-color:var(--jade);width:16px;height:16px"> 听完后让 AI 学生把总评念出来（浏览器朗读）
        </label>
        <button class="btn primary" id="btn-save-settings" type="button">${icon('check')} 保存设置</button>
      </div>
      <div class="muted" style="font-size:12.5px;margin-top:14px;line-height:1.7">当前通道：${esc(aiStatusText())}${server ? ` · 接口 ${esc(env.base || '')}` : ''}</div>
    </div>`;
}

// v2.4 · 展开式删除按钮：点外面 / 按 Esc 收回托盘（模块级只绑一次）
let delDocBound = false;
function bindDelDoc() {
  if (delDocBound) return;
  delDocBound = true;
  const closeAll = () => document.querySelectorAll('.tb-del.is-open').forEach((w) => {
    w.classList.remove('is-open');
    w.querySelector('.tb-del-btn')?.setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('pointerdown', (e) => {
    if (e.target && e.target.closest && e.target.closest('.tb-del')) return;
    closeAll();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
}

export async function render(page, params = {}) {
  const stats = overviewStats();
  const env = getEnv();

  page.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Archive · 档案</div>
        <h1 class="page-title">学习档案</h1>
        <p class="page-sub">你讲过几次、哪里卡住过、什么时候回来复习——都记在这里，只存在这台电脑上。</p>
      </div>
      <div class="head-actions">
        <button class="btn sm" id="btn-export" type="button">${icon('download')} 导出备份</button>
        <button class="btn sm" id="btn-import" type="button">${icon('upload')} 导入备份</button>
        <input type="file" id="file-import" accept=".json,application/json" hidden>
      </div>
    </div>

    <div class="stat-grid">
      <div class="card stat"><div class="stat-ico">${icon('flame')}</div><div class="stat-num">${stats.streak}<small>天</small></div><div class="stat-label">连续学习</div></div>
      <div class="card stat"><div class="stat-ico">${icon('clock')}</div><div class="stat-num">${stats.minutes}<small>分钟</small></div><div class="stat-label">累计讲解 ${stats.reports} 次</div></div>
      <div class="card stat"><div class="stat-ico">${icon('award')}</div><div class="stat-num">${stats.avgScore == null ? '—' : stats.avgScore}<small>${stats.avgScore == null ? '' : '分'}</small></div><div class="stat-label">讲解平均分</div></div>
      <div class="card stat"><div class="stat-ico">${icon('target')}</div><div class="stat-num">${stats.mastery}<small>%</small></div><div class="stat-label">卡片平均掌握 · ${stats.cards} 张</div></div>
    </div>

    <div class="two-col">
      ${heatHTML()}
      ${trendHTML()}
    </div>

    <div class="sec-head"><h2>讲解报告 <span class="count">${state.reports.length}</span></h2></div>
    ${state.reports.length ? state.reports.map((r) => {
      const unit = r.unitId ? getUnit(r.unitId) : null;
      return `
      <div class="card report-row" data-report="${esc(r.id)}" role="button" tabindex="0">
        <div class="r-main">
          <div class="r-title">${esc(r.title)}</div>
          <div class="r-meta">
            <span class="tag">${esc(unit?.subject || r.subject || '自由讲解')}</span>
            <span>${fmtDate(r.createdAt)}</span>
            <span>${r.durationSec > 1 ? fmtDur(r.durationSec) : '文字讲稿'}</span>
            <span>${r.feedback.questions.length} 个追问</span>
            ${r.answers && Object.keys(r.answers).length ? `<span class="tag jade">已答 ${Object.keys(r.answers).length} 问</span>` : ''}
          </div>
        </div>
        <div class="r-score">${r.score}<small> 分</small></div>
      </div>`;
    }).join('') : `
      <div class="card panel">
        <div class="empty fx-empty-report"><div class="fx-folder" data-fx-folder></div>还没有讲解报告。<a href="#/studio" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px">去录制棚讲第一段</a>，或者先<a href="#/report?demo=1" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px">看一份示例报告</a>。</div>
      </div>`}

    <div class="sec-head"><h2>全部专题 <span class="count">${state.units.length}</span></h2></div>
    ${state.units.length ? `<div class="unit-list">${state.units.map((u) => {
      const st = unitStage(u);
      const m = unitMastery(u);
      return `
      <div class="card unit-row" data-gounit="${esc(u.id)}" role="button" tabindex="0">
        <div class="u-steps">${[st.classDone, st.quizDone, st.talkDone].map((d) => `<span class="u-dot ${d ? 'on' : ''}"></span>`).join('')}</div>
        <div class="u-main">
          <div class="u-title">${esc(u.title)}</div>
          <div class="u-meta">
            <span class="tag">${esc(u.subject)}</span>
            ${st.bestQuiz != null ? `<span>写题 ${st.bestQuiz} 分</span>` : ''}
            ${st.lastReport ? `<span>讲解 ${st.lastReport.score} 分 · ${relTime(st.lastReport.createdAt)}</span>` : '<span>还没讲过</span>'}
            <span>${esc(m.level)}</span>
          </div>
        </div>
        <div class="mini-ring">${ring(m.score, { size: 46, stroke: 4 })}</div>
        <button class="icon-x u-del" type="button" data-delunit title="删除专题">${icon('trash')}</button>
      </div>`;
    }).join('')}</div>` : `<div class="card panel"><div class="empty">${icon('flow')}还没有专题。<a href="#/flow" style="color:var(--accent);text-decoration:underline;text-underline-offset:3px">去「今天」开一个</a>。</div></div>`}

    <div class="sec-head"><h2>学习分析</h2></div>
    <div class="two-col">
      ${scheduleHTML()}
      ${kbHTML()}
    </div>
    ${logsHTML()}

    <div class="sec-head"><h2>${icon('brain')} 分层记忆</h2></div>
    ${memoryPanelHTML()}

    ${settingsHTML()}
    ${hubHTML()}

    <div class="sec-head"><h2>${icon('shield')} 数据与隐私</h2></div>
    <div class="card settings-card">
      <h3>所有东西都在你这台电脑上</h3>
      <p>专题、报告、错题、卡片存在浏览器的 localStorage 里；录像存在 IndexedDB 里，不会上传到任何服务器。只有讲稿文字会在你点「让 AI 听」时发给模型服务。</p>
      <div class="btn-row">
        <button class="btn" id="btn-export2" type="button">${icon('download')} 导出备份（JSON，不含视频）</button>
        <button class="btn" id="btn-import2" type="button">${icon('upload')} 导入备份</button>
        <button class="btn danger" id="btn-reset" type="button">${icon('trash')} 清空全部数据</button>
      </div>
      <div class="muted" style="font-size:12px;margin-top:12px">备份文件包含专题、报告、题目、错题与复习卡片；录像留在本机，不在备份里。</div>
    </div>`;

  // ---------- 事件 ----------
  const goReport = (el) => {
    const id = el.dataset.report;
    ctx.navigate(`#/report?id=${esc(id)}`);
  };
  page.querySelectorAll('[data-report]').forEach((el) => {
    el.addEventListener('click', () => goReport(el));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') goReport(el); });
  });
  page.querySelectorAll('[data-gounit]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-delunit]')) return;
      setCurrentUnit(el.dataset.gounit);
      ctx.navigate('#/flow');
    });
    el.querySelector('[data-delunit]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const u = getUnit(el.dataset.gounit);
      if (!u) return;
      const ok = await confirmDialog({
        title: '删除这个专题？', danger: true, okText: '删除',
        message: `「${esc(u.title)}」以及它的 ${u.quizIds.length} 次练习、${u.reportIds.length} 份报告、相关错题和卡片都会被删除，无法恢复。`,
      });
      if (!ok) return;
      deleteUnit(u.id);
      toast('专题已删除');
      ctx.rerender();
    });
  });

  const exportNow = () => {
    download(`讲回去_备份_${dayKey()}.json`, exportBackup(), 'application/json;charset=utf-8');
    toast('备份已导出');
  };
  page.querySelector('[data-anki]')?.addEventListener('click', () => {
    if (!state.cards.length) { toast('还没有卡片可导出', 'err'); return; }
    download(`讲回去_Anki卡片_${dayKey()}.txt`, exportAnki(), 'text/tab-separated-values;charset=utf-8');
    toast(`已导出 ${state.cards.length} 张卡片，可直接导入 Anki`);
  });

  // DeepTutor 学习中枢
  const hubStatusEl = page.querySelector('[data-hub-status]');
  const setHubStatus = (html) => { if (hubStatusEl) hubStatusEl.innerHTML = html; };
  const hubUrlInput = () => (page.querySelector('#st-hub')?.value || '').trim().replace(/\/+$/, '') || HUB_DEFAULT;
  page.querySelector('#btn-hub-save')?.addEventListener('click', () => {
    setSetting('hubUrl', hubUrlInput());
    toast('DeepTutor 地址已保存');
  });
  page.querySelector('#chk-hub-auto')?.addEventListener('change', (e) => {
    setSetting('hubAuto', !!e.currentTarget.checked);
    toast(e.currentTarget.checked ? '已开启自动同步：学习记录有变化时会自动推送到 DeepTutor' : '已关闭自动同步，仍可随时手动点「同步全部专题」');
    ctx.rerender();
  });
  page.querySelector('#btn-hub-check')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    setHubStatus('<span class="hub-dot"></span>正在检测…');
    try {
      setSetting('hubUrl', hubUrlInput());
      const h = await hubHealth(hubUrlInput());
      setHubStatus(`<span class="hub-dot ok"></span>已连接 DeepTutor <b>v${esc(h.version || '?')}</b> · 已入库 ${h.units || 0} 个专题 / ${h.classes || 0} 个课堂`);
      saveNow();
    } catch (err) {
      setHubStatus(`<span class="hub-dot bad"></span>连接失败：${esc(err.message || '请确认 DeepTutor 后端在运行')}`);
    } finally {
      btn.disabled = false;
    }
  });
  page.querySelector('#btn-hub-sync')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = '同步中…';
    try {
      cancelAutoSync();
      setSetting('hubUrl', hubUrlInput());
      const data = await pushToDeepTutor({ url: hubUrlInput() });
      const list = data.units || [];
      const okCount = list.filter((u) => u.ok).length;
      const indexed = list.filter((u) => u.kb?.status === 'indexed').length;
      const rawOnly = list.filter((u) => u.kb?.status === 'raw_only').length;
      toast(`已同步 ${okCount}/${list.length} 个专题到 DeepTutor · 知识库已索引 ${indexed} 个${rawOnly ? ` · 仅存原文 ${rawOnly} 个` : ''}`, 'ok', 5000);
      ctx.rerender();
    } catch (err) {
      toast(`同步失败：${err.message || '请确认 DeepTutor 后端（8001 端口）在运行'}`, 'err', 6000);
      btn.disabled = false;
      btn.innerHTML = label;
    }
  });
  page.querySelector('[data-save-pref]')?.addEventListener('click', () => {
    setProfileNote(page.querySelector('#pref-note')?.value || '');
    toast('偏好已保存，会带进下一次出题和讲评');
  });
  // v2.4 · 展开式删除按钮：点垃圾桶 → 托盘滑出 ✓ / ✕；点外面或 Esc 收回
  bindDelDoc();
  const closeDels = () => page.querySelectorAll('.tb-del.is-open').forEach((w) => {
    w.classList.remove('is-open');
    w.querySelector('.tb-del-btn')?.setAttribute('aria-expanded', 'false');
  });
  page.querySelectorAll('[data-tb-del]').forEach((wrap) => {
    const btn = wrap.querySelector('.tb-del-btn');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !wrap.classList.contains('is-open');
      closeDels();
      wrap.classList.toggle('is-open', next);
      btn.setAttribute('aria-expanded', String(next));
    });
    wrap.querySelector('.tb-del-ok').addEventListener('click', () => {
      deleteMemory(wrap.dataset.tbDel);
      toast('已忘掉这条记忆');
      ctx.rerender();
    });
    wrap.querySelector('.tb-del-no').addEventListener('click', closeDels);
  });
  page.querySelectorAll('[data-resolve]').forEach((b) => b.addEventListener('click', () => {
    resolveMemoryConflict(b.dataset.resolve);
    toast('已采纳新说法，旧说法移出');
    ctx.rerender();
  }));
  page.querySelector('#btn-export')?.addEventListener('click', exportNow);
  page.querySelector('#btn-export2')?.addEventListener('click', exportNow);
  const fileInput = page.querySelector('#file-import');
  const pickImport = () => fileInput.click();
  page.querySelector('#btn-import')?.addEventListener('click', pickImport);
  page.querySelector('#btn-import2')?.addEventListener('click', pickImport);
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    try {
      const text = await f.text();
      const data = JSON.parse(text);
      const ok = await confirmDialog({
        title: '导入备份会覆盖当前数据', okText: '导入并覆盖',
        message: `备份里有 ${(data.units || []).length} 个专题、${(data.reports || []).length} 份报告、${(data.cards || []).length} 张卡片。当前浏览器里的数据会被替换（视频不清空）。`,
      });
      if (!ok) { fileInput.value = ''; return; }
      importBackup(data);
      toast('导入成功');
      setTimeout(() => ctx.rerender(), 200);
    } catch (e) {
      toast(`导入失败：${e.message || '文件格式不对'}`, 'err', 5000);
      fileInput.value = '';
    }
  });

  page.querySelector('#btn-reset')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '清空全部数据？', danger: true, okText: '清空',
      message: '所有专题、讲解报告、录像、错题、卡片和学习记录都会被删除，且无法恢复。建议先导出备份。',
    });
    if (!ok) return;
    await resetAll();
    toast('已清空');
    setTimeout(async () => { await initEnv(); ctx.rerender(); }, 200);
  });

  page.querySelector('#btn-save-settings')?.addEventListener('click', async () => {
    const s = state.settings;
    if (env.mode !== 'server') {
      const key = page.querySelector('#st-key')?.value.trim() || '';
      const model = page.querySelector('#st-model')?.value.trim() || '';
      const base = page.querySelector('#st-base')?.value.trim() || '';
      setSetting('apiKey', key);
      setSetting('model', model);
      setSetting('baseUrl', base);
      setDirectKey(!!key);
    } else {
      const model2 = page.querySelector('#st-model2')?.value.trim() || '';
      setSetting('model', model2);
    }
    setSetting('openmaicUrl', page.querySelector('#st-openmaic').value.trim() || 'http://localhost:3000');
    setSetting('persona', page.querySelector('#st-persona').value);
    setSetting('intensity', page.querySelector('#st-intensity').value);
    setSetting('voiceOn', page.querySelector('#st-voice').checked);
    saveNow();
    await initEnv();
    toast('设置已保存');
    ctx.rerender();
  });

  if (params.focus === 'settings') {
    setTimeout(() => {
      const el = document.getElementById('settings');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }
}

export function unmount() {}
