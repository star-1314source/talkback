# DeepTutor 学习中枢 · 接入说明（v2.2）

> 目标：**用本机的 DeepTutor 当骨架**，讲回去 TalkBack 和 OpenMAIC 都接进去——
> 接入的数据不是另存一份，而是写进 DeepTutor 的原生存储（知识库 / 三层记忆 / 笔记本），
> 被 DeepTutor 真正处理（切块、建索引、RAG 检索、带引用）；DeepTutor 里的数据也能被其他项目读走。
>
> 说明：本文提到的 `学习中枢后台/`、`启动OpenMAIC.bat`、`scripts/hub-watch.mjs` 等都是作者本机另配的脚本，**不在本仓库内**；这一整套联动是可选的，只装 TalkBack 不需要它们。

---

## 1. 整体架构

```
┌──────────────────────┐        ┌──────────────────────────────────────────────┐
│ 讲回去 TalkBack :8788 │        │            DeepTutor 后端 :8001               │
│  （app/js/hub.js）    │        │   hub 模块：/api/hub/*                        │
│  档案页「学习中枢」    │──POST──▶│   POST /api/hub/ingest/talkback               │
│  · 自动同步（默认开）  │  talkback│      ├─▶ 知识库  hub-tb-<unitId>（6 类文档）   │
│  · 手动「同步全部」    │        │      ├─▶ 三层记忆 L1 trace / L2 talkback.md / L3 preferences.md
│  写题 / 讲评           │◀──GET───│      ├─▶ 笔记本「讲回去 · 错题本」（错题 + 订正）│
│  mergedContext 合并    │ context │      └─▶ 中枢索引（掌握度 / 错题快照 / 文档 hash）│
└──────────────────────┘        │                                              │
┌──────────────────────┐        │   POST /api/hub/ingest/openmaic               │
│ OpenMAIC :3000        │        │      ├─▶ 知识库  hub-om-<classId>（或并入专题库）│
│ PostgreSQL            │        │      ├─▶ L2 openmaic.md                       │
│ 课堂 = document_stages │        │      └─▶ 笔记本「OpenMAIC · 课堂笔记」         │
│   + outlines + scenes │        │                                              │
└─────────┬────────────┘        └──────────────────────────────────────────────┘
          │ 每 15 秒扫描 updated_at
   scripts/hub-watch.mjs ──POST /api/hub/ingest/openmaic──▶（每节课自动同步回去）
```

**双向共用同一份数据**：其他项目 → 写进 DeepTutor 原生存储 → 讲回去出题 / 讲评（或任何其他项目）再从
`GET /api/hub/context` 读回来。DeepTutor 侧实现见它的 `docs-for-dev/HUB.md`。

---

## 2. 数据去哪儿了

### 2.1 讲回去 TalkBack → DeepTutor

推送内容（`buildSnapshot()`）：每个专题的标题 / 学科 / 目标 / 笔记 / 知识清单 / 课程资料 / 要点掌握分（`kpStats`）/ 关联的错题、讲回去报告、测验 / 该专题的记忆；外加全局长期偏好 `profile.note`。

| 讲回去的数据 | DeepTutor 里的落点 | 说明 |
| --- | --- | --- |
| 知识清单 + 掌握情况 | 知识库 `knowledge-list-*.md` | 每条要点打分、门槛是否通过、待保持测试状态 |
| 课程资料 | 知识库 `material-*.md` | 每条资料一篇 |
| 自由笔记 | 知识库 `notes-*.md` | — |
| 讲回去报告 | 知识库 `report-*.md` | 评分、总评、五维分、逐条缺口 / 错误 / 追问、讲稿原文 |
| 错题 | 知识库 `wrongs-*.md` + 笔记本「讲回去 · 错题本」 | 笔记本里一条错题一条记录（题型 `question`，带正确答案 / 解析 / 我的答案 / 是否订正，关联 `kb_name`） |
| 学习记忆（盲点 / 误区） | 三层记忆：L1 `trace/talkback/<日期>.jsonl` → L2 `L2/talkback.md` | 每条记忆一条 L1 证据事件（`TraceEvent("talkback","memory")`），L2 按专题分节，文本带「提醒：纠正」；记忆被删除时对应 L2 条目也标 stale 删除 |
| 长期偏好 | L3 `L3/preferences.md` | `profile.note` → 一条偏好“讲回去偏好：…” |
| 掌握度 / 错题快照 | 中枢索引 `data/user/hub/index.json` | 每个专题的 `mastery`（要点分数 / 门槛 / 保持测试到期）、`mistakes` 列表 |

> 文档是**内容寻址**的：每篇文档按内容 hash 记录在索引里，只把新增 / 变化的文档推给知识库；
> 记忆条目也按条目 id 增量 add / edit / delete；重复同步是幂等的（0 篇新增、记忆无变化）。

### 2.2 OpenMAIC 课堂 → DeepTutor（每节课自动同步回去）

OpenMAIC 的课堂存在 PostgreSQL 的 `document_stages`（名称 / 时间）、`document_outlines`（逐幕大纲）、`document_scenes`（每幕的讲解动作与内容）里。`scripts/hub-sync-lib.mjs` 把它们整理成：

| 产物 | 内容 |
| --- | --- |
| `openmaic-outline-*.md` | 逐幕大纲：标题、类型、要点、教学目标、描述 |
| `openmaic-scenes-*.md` | 逐幕讲义：要点 + 讲解文字稿 + 画面文字 |
| `openmaic-notes-*.md` | 按幕汇总的要点笔记 |
| `openmaic-transcript-*.md` | 按幕拼接的课堂文字稿 |

落到 DeepTutor：独立知识库 `hub-om-<stageId>`；若课堂标题与已有讲回去专题高度相似（二元组覆盖率 ≥ 0.5），自动并入该专题知识库；L2 `L2/openmaic.md` 写一条“课堂「标题」：摘要”；笔记本「OpenMAIC · 课堂笔记」写一条课堂记录（大纲 / 讲义 / 笔记 / 文字稿摘要）。

---

## 3. 自动同步

### 3.1 讲回去 → DeepTutor：保存即推送

- 入口：`app/js/hub.js` 的 `scheduleAutoSync()`，由 `store.js` 的保存钩子 `setPersistHook` 触发——任何走 `save()` / `saveNow()` 的本地保存（新增 / 更新讲回去报告、交卷、错题订正、新增 / 删除记忆、知识清单 / 资料 / 笔记 / 标题改动、偏好设置…）都会通知它。
- 节奏：安静 **2.5 秒**后（`debounce`）执行；若上一次推送还没完，再等一拍。
- **内容签名去重**：推送前用 `buildSnapshot()` 的内容做签名，与上次成功推送的 `state.hub.lastSig` 相同就直接跳过——没有真正变化不会反复打接口。
- 失败静默：DeepTutor 没开或报错时只把原因记在 `state.hub.autoError`（档案页卡片会提示“上次没连上，稍后自动重试”），不影响本地保存。
- **打开页面自动补推**：`startAutoSync()` 在 `app.js` 启动时立即检查一次——之前没推过的、上次推送失败的、或换浏览器 / 清缓存后重新打开的数据，不用点「立即同步」也会自动补上；`online`、窗口重新获得焦点、页面重新可见时也会顺便检查（内容签名没变就直接跳过，开销很小）。
- **失败自动重试**：推送失败会清空 `lastSig`（避免被“签名没变”挡住），并在 15 秒 → 30 秒 → 60 秒（封顶）后自动重试，成功后清零；期间页面一直开着就不用手动干预。
- 开关：档案页「DeepTutor 学习中枢」卡片里的 **自动同步** 复选框（`state.settings.hubAuto`，默认开启）。关掉后仍可手动点「同步全部专题到 DeepTutor」。
- 手动同步成功后也会更新 `lastSig`，不会立刻被自动同步再推一遍。

### 3.2 OpenMAIC → DeepTutor：`scripts/hub-watch.mjs` 守护进程

- 每 `--interval` 秒（默认 15 秒）查询 OpenMAIC 的课堂表，对比 `data/deeptutor-hub-sync.json` 里每节课上次同步时的 `updated_at` 与修订号 `rev`（`document_stage_revision`）：
  - **新生成 / 有更新**的课 → 整理载荷 → `POST /api/hub/ingest/openmaic` → 成功后写状态；
  - 只改了某一幕场景、`updated_at` 没动的编辑，靠 `rev` 变化也能被发现（旧库没有修订号表时退回只看 `updated_at`）；
  - 没变化的课 → 跳过（不重复推）；
  - 已删除的课 → 移出状态；
  - 失败 → 不写状态，下一轮自动重试。
- DeepTutor 没开时安静等待（最多每 2 分钟记一次日志），DeepTutor 起来后自动补推。
- 单实例锁 `data/deeptutor-hub-sync.lock`（PID 存活判断），重复启动不会跑两份；日志写 `data/deeptutor-hub-sync.log`（自动截断保留最近约 2000 行）。
- 启动方式：
  - 双击 `启动OpenMAIC.bat`（已加第 **[4/4]** 步，自动启动 `OpenMAIC-HubSync` 窗口）；
  - 或手动：`node scripts/hub-watch.mjs`（`pnpm hub:watch`），后台运行：
    `START /MIN node scripts\hub-watch.mjs`。
- 手动批量 / 单课同步仍可用：`node scripts/hub-export.mjs --list | --all | --stage <id> [--dry-run] [--hub URL]`（`pnpm hub:export` = `--all`）。

---

## 4. DeepTutor → 其他项目：统一读取接口

| 接口 | 用途 |
| --- | --- |
| `GET /api/hub/context?unitId=<专题>&q=<查询>&k=4&surfaces=talkback,openmaic,chat` | **主读取口**。`unitId` 可以是讲回去专题 id，也可以是 OpenMAIC 课堂的 classId（`stage-…`，返回 `kind:"class"`）。返回 `kb`（知识库命中：优先 DeepTutor RAG，`engine:"deep-tutor-rag"`；失败 / 未建索引时降级镜像词法检索，`engine:"lexical"`）、`memory`（`entries` 带 surface / section / text / refs 引用，指定专题 / 课堂时优先只留与它相关的条目；`L2` 原文；`L3` 偏好）、`mastery`（要点分数 / 门槛 / 保持测试）、`mistakes`、`linkedKbs` |
| `GET /api/hub/export?unitId=<专题或课堂>` | 导出单个专题 / 课堂（索引行 + 镜像文档 + 偏好）；不传 `unitId` 导出全部索引 |
| `GET /api/hub/units` | 专题 / 课堂总览与同步统计 |
| `GET /api/hub/health` | 健康检查与计数 |
| `DELETE /api/hub/units/<专题>` | 删除专题的索引项、知识库与镜像 |

讲回去里怎么用（`hub.js` 的 `mergedContext()`）：

- 写题（`views/practice.js` `startGenerate`）与讲评（`views/studio.js` `askFeedback` 调用处）先把本地的知识块 / 记忆 / 画像准备好，再 `GET /api/hub/context?unitId=…&q=…&k=…` 拉中枢上下文，合并成与 `ai.js` 同构的三段：
  - `kb: [{id:'H1', src:'DeepTutor · <文档>（向量检索）', text}]`（本地的 `K#` 保留，中枢的用 `H#`）
  - `memory: ['【DeepTutor 学习中枢】〔讲回去〕[盲点] …', …]`
  - `profile: ['【DeepTutor 长期画像】讲回去偏好：…', …]`
- 合并结果分别交给 `genQuiz` / `askFeedback`（它们内部用 `[K#]` 标注依据），不会破坏本地引用机制。
- 中枢不可达或没有该专题数据时 `mergedContext` 原样返回本地上下文（`usedHub:false`），出题 / 讲评照常工作。

---

## 5. 启动顺序与端口

### 5.1 一键后台守护（推荐）

整套服务可以收编成一个后台程序：**`学习中枢后台/`**（属于本机另配的守护脚本，**不在本仓库内**；主程序 `hubd.py`，纯 Python 标准库、无窗口后台运行）。

| 双击文件 | 作用 |
| --- | --- |
| `启动学习中枢.bat` | 在后台按顺序拉起下表 1–6 全部组件（含 PostgreSQL 与自动同步守护），全部就绪后打开讲回去页面；自动接管之前手动启动的同端口进程 |
| `停止学习中枢.bat` | 按依赖倒序停止全部服务并退出守护（PostgreSQL 优雅关闭） |
| `重启学习中枢.bat` | 停止后重新启动并打开页面 |
| `查看学习中枢状态.bat` | 看守护状态、每个服务 PID / 重启次数 / 实时健康 |
| `开启开机自启.bat` / `关闭开机自启.bat` | 登录后是否自动拉起（默认未开启） |

守护会每 3 秒巡检：服务退出自动重启，健康检查连续 5 次失败才重启；日志在 `学习中枢后台/logs/`。命令行等价：`python hubd.py start --open | stop | status | restart | logs <服务名>`。

### 5.2 手动分步（守护内部也是按这个顺序）

| 顺序 | 服务 | 端口 | 命令 / 方式 |
| --- | --- | --- | --- |
| 1 | 本地嵌入服务（可选，想用 DeepTutor RAG 就要） | 8011 | `DeepTutor/.venv/Scripts/python.exe scripts/hub_local_embed.py --port 8011` |
| 2 | DeepTutor 后端 | 8001 | `DeepTutor/.venv/Scripts/python.exe -m deeptutor_cli.main serve --port 8001` |
| 3 | DeepTutor 前端（可选，看它的原生页面） | 3782 | `cd DeepTutor/web && npm run dev -- -p 3782`（或 `node scripts/dev.mjs -p 3782`） |
| 4 | OpenMAIC | 3000 | 双击 `OpenMAIC/启动OpenMAIC.bat`（含 PostgreSQL 5432） |
| 5 | OpenMAIC 自动同步守护 | — | 由第 4 步的 bat 自动启动；或 `node OpenMAIC/scripts/hub-watch.mjs` |
| 6 | 讲回去 TalkBack | 8788 | `cd TalkBack && python server.py --open` |

> 最小可用组合：**2 + 4 + 5 + 6**（不配嵌入时 1 也可以不跑，知识库会停在 `raw_only`、检索走词法兜底）。
> DeepTutor 的模型密钥与嵌入配置在它自己的设置里（`DeepTutor/data/user/settings/`，`data/` 已被 `.gitignore` 忽略，不会提交）。

---

## 6. 降级与边界（如实说明）

| 情况 | 行为 |
| --- | --- |
| DeepTutor 没启动 | 讲回去自动同步静默跳过并记录 `autoError`；OpenMAIC 守护进程安静等待重试；写题 / 讲评只用本地上下文 |
| DeepTutor 没有可用嵌入模型 | 专题 / 课堂文档仍写进 DeepTutor 知识库目录（镜像），状态记为 `raw_only`，`/api/hub/context` 改用镜像的中文二元组词法检索（`engine:"lexical"`）；配好嵌入后再推一次会触发全量重试并建索引 |
| 本地嵌入服务没启动，但 DeepTutor 已配嵌入 | 索引请求失败 → 同样降级 `raw_only`，下次同步（自动或手动）重试 |
| 课堂标题和专题标题不相似 | 不强行并入，建独立课堂库 `hub-om-<stageId>`；可用 `--map stageId=unitId` 手动指定并入 |
| OpenMAIC 的课堂删除 | 守护进程只从同步状态里移除，不会自动删 DeepTutor 里的课堂库（避免误删） |
| 认证 / 安全 | DeepTutor 默认 `AUTH_ENABLED=false`，hub 接口供本机各项目调用；如果要暴露到局域网 / 公网，请先在 DeepTutor 里开启鉴权（路由已声明 `auth: "learning"`） |
| 本地嵌入模型 | `DeepTutor/models/bge-small-zh-v1.5/`（约 95 MB，6 个文件）需单独下载，**未入库**；`scripts/hub_local_embed.py` 用 FastEmbed ONNX 推理，零外网调用 |
| 宿主安全删除钩子 | 某些宿主终端会在 Python 进程里挂「安全删除」钩子，数据库知识库重建版本目录时一次删除文件数 ≥50 会被中断（日志出现 `[safe-delete] ...`）；用普通终端或带 `CODEBUDDY_SAFE_DELETE_ENABLED=0` 的环境启动 DeepTutor 即可 |

---

## 7. 怎么验证（可复跑）

端到端验证脚本（Playwright + 真实服务）放在本机测试目录下（`_tb_hub_e2e.mjs`、`_tb_hub_autosync.mjs`、`_tb_hub_practice.mjs`，结果 JSON 与截图同目录，**不在本仓库内**），运行时需要 1/2/4/5/6 都在线：

| 脚本 | 验证内容 | 最近结果 |
| --- | --- | --- |
| `_tb_hub_e2e.mjs` | 档案页学习中枢卡片 → 检测连接 → 手动同步；DeepTutor 知识库 `indexed`、掌握度快照（2 要点 / 1 过门槛 / 平均 68.5）、RAG 命中、L2/L3、错题本、`mergedContext` 合并与类型契约；390px 无横向溢出；0 控制台错误 | 31/31 PASS |
| `_tb_hub_autosync.mjs` | 新增记忆后不点按钮自动推送（`lastResult.auto=true`、DeepTutor 可见）；内容没变不重复推；关闭开关后不推；重新开启自动补推 | 11/11 PASS |
| `_tb_hub_bootsync.mjs` | 打开页面不做任何点击 / 保存就自动补推；内容没变时刷新不重复推；推送失败后自动重试成功（15 秒后）；页面无脚本报错 | 8/8 PASS |
| `_tb_hub_practice.mjs` | 写题页真实触发 AI 出题：先请求 `/api/hub/context?unitId=…`，提示词里出现 `DeepTutor · 文档`、`【DeepTutor 学习中枢】`、`【DeepTutor 长期画像】`；`askFeedback` 用同一套合并上下文出五维评分与追问 | 9/9 PASS |
| `node OpenMAIC/scripts/hub-export.mjs --all` | 把 OpenMAIC 现有 30 节课全部推送进 DeepTutor | 30/30 indexed，0 失败 |
| `node OpenMAIC/scripts/hub-watch.mjs --once` | 自动同步首轮状态初始化；之后改任一课堂的 `updated_at`，5 秒内被自动检测推送；单实例锁生效 | 通过（日志见 `OpenMAIC/data/deeptutor-hub-sync.log`） |

手动导出与自动守护共用 `OpenMAIC/scripts/hub-sync-lib.mjs` 的载荷生成逻辑；全量同步日志与守护日志也在验证目录（`OpenMAIC_全量同步日志.txt`、`OpenMAIC_自动同步守护日志.txt`）。

---

## 8. 排错

| 现象 | 检查 |
| --- | --- |
| 启动守护后某个服务一直「等待自动重启」 | `python hubd.py logs <服务名>` 看它的日志；修复后守护会自动重试，无需重启守护 |
| 档案页提示「连接失败」 | DeepTutor 后端是否在 8001 端口运行；点「检测连接」看 `/api/hub/health` 是否返回 `app: "deeptutor-hub"` |
| 同步成功但 `status: raw_only` | DeepTutor 是否配置了嵌入；本地嵌入服务 8011 是否在线；配好后重同步 |
| 出题 / 讲评没有用到中枢（`usedHub` 为 false） | 该专题是否已同步；`/api/hub/context?unitId=…` 是否返回数据；浏览器控制台是否有跨域错误（DeepTutor 默认允许本机来源） |
| OpenMAIC 新课堂没自动进 DeepTutor | `node OpenMAIC/scripts/hub-watch.mjs --once` 手动跑一轮看日志；确认 `data/deeptutor-hub-sync.log`；确认 OpenMAIC 的 PostgreSQL 在 5432 |
| 想强制全量重推 | 讲回去：点「同步全部专题到 DeepTutor」；OpenMAIC：`node scripts/hub-watch.mjs --once --reset` 或在 bat 里重启 HubSync 窗口 |
