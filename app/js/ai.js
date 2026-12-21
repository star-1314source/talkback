// 讲回去 TalkBack · AI 通道：探测环境、调用模型、四个任务的提示词与结果规整
import { state } from './store.js';
import { clamp, uid, SCORE_DIMS } from './util.js';

const DIRECT_BASE = 'https://api.deepseek.com/v1';

let env = {
  mode: 'direct',
  hasKey: false,
  model: 'deepseek-chat',
  base: DIRECT_BASE,
  openmaic: { url: 'http://localhost:3000', alive: false },
};

/** 启动时探测：本地服务（server 模式）还是纯静态直接调 API（direct 模式） */
export async function initEnv() {
  const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
  if (isHttp) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      const r = await fetch('/api/health', { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) {
        const j = await r.json();
        if (j && j.app === 'talkback') {
          env = { ...j, mode: 'server' };
          return env;
        }
      }
    } catch { /* 没有本地服务，走直连 */ }
  }
  env = {
    mode: 'direct', hasKey: !!state.settings.apiKey, model: state.settings.model || 'deepseek-chat',
    base: state.settings.baseUrl || DIRECT_BASE, openmaic: { url: state.settings.openmaicUrl || 'http://localhost:3000', alive: false },
  };
  return env;
}

export function getEnv() { return env; }
export function setDirectKey(key) { env.hasKey = !!key; }

export function aiReady() {
  return env.mode === 'server' ? !!env.hasKey : !!(state.settings.apiKey || '').trim();
}

export function aiStatusText() {
  if (env.mode === 'server') {
    return env.hasKey ? `本地服务已连接 · ${state.settings.model || env.model}` : '本地服务未配置 API Key';
  }
  return (state.settings.apiKey || '').trim() ? `直连模式 · ${state.settings.model || 'deepseek-chat'}` : '未配置模型（演示模式可用）';
}

export async function checkOpenmaic() {
  if (env.mode === 'server') {
    try {
      const r = await fetch('/api/openmaic', { cache: 'no-store' });
      if (r.ok) { const j = await r.json(); env.openmaic = j; return j; }
    } catch { /* ignore */ }
  }
  return env.openmaic;
}

// ------------------------------ 传输层 ------------------------------
class AIError extends Error {
  constructor(message, code = 'ai') { super(message); this.name = 'AIError'; this.code = code; }
}

async function chat(messages, { json = true, temperature = 0.6, maxTokens = 2600 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 180000);
  try {
    let res;
    if (env.mode === 'server') {
      res = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ messages, json_mode: json, temperature, max_tokens: maxTokens, model: state.settings.model || undefined }),
      });
      let data = null;
      try { data = await res.json(); } catch { /* ignore */ }
      if (!res.ok || !data || !data.ok) {
        throw new AIError((data && data.message) || `本地服务返回错误（HTTP ${res.status}）`);
      }
      return data.content || '';
    }
    const key = (state.settings.apiKey || '').trim();
    if (!key) throw new AIError('还没有配置模型：在本机 .env 里填入 TALKBACK_API_KEY 并重启服务，或到「档案 → 设置」里填入 API Key。', 'no_key');
    const base = (state.settings.baseUrl || DIRECT_BASE).replace(/\/+$/, '');
    const body = {
      model: state.settings.model || 'deepseek-chat', messages, temperature, max_tokens: maxTokens, stream: false,
    };
    if (json) body.response_format = { type: 'json_object' };
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, signal: ctrl.signal,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = `模型服务返回 HTTP ${res.status}`;
      if (res.status === 401) msg = 'API Key 无效或已过期，请检查设置里的 Key。';
      else if (res.status === 402) msg = '账户余额不足，请到模型服务商平台充值。';
      else if (res.status === 429) msg = '请求太频繁了，等几秒再试一次。';
      throw new AIError(msg);
    }
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || '';
  } catch (e) {
    if (e instanceof AIError) throw e;
    if (e.name === 'AbortError') throw new AIError('等了太久没有回应，请检查网络后再试一次。', 'timeout');
    throw new AIError(`连不上模型服务：${e.message || e}`);
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  if (!text) throw new AIError('模型没有返回内容，请再试一次。');
  let s = String(text).trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  try { return JSON.parse(s); } catch { /* 继续尝试截取 */ }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch { /* ignore */ }
  }
  throw new AIError('模型返回的格式有点乱，请再试一次。', 'parse');
}

// ------------------------------ 通用描述 ------------------------------
export const PERSONA_PROMPT = {
  peer: '你是一个认真、基础不错的同专业同学：听得懂你讲的内容，会顺着你的逻辑往下想，但细节上糊弄不过去，会追问“为什么”。',
  novice: '你是完全零基础的小白：不懂专业术语，需要对方说人话、举例子；术语一出现你就会问“这是什么意思”。',
  skeptic: '你是一个爱抬杠但讲道理的辩手：总质疑“为什么一定成立”“反过来行不行”“有没有反例”“换一个条件还成立吗”。',
};

const INTENSITY_PROMPT = {
  gentle: '轻轻问：语气温和，先保护信心；只提 2 个最关键的追问；评分整体偏宽 3~5 分；错误只挑最必要的一处说。',
  medium: '适中：语气友善但诚实；提 3 个追问；按正常尺度打分；该指出的问题都要指出。',
  hard: '追着问：语气仍然尊重但非常较真；提 4 个追问，专挑边界条件、反例和“为什么不能反过来”；评分从严，没有讲透就不给高分。',
};

const FEEDBACK_SYSTEM = `你是一位用「费曼学习法」帮学生复盘的 AI 学生兼讲解教练。
学生刚刚对着镜头，把知识讲给你听（下面会给出讲稿转写）。你首先是一个坐在台下认真听的学生，其次才是帮他复盘的教练。

请严格输出一个 JSON 对象（不要输出 JSON 以外的任何文字），结构如下：
{
  "verdict": "一句话总评，≤45 字，第二人称，点出最大的优点或最关键的短板",
  "praise": "一句具体的肯定，要引用他讲得好的地方，不要空话",
  "scores": { "accuracy": 0-100, "clarity": 0-100, "logic": 0-100, "examples": 0-100, "completeness": 0-100 },
  "understood": ["作为学生，你真听懂了的点（2~4 条，具体到他说了什么）"],
  "gaps": [ { "quote": "讲稿原话片段（8~40 字，必须真实出现）", "issue": "学生为什么在这里跟丢/没被说服", "fix": "怎么补（可操作，1~2 句）" } ],
  "errors": [ { "quote": "讲稿原话片段", "problem": "错在哪/哪里不严谨", "correct": "正确的说法" } ],
  "questions": [ { "q": "学生会举手问的问题（第一人称，具体）", "why": "问这个是想确认什么", "answer": "参考答案要点（80~160 字）", "level": "基础" | "进阶", "slide": 1 } ],
  "coverage": [ { "slide": 1, "status": "讲了" | "部分" | "漏了" | "讲错", "note": "这一页讲到了什么 / 漏了什么，≤30 字" } ],
  "next": ["下一轮要补讲的事项（2~4 条，动作要具体）"],
  "nextTopic": "下一轮最该讲的重点（一句话）"
}

字段要求：
- scores 五维：accuracy 准确性（有没有说错、说漏前提）、clarity 清晰度（外行能否一次听懂）、logic 逻辑链（因果推导接不接得上）、examples 例子与类比（有没有把抽象落地）、completeness 完整性（定义、条件、结论、边界是否齐全）。
- 评分 0~100，要诚实、有区分度：只背定义没理解 → 55~68；讲得清楚有例子、有小瑕疵 → 75~86；能讲到边界、反例、与其他知识建立联系 → 88 以上；讲错核心或明显敷衍 → 50 以下。不要人人 85。
- 所有文字用第一人称学生口吻（“我听懂了…”“我在这里跟丢了…”“我想问…”），说人话，具体，不空泛、不堆术语、不写套话。
- quote 必须是讲稿里真实出现的原话片段，不允许编造或改写；errors 只纠正你有把握的错误；如果没有错误，errors 给空数组。
- gaps 至少 1 条（讲稿明显太短、跑题或只有口号时，第一条如实说明）；最多 4 条。errors 最多 3 条。questions 数量按下面的追问强度要求。
- questions 要能检验他是不是真懂（追问原因、边界条件、反例、概念之间的关系），不要出成背诵题；每题都给出参考答案要点。
- 【关于 PPT】如果用户消息里有【本次讲解对应的课件 PPT（OpenMAIC 课堂…）】，整份评估都要以这份 PPT 为对照：
  - coverage 按 PPT 页码逐页给一条判断，顺序与 PPT 一致、不跳页：讲了＝这页的核心要点讲到了；部分＝讲了一半或一笔带过；漏了＝这页的要点基本没提；讲错＝与 PPT 的说法矛盾或说错了。note 用一句话点明（≤30 字，具体到这页的哪个点）。
  - gaps 和 errors 优先指出漏掉 / 讲错的 PPT 内容；quote 仍然引用讲稿原话，若整页完全没提到，quote 留空字符串并把 issue 写成「PPT 第 N 页（标题）没讲到：…」。
  - questions 必须围绕 PPT 上的要点出题：优先问 PPT 里最关键、但讲稿一带而过或最容易糊弄过去的点（定义、条件、易错处、页与页之间的关系）；每题的 slide 填该题主要对应的 PPT 页码（从 1 开始的整数，不要写 0），没有 PPT 时省略 slide 或写 0。
  - 如果用户消息里没有提供 PPT，coverage 给空数组 []，slide 可省略。
- next 是给学生的下一轮补讲清单，动词开头、能直接照做；给了 PPT 时优先列出「补讲 PPT 第 N 页：…」。
- 【语言】不论讲稿、PPT、笔记、参考资料是中文还是英文，所有面向学生的文字字段（verdict、praise、understood、issue、fix、problem、correct、questions 里的 q/why/answer、next、nextTopic、coverage 的 note）一律用简体中文；quote 必须原样引用讲稿原话，讲稿是英文时 quote 保持英文；专业术语、公式、代码可保留原语言，首次出现可在中文后用括号括注英文。`;

function pickCount(intensity) {
  return intensity === 'gentle' ? 2 : intensity === 'hard' ? 4 : 3;
}

/** 把绑定的 OpenMAIC 课堂 PPT 整理成给模型看的逐页对照材料 */
function pptBlock(p) {
  const slides = Array.isArray(p.slides) ? p.slides : [];
  if (!slides.length) return '';
  const lines = [`【本次讲解对应的课件 PPT（OpenMAIC 课堂《${p.pptTitle || '未命名'}》，共 ${slides.length} 页）】`];
  let budget = 9000;
  let shown = 0;
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i] || {};
    const n = Number(s.n) || i + 1;
    const pts = (Array.isArray(s.points) ? s.points : []).map((x) => `  - ${x}`).join('\n');
    const speech = s.speech ? `\n  讲解词：${String(s.speech).slice(0, 420)}` : '';
    const chunk = `第 ${n} 页｜${s.title || `第 ${n} 页`}\n${pts || '  - （这页没有列出要点）'}${speech}`;
    if (budget - chunk.length < 0) break;
    budget -= chunk.length;
    lines.push(chunk);
    shown++;
  }
  if (shown < slides.length) lines.push(`……（第 ${shown + 1} 页以后因篇幅略去）`);
  return lines.join('\n');
}

function transcriptBlock(p) {
  const meta = [];
  if (p.subject) meta.push(`学科：${p.subject}`);
  if (p.topic) meta.push(`主题：${p.topic}`);
  if (p.goal) meta.push(`本讲目标：${p.goal}`);
  if (p.notes) meta.push(`课前要点/课堂笔记：${p.notes}`);
  const ppt = pptBlock(p);
  if (ppt) meta.push(ppt);
  if (Array.isArray(p.memory) && p.memory.length) {
    meta.push(`AI 学生记得你之前在这里的薄弱点（不用特意点破，讲的时候留意）：\n${p.memory.map((m) => `- ${m}`).join('\n')}`);
  }
  if (Array.isArray(p.profile) && p.profile.length) {
    meta.push(`长期学习档案（L3 综合，供参考）：\n${p.profile.map((m) => `- ${m}`).join('\n')}`);
  }
  if (Array.isArray(p.kb) && p.kb.length) {
    meta.push(`参考出处（复盘时可在对应反馈里标注 [K#]）：\n${p.kb.map((k) => `[${k.id}]（${k.src}）${k.text}`).join('\n')}`);
  }
  meta.push(`讲解时长：约 ${Math.round(p.durationSec || 0)} 秒`);
  return `${meta.join('\n')}\n\n【讲稿转写（可能有语音识别错字，按同音理解）】\n${p.transcript}`;
}

export function normalizeFeedback(raw) {
  const fb = raw && typeof raw === 'object' ? raw : {};
  const sc = fb.scores && typeof fb.scores === 'object' ? fb.scores : {};
  const scores = {};
  for (const d of SCORE_DIMS) scores[d.key] = clamp(Math.round(Number(sc[d.key]) || 0), 0, 100);
  const arr = (v) => (Array.isArray(v) ? v : []);
  const out = {
    verdict: String(fb.verdict || '我听完了，但还有些地方没被说服。').trim(),
    praise: String(fb.praise || '').trim(),
    scores,
    understood: arr(fb.understood).map((x) => String(x)).filter(Boolean).slice(0, 6),
    gaps: arr(fb.gaps).filter((g) => g && (g.quote || g.issue)).map((g) => ({
      quote: String(g.quote || '').trim(), issue: String(g.issue || '').trim(), fix: String(g.fix || '').trim(),
    })).slice(0, 5),
    errors: arr(fb.errors).filter((e) => e && (e.quote || e.correct)).map((e) => ({
      quote: String(e.quote || '').trim(), problem: String(e.problem || '').trim(), correct: String(e.correct || '').trim(),
    })).slice(0, 4),
    questions: arr(fb.questions).filter((q) => q && q.q).map((q) => ({
      q: String(q.q).trim(), why: String(q.why || '').trim(), answer: String(q.answer || '').trim(),
      level: q.level === '进阶' ? '进阶' : '基础',
      slide: Number.isFinite(Number(q.slide)) && Number(q.slide) > 0 ? Math.max(1, Math.round(Number(q.slide))) : 0,
    })).slice(0, 6),
    coverage: arr(fb.coverage).filter((c) => c && Number(c.slide) > 0).map((c) => ({
      slide: Math.max(1, Math.round(Number(c.slide))),
      status: ['讲了', '部分', '漏了', '讲错'].includes(c.status) ? c.status : '部分',
      note: String(c.note || '').trim().slice(0, 80),
    })).slice(0, 80),
    next: arr(fb.next).map((x) => String(x)).filter(Boolean).slice(0, 6),
    nextTopic: String(fb.nextTopic || '').trim(),
  };
  // 没有提供 PPT 时（旧反馈 / 未绑定），不要凭模型脑补出 coverage
  if (!Array.isArray(fb.coverage)) out.coverage = [];
  const vals = SCORE_DIMS.map((d) => out.scores[d.key]);
  out.overall = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  return out;
}

function normTranscriptQuote(q, transcript) {
  // 如果模型引用的原话并未出现在转写里，仅做裁剪；不强行篡改（保留模型输出，避免误导）
  return String(q || '').trim();
}

/** 任务一：讲解反馈 */
export async function askFeedback(p) {
  const persona = PERSONA_PROMPT[p.persona] || PERSONA_PROMPT.peer;
  const intensity = INTENSITY_PROMPT[p.intensity] || INTENSITY_PROMPT.medium;
  const n = pickCount(p.intensity);
  const hasPpt = Array.isArray(p.slides) && p.slides.length > 0;
  const messages = [
    { role: 'system', content: `${FEEDBACK_SYSTEM}\n\n【你扮演的学生】${persona}\n【追问强度】${intensity}\n【本次 questions 数量】恰好 ${n} 个。${hasPpt ? '\n【已提供课件 PPT】务必输出 coverage（逐页对照），questions 的 slide 填 PPT 页码。' : '\n【未提供课件 PPT】coverage 输出空数组，不要编造页码。'}` },
    { role: 'user', content: transcriptBlock(p) },
  ];
  const raw = parseJson(await chat(messages, { temperature: 0.55, maxTokens: hasPpt ? 4600 : 3000 }));
  const fb = normalizeFeedback(raw);
  // 没给 PPT 时一律清空页码与覆盖表，避免模型自说自话
  if (!hasPpt) {
    fb.coverage = [];
    fb.questions.forEach((q) => { q.slide = 0; });
  } else {
    const maxN = Math.max(...p.slides.map((s) => Number(s.n) || 0), p.slides.length);
    fb.questions.forEach((q) => { if (q.slide > maxN) q.slide = 0; });
    fb.coverage = fb.coverage.filter((c) => c.slide <= maxN);
  }
  fb.gaps.forEach((g) => { g.quote = normTranscriptQuote(g.quote, p.transcript); });
  return fb;
}

/** 任务二：评判学生对追问的回答（给了 slide 时对照那一页 PPT 判） */
export async function gradeAnswer({ question, reference, answer, topic, why, slide }) {
  const slideBlock = slide && (slide.title || slide.text)
    ? `\n对应 PPT（第 ${slide.n || '?'} 页${slide.title ? ` · ${slide.title}` : ''}）：${String(slide.text || '').slice(0, 700)}\n（判分时优先看回答是否答到这一页 PPT 的要点；参考答案与 PPT 不冲突时两者都算对。）`
    : '';
  const messages = [
    {
      role: 'system',
      content: `你是一位严格但友善的学生，正在听同学回答你刚才提出的追问。请判断他的回答是否真正回答了问题。
输出 JSON：{ "score": 0-100, "verdict": "答对了" | "差一点" | "没答到", "good": "答得好的地方（一句，没有就写空字符串）", "missing": "还缺什么/哪里不准确（一句，答得很好可写空字符串）", "better": "一句更完整的参考答案（≤120 字）" }
评分标准：核心要点都在、表述可以不同 → 85~100；方向对但缺关键限定/少一步 → 60~84；只沾边或答非所问 → 30~59；错误或空白 → 0~29。不要因为字数多就给高分。verdict 必须从「答对了」「差一点」「没答到」中选一个；good、missing、better 一律用简体中文（专业术语可保留英文并括注中文）。只输出 JSON。`,
    },
    {
      role: 'user',
      content: `主题：${topic || '（未注明）'}\n追问：${question}\n${why ? `出题意图：${why}\n` : ''}参考答案要点：${reference || '（无）'}${slideBlock}\n\n学生的回答：\n${answer}`,
    },
  ];
  const raw = parseJson(await chat(messages, { temperature: 0.25, maxTokens: 700 }));
  const score = clamp(Math.round(Number(raw.score) || 0), 0, 100);
  return {
    score,
    verdict: ['答对了', '差一点', '没答到'].includes(raw.verdict) ? raw.verdict : score >= 85 ? '答对了' : score >= 60 ? '差一点' : '没答到',
    good: String(raw.good || '').trim(),
    missing: String(raw.missing || '').trim(),
    better: String(raw.better || '').trim(),
  };
}

/** 任务三：出题（支持自适应难度 / 知识点映射 / 真实误区干扰项 / 24h 冷却 / 保持测试） */
export async function genQuiz({
  topic, subject, notes, kb = [], weak = [], memory = [], profile = [], avoid = [],
  keypoints = [], count = 5, difficulty = 'standard', plan = [], retest = [],
}) {
  const auto = difficulty === 'adaptive';
  const diffText = retest && retest.length
    ? '保持测试：全部出偏难的题（综合应用、边界条件、反例），用来验证已经过门槛的知识点是否还记得'
    : auto
      ? '自适应难度：参考下面的「知识点难度计划」为每个要点升降难度（未考过→适中；分数偏低→基础；≥75 或已过门槛→偏难）'
      : difficulty === 'easy' ? '偏基础，以概念辨析为主' : difficulty === 'hard' ? '偏难，要有综合应用和推理' : '难度适中，概念理解与简单应用并重';
  const messages = [
    {
      role: 'system',
      content: `你是一位经验丰富的出题老师，正在为一名大学生出练习题，检验他是否真正理解了某个主题。
请严格输出 JSON：{ "questions": [ { "type": "choice" 或 "short", "stem": "题干", "options": ["A项","B项","C项","D项"], "answer": 1, "explanation": "解析（为什么选它、其他项错在哪）", "tag": "概念|计算|应用|辨析", "points": 20, "difficulty": "基础"|"进阶"|"挑战", "kp": "本题考查的知识条目原文", "answer": "简答题参考答案", "keyPoints": ["要点1","要点2","要点3"] } ] }

规则：
- 一共恰好 ${count} 题，其中选择题约占 60%（四舍五入），其余为简答题；${diffText}。
- difficulty 逐题标注：基础 / 进阶 / 挑战，必须与上面的难度要求一致。
- kp：如果给了「知识清单」，每题必须挑一条最对应的条目，并把该条目原文一字不改地填进 kp；对不上就给空字符串。
- type 为 "choice" 时：必须给 4 个 options 和整数 answer（正确选项下标 0~3），不要给 keyPoints；干扰项要像真的、有迷惑性，不要明显凑数。如果给了「AI 学生记住的误区 / 常见错误」，优先把它们改写成错误选项或常见错解，让错误选项对应真实错误。
- type 为 "short" 时：不要给 options 和 answer 下标，要给字符串 answer（参考答案 80~180 字）和 keyPoints（3~4 个得分要点关键词组）。
- 每题给 points（总分按 100 分配并大致均衡）与 tag；每题都要有 explanation。
- 题目要考察理解与应用，不要直接照抄笔记原句，不要出偏题怪题；如果提供了“薄弱点”或“长期学习档案”，至少一半的题要针对这些点。
- 如果给了「最近 24 小时出过的题」，本次不要出相同或几乎相同的题（同题冷却）。
- 如果给了「参考资料」，可把用到的资料编号写进 explanation（如「见 [K2]」），但不要编造资料里没有的内容。
- stem 要完整、自洽、无歧义；stem、options、explanation、简答题 answer、keyPoints 与 tag 一律用简体中文（专业术语、公式、代码可保留原语言，首次出现可在中文后用括号括注英文）；kp 必须保留知识清单原文，原文是英文时可以保持英文。
- 【语言】不论参考资料、知识清单或笔记是中文还是英文，都不要把题目或解析改成英文输出。
只输出 JSON 对象，不要输出其他文字。`,
    },
    {
      role: 'user',
      content: [
        `学科：${subject || '（未注明）'}`,
        `主题：${topic}`,
        notes ? `学习笔记/要点：\n${notes}` : '',
        keypoints && keypoints.length ? `知识清单（kp 必须从这些原文里选）：\n${keypoints.map((k, i) => `${i + 1}. ${k}`).join('\n')}` : '',
        plan && plan.length ? `知识点难度计划（每个要点都要覆盖到）：\n${plan.map((p) => `- ${p.kp} → ${DIFF_LABEL_TEXT[p.difficulty] || '适中'}（${p.why || ''}）`).join('\n')}` : '',
        retest && retest.length ? `保持测试目标（只能考这些已经过门槛的要点）：\n${retest.map((k, i) => `${i + 1}. ${k}`).join('\n')}` : '',
        weak && weak.length ? `需要重点检验的薄弱点：\n${weak.map((w, i) => `${i + 1}. ${w}`).join('\n')}` : '',
        memory && memory.length ? `AI 学生记住的误区 / 易错点（用来设计干扰项）：\n${memory.map((m) => `- ${m}`).join('\n')}` : '',
        profile && profile.length ? `长期学习档案（L3 综合）：\n${profile.map((m) => `- ${m}`).join('\n')}` : '',
        avoid && avoid.length ? `最近 24 小时出过的题（不要重复）：\n${avoid.map((s) => `- ${s}`).join('\n')}` : '',
        kb && kb.length ? `参考资料：\n${kb.map((k) => `[${k.id}]（${k.src}）${k.text}`).join('\n')}` : '',
        `题量：${count}，难度：${diffText}`,
      ].filter(Boolean).join('\n\n'),
    },
  ];
  const raw = parseJson(await chat(messages, { temperature: 0.7, maxTokens: 3400 }));
  const list = Array.isArray(raw.questions) ? raw.questions : [];
  const items = [];
  for (const q of list) {
    if (!q || !q.stem) continue;
    const type = q.type === 'short' ? 'short' : 'choice';
    let kp = String(q.kp || '').trim();
    if (kp && keypoints.length) {
      kp = keypoints.find((k) => k === kp) || keypoints.find((k) => kp.includes(k) || k.includes(kp)) || '';
    } else {
      kp = '';
    }
    const diffRaw = String(q.difficulty || '').trim();
    const difficulty = /挑战|难|hard/i.test(diffRaw) ? 'hard' : /基础|易|easy/i.test(diffRaw) ? 'easy' : 'medium';
    const item = {
      id: uid('q'), type, stem: String(q.stem).trim(), kp, difficulty,
      explanation: String(q.explanation || '').trim(),
      tag: String(q.tag || (type === 'short' ? '简答' : '概念')).trim(),
      points: Number(q.points) > 0 ? Math.round(Number(q.points)) : Math.round(100 / Math.max(list.length, 1)),
    };
    if (type === 'choice') {
      const opts = Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4) : [];
      if (opts.length < 2) continue;
      item.options = opts;
      item.answer = clamp(Math.round(Number(q.answer)) || 0, 0, opts.length - 1);
    } else {
      item.answer = String(q.answer || '').trim();
      item.keyPoints = Array.isArray(q.keyPoints) ? q.keyPoints.map((k) => String(k)).filter(Boolean).slice(0, 5) : [];
    }
    items.push(item);
  }
  if (!items.length) throw new AIError('这次没有生成出有效的题目，请再试一次。');
  // 归一化分值到 100
  const total = items.reduce((a, it) => a + it.points, 0) || 1;
  items.forEach((it) => { it.points = Math.max(1, Math.round((it.points / total) * 100)); });
  return items;
}

const DIFF_LABEL_TEXT = { easy: '基础', medium: '进阶', hard: '挑战' };

/** 任务四：批量批改简答题 */
export async function gradeQuiz({ items, answers, topic }) {
  const shortItems = items.filter((it) => it.type === 'short');
  const messages = [
    {
      role: 'system',
      content: `你是一位严格但公正的阅卷老师。请对照参考答案和得分要点，给学生每道简答题打分并写一句点评。
输出 JSON：{ "results": [ { "id": "题目id", "score": 0-100, "verdict": "答对了" | "差一点" | "没答到", "comment": "一句点评（≤60 字，指出对在哪/缺什么）" } ] }
评分：核心要点齐全（表述不同也算对）85~100；缺一个关键点 60~84；只沾边 30~59；错误或空白 0~29。意思对但用词不同必须算对，不要求背诵原文。verdict 必须从「答对了」「差一点」「没答到」中选一个；comment 一律用简体中文（专业术语可保留原语言）。只输出 JSON。`,
    },
    {
      role: 'user',
      content: `主题：${topic || '（未注明）'}\n\n待批改：\n${shortItems.map((it) => `【${it.id}】题目：${it.stem}\n参考答案：${it.answer || '（无）'}\n得分要点：${(it.keyPoints || []).join('；') || '（无）'}\n学生回答：${(answers[it.id] || '').trim() || '（未作答）'}`).join('\n\n')}`,
    },
  ];
  const raw = parseJson(await chat(messages, { temperature: 0.2, maxTokens: 1200 }));
  const list = Array.isArray(raw.results) ? raw.results : [];
  const out = {};
  for (const r of list) {
    if (!r || !r.id) continue;
    const score = clamp(Math.round(Number(r.score) || 0), 0, 100);
    out[r.id] = {
      score,
      verdict: ['答对了', '差一点', '没答到'].includes(r.verdict) ? r.verdict : score >= 85 ? '答对了' : score >= 60 ? '差一点' : '没答到',
      comment: String(r.comment || '').trim(),
    };
  }
  return out;
}

/** 任务五：手写笔记识别（多模态模型看图转文字） */
export async function ocrHandwriting(dataUrl, { hint = '' } = {}) {
  const messages = [
    {
      role: 'system',
      content: `你是一位细心的笔记识别助手，专门把手写或印刷的课堂笔记图片转成文字。
规则：
- 逐字转写图片里的内容，保留原有的换行、分点、编号和层级。
- 数学公式、符号用 LaTeX（$...$）表示；普通文字不要加多余标记。
- 表格改写成简洁的逐行文字；示意图只用一句简短的话注明（如「[示意图：……]」）。
- 字迹看不清的地方写「□」占位，不要猜、不要脑补，也不要解释或补充图片里没有的内容。
- 只输出转写出来的文字本身。`,
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: hint ? `请转写这张笔记图片。${hint}` : '请转写这张笔记图片。' },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    },
  ];
  const text = await chat(messages, { json: false, temperature: 0.1, maxTokens: 2200 });
  return String(text || '').trim();
}

/** 任务六：把 OpenMAIC 课堂的大纲/笔记整理成「知识清单」 */
export async function digestClass({ raw, title, subject, goal }) {
  const messages = [
    {
      role: 'system',
      content: `你是一位会做课堂笔记的学霸助教。学生刚从 OpenMAIC 的 AI 课堂里出来，把课堂大纲 / 讲义 / 笔记 / 测验题复制了下来（可能夹着格式噪声）。请把它整理成这节课的「知识清单」，用来检验他是否真懂，以及之后出题和讲评。
要求：
- 严格输出 JSON：{ "keypoints": ["...", ...] }
- 5~10 条，按课堂顺序；每条是一句完整、可检验的陈述（例如「熵增原理只适用于孤立系统，过程方向是状态数增加的方向」），不要只写名词，也不要写「本节课介绍了……」这类空话。
- 保留关键定义、成立条件、公式（用纯文本或 LaTeX）、常见易错点；不要编造原文没有的内容。
- 每条 ≤ 60 字，用简体中文；课堂材料是英文时也要翻译成中文陈述（专业术语可保留英文并括注中文）；只输出 JSON，不要输出其他文字。`,
    },
    {
      role: 'user',
      content: [
        `学科：${subject || '未注明'}`,
        `主题：${title || '未注明'}`,
        goal ? `学习目标：${goal}` : '',
        '【课堂材料】',
        String(raw || '').slice(0, 6000),
      ].filter(Boolean).join('\n'),
    },
  ];
  const out = parseJson(await chat(messages, { temperature: 0.3, maxTokens: 1400 }));
  const list = Array.isArray(out.keypoints) ? out.keypoints.map((x) => String(x).trim()).filter(Boolean) : [];
  if (!list.length) throw new AIError('这次没整理出要点，请换一段更完整的课堂内容再试。', 'parse');
  return list.slice(0, 12);
}
