# 剪藏独立标签库与 AI 自动打标设计方案

> 状态：已批准（2026-12-28，按用户确认的「路线 1：把剪藏做成独立标签库 + AI 自动打标」执行）

## 1. 背景与痛点（Intent & Why）

当前 Any Reader 的剪藏能力在书架上仅表现为名为 `剪藏/` 的普通文件夹：
- 点开后像一本没有章节结构的普通书，所有文章按日期前缀扁平堆在 `SidebarTree` 里（如 `2026-12-25-xxx-id.md`）。
- 剪藏超过几十篇后，不同主题混杂在一起，用户既无法按主题回顾，也缺乏在宽屏下筛选和检索的视图，最终变成“只进不出、多了就不找了”的黑洞。
- 现有 `ClipPanel`（420px 侧边抽屉）虽然支持来源筛选与当前页关键词过滤，但搜索局限在已加载的 50 条以内，且缺少主题标签维度与自动化归类手段。

本方案将「剪藏」从一本扁平杂书升级为**独立的标签化剪藏库**，并用线上已配置的 AI 模型实现**低阻力自动打标**，同时保持 R2 文件路径不变以零风险保护所有既有阅读进度、划线摘录与双语翻译缓存。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
1. **书架级独立剪藏库视图（`ClipsLibraryView`）**：
   - 在书架页顶栏提供「书架 / 剪藏 / 摘录」视图切换；书架上的「剪藏」入口卡片点击后直接进入全页剪藏库（不再当普通书打开）。
   - 剪藏库支持按标签（单选或多选交集、`未打标`）、状态（待读 / 已归档）、阅读进度（全部 / 未读 / 在读 / 已读完）、来源（全部 / 网页 / 公众号 / X / 失败）与服务端关键词搜索组合检索。
2. **扁平多标签系统（每篇 0–5 个）**：
   - 支持收藏时预填标签、卡片内联增删标签（自动补全复用已有标签）、点击标签一键筛选，以及轻量标签管理（重命名/合并、删除）。
3. **AI 自动打标（复用已有标签库，避免标签爆炸）**：
   - 抓取保存正文成功后自动为无手动标签的文章打 1–3 个标签；优先复用用户已有标签库。
   - 支持单篇按需「AI 打标 / 重新打标」与剪藏库内对存量无标签文章的一键批量补标。
4. **按标签阅读的「虚拟主题合集」**：
   - 从剪藏库选中某个标签进入某篇文章阅读时，左侧 `SidebarTree` 与底部 `ChapterNav` 切换为该标签下的同主题文章列表（显示文章可读标题而非日期文件名），并支持直接切换其他标签或切回全部剪藏。
5. **保留轻量抽屉 `ClipPanel`**：
   - 阅读页顶栏「稍后阅读」继续作为快速收藏/切篇抽屉，共享标签展示与编辑能力，并提供「进入完整剪藏库」入口。

### 非目标（Non-Goals）
- 不将剪藏文件按分类拆分为 R2 子目录（如 `剪藏/AI/...`）；所有剪藏正文仍存于 `剪藏/` 下。
- 不做多层嵌套标签树（如 `技术/后端/Go`）或自定义颜色调色板管理。
- 不做全文正文内容倒排索引（FTS5 全文搜索留作后续独立迭代；本次服务端搜索覆盖标题、域名/URL 与标签）。
- 不做自动把 Markdown frontmatter 回写到 R2 的双向同步（标签权威数据源为 D1）。

### 反目标（Anti-Goals）
- **禁止因 AI 打标失败、超时或未配置 `AI_API_KEY` 导致剪藏抓取任务失败**：AI 打标必须完全 best-effort、独立捕获异常。
- **禁止静默覆盖用户已手动设置的标签**：自动抓取流程中若文章已有 `source = 'user'` 标签，不得覆盖；仅用户显式点击「AI 重新打标」时可补充或替换 AI 标签。
- **禁止破坏任何既有 `doc_path` 关联**：不修改 `clips.file_path` 命名规则，确保 `reading_progress`、`annotations`、`qa_history`、`translations`、`translation_jobs` 零迁移、零失效。
- **禁止在书架「剪藏」入口卡片上直接暴露一键整库删除按钮**：防止误删全部剪藏记录与资产（单篇删除仍在剪藏库/抽屉内二次确认操作）。

---

## 3. 核心架构与数据模型

### 3.1 D1 迁移：`migrations/0006_clip_tags.sql`
```sql
-- Multi-tag taxonomy for web clips (single Owner).
CREATE TABLE IF NOT EXISTS clip_tags (
  clip_id    TEXT NOT NULL,
  tag        TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (clip_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_clip_tags_tag ON clip_tags(tag, clip_id);
CREATE INDEX IF NOT EXISTS idx_clip_tags_clip ON clip_tags(clip_id);
```
> 工程判断（我的默认决定）：不依赖 SQLite `PRAGMA foreign_keys` 是否默认开启，所有删除剪藏路径（`deleteClip`、`deleteLibraryFile`、`deleteLibraryFolder`）均显式执行 `DELETE FROM clip_tags WHERE clip_id ...`，且在 D1 表不存在的旧测试环境下沿用 `isNoSuchTableError` 优雅降级。

### 3.2 标签规范化与上限（`src/shared/clips.ts`）
- 常量：`MAX_CLIP_TAGS = 5`，`MAX_CLIP_TAG_LENGTH = 24`。
- `normalizeClipTag(raw: string): string | null`：
  1. 去除控制字符，去掉首尾空白及开头连续 `#`；
  2. 将内部连续空白折叠为单个空格；
  3. 长度不在 `1..24` 返回 `null`；允许技术常用斜杠（如 `CI/CD`、`UI/UX`、`AI/ML`），拒绝换行/控制字符；
  4. 保留中英文原样展示，但去重与已有标签匹配时按 `tag.toLowerCase()` 归并——若已有标签库存在忽略大小写相同的标签（例如已有 `AI`，输入 `ai`），复用已有写法 `AI`。
- `normalizeClipTagList(raw: unknown, existingTags?: string[]): string[]`：清洗、忽略大小写去重、优先复用已有拼写、截断至最多 5 个。

### 3.3 共享类型扩展（`src/shared/clips.ts`）
```ts
export type ClipTagSource = 'user' | 'ai';

export interface ClipTagSummary {
  name: string;
  count: number;
}

// ClipRecord 新增：
tags?: string[]; // 始终按写入顺序/字母序返回，默认 []

// ClipsResponse 扩展：
export interface ClipsResponse {
  clips: ClipRecord[];
  counts?: { active: number; archived: number; untagged?: number; untaggedReady?: number };
  tags?: ClipTagSummary[];
  hasMore?: boolean;
}
```
> 工程判断：保持 `tags?: string[]` 可选以完全兼容既有单测构造的 `ClipRecord` 对象；服务端始终返回 `tags: string[]`（空数组而非 `undefined`）。

---

## 4. 后端 API 与 AI 自动打标设计

### 4.1 列表与服务端筛选：`GET /api/clips`
在保留完全向后兼容（无参数时仍返回默认 50 条待读）的前提下，扩展查询参数：

| 参数 | 取值与语义 |
| --- | --- |
| `archived` | 省略=`active`（`archived_at IS NULL`）；`only`=`archived`（`archived_at IS NOT NULL`）；`1`=`all`（兼容旧行为） |
| `tag` | 支持重复传参（`?tag=AI&tag=架构`，**不做逗号拆分**以兼容含标点/斜杠的标签名）；多个标签取 **AND 交集**（匹配同时包含这些标签的文章） |
| `untagged` | `untagged=1` 表示筛选没有任何标签的文章（独立布尔参数，避免魔法保留字冲突；与 `tag` 同时存在时优先按 `untagged=1` 处理） |
| `hasFile` | `hasFile=1` 仅返回已保存正文（`file_path != ''`）的可阅读文章（供阅读器侧边栏与批量补标使用） |
| `q` | 关键词（最长 100 字），服务端 `LIKE` 大小写不敏感匹配 `title`、`source_url` 或该文章关联的任意 `clip_tags.tag` |
| `source` | `web` / `wechat` / `x`（在 SQL 中按 `source_url` 域名条件过滤，与 `detectClipSourceKind` 规则一致） |
| `status` | `failed`（筛选抓取失败项） |
| `read` | `unread`（**要求 `file_path != ''`** 且无进度或 `fraction <= 0`，不混入 `queued`/`processing`/`failed` 无正文项）/ `reading`（`file_path != ''` 且 `0 < fraction < 0.98`）/ `done`（`file_path != ''` 且 `fraction >= 0.98`），通过 `LEFT JOIN reading_progress` 在 SQL 层精准过滤与分页 |
| `limit` / `offset` | 沿用现有分页（默认 `limit=50`，上限 `200`） |

**返回中的 `counts` 与 `tags` 汇总口径（我的默认决定）**：
- `counts`: `{ active, archived, untagged, untaggedReady }` 统计当前库总待读数、总已归档数，以及**当前归档态（待读或已归档）下**的未打标总数（`untagged`）与其中已保存正文可 AI 补标的文章数（`untaggedReady`）。前端「未打标 (N)」展示 `untagged`，「AI 补标未分类 (N)」展示并仅针对 `untaggedReady`（拉取 `untagged=1&hasFile=1`），避免失败项导致补标按钮永远清零不了。
- `tags`: 返回**当前归档态（`active` 或 `archived`）下**所有标签及文章数，按 `count DESC, tag ASC` 排序，让用户切换「待读 / 已归档」时看到的标签计数与真实可见文章严格一致。

### 4.2 标签写接口（全部 `requireOwner` + `allowedOrigin` 同源校验）
1. `POST /api/clips`：
   - 请求体新增可选 `tags?: string[]`。
   - 新建剪藏时若传入有效标签，写入 `clip_tags`（`source = 'user'`）；重复提交已存在 URL 时不覆盖已有标签，若传入新标签则合并追加至上限 5 个。
2. `PUT /api/clips/:id/tags`：
   - 请求体：`{ tags: string[] }`。
   - 规范化并复用已有大小写写法，最多 5 个；在单次 `db.batch` 中替换该 `clip_id` 的标签（均标记为 `source = 'user'`）并更新 `clips.updated_at`。
   - 返回：`{ clip }`（含最新 `tags`）。
3. `POST /api/clips/:id/auto-tag`：
   - 触发单篇 AI 自动打标：要求 `isAiConfigured(env)`（否则返回 `503` 提示未配置 AI）、文章存在且已有 `file_path`（否则返回 `400` 提示正文尚未保存）。
   - 从 R2 读取正文（去 frontmatter 后取前 4000 字符），结合标题、来源域名与当前高频已有标签（Top 60）调用 AI 生成 1–3 个标签。
   - 合并策略：**保留文章已有的手动标签**（`source = 'user'`），清空旧的 `source = 'ai'` 标签后写入新生成的 AI 标签，总计不超过 5 个。
   - 返回：`{ clip, addedTags: string[] }`。
4. `PATCH /api/clip-tags`：
   - 请求体：`{ from: string, to: string }`（避免路径参数对 `CI/CD` 等含 `/` 标签的边缘编码风险）。
   - 规范化 `to`；使用 `INSERT OR IGNORE` 将旧标签关联迁移到 `to` 并删除旧标签行（天然支持**重命名**与**将两个近义标签合并为一个**！）。
   - 返回：`{ ok: true, from, to }`。
5. `DELETE /api/clip-tags?tag=...`：
   - 通过查询参数传递 `tag`（同样兼容含 `/` 标签），删除 `clip_tags` 中所有 `tag = ?` 记录。
   - 返回：`{ ok: true, tag }`。

### 4.3 AI 自动打标实现（`src/worker/clips/autotag.ts`）
- 复用 `src/worker/ai.ts` 的 `isAiConfigured`、`resolveChatBaseUrl` 与 OpenAI SDK，使用现有环境变量 `AI_BASE_URL`、`AI_MODEL`、`AI_API_KEY`（无需新增环境变量）。
- **Prompt 设计要点**：
  - System prompt 明确要求只返回纯 JSON 对象 `{"tags": ["标签1", "标签2"]}`，严禁输出解释文字。
  - 提供最多 60 个已有标签列表（按频次排序）：要求优先从中选择最贴切的 1–3 个标签；仅当完全无合适标签时才新建 1–2 个 2–8 字的中文或通用技术词标签（如 `AI`、`Agent`、`前端`、`架构`、`数据库`、`产品`、`投资`）。
  - 明确禁用泛化无效词（服务端同时二次过滤黑名单：`文章`、`网页`、`博客`、`笔记`、`推文`、`剪藏`、`分享`、`推荐`、`干货`、`教程`、`其他`）。
- **容错与超时**：
  - `AbortSignal.timeout(10_000)`；支持兼容返回 Markdown 代码块包裹的 JSON（剥离 ```` ```json ... ``` ```` 后 `JSON.parse`）。
  - 在 `processClip()` 抓取并 `saveClipMarkdown` 成功后调用：仅当 `isAiConfigured(env)` 且该 `clip.id` 在 `clip_tags` 中暂无任何标签时自动执行；外层 `try { ... } catch { /* best-effort */ }`，绝不抛出异常影响剪藏状态。

---

## 5. 前端视图与交互设计

### 5.1 信息架构与导航流
```
书架模式 (mode="shelf")
  ├─ TopBar 视图切换：[ 书架 | 剪藏 | 摘录 ] + 设置
  ├─ 视图 1：Bookshelf（书籍书架）
  │    ├─ 顶部「继续阅读」最近条
  │    ├─ 「剪藏库」专属入口卡片（若 R2 存在剪藏或 D1 有剪藏）→ 点击切换到视图 2「剪藏」，不暴露整书删除按钮
  │    └─ 其他普通书籍文件夹与单篇文档卡片
  ├─ 视图 2：ClipsLibraryView（全页独立剪藏库，主阵地）
  │    ├─ 顶部快捷收藏条（粘贴链接 / 粘贴剪贴板 / 可选预填标签 / 确认收藏 / Mac 书签折叠提示）
  │    ├─ 左侧（桌面 220px）或顶部横向滚动（移动）标签栏：
  │    │    ├─ 全部、未打标 (N)
  │    │    ├─ 各标签胶囊（带数量，支持多选交集；右上角「管理标签」弹窗支持重命名/合并/删除）
  │    │    └─ 当存在未打标文章且 AI 已开启时，显示「AI 补标未分类 (N)」按钮（串行逐篇调用 /auto-tag 并展示进度，支持随时停止）
  │    ├─ 主区筛选工具栏：待读/已归档切换 + 服务端关键词搜索 + 来源筛选（全部/网页/公众号/X/失败）+ 阅读进度筛选（全部/未读/在读/已读完）+ 刷新
  │    └─ 响应式双列（宽屏）/ 单列（窄屏）剪藏卡片网格 + 加载更多：
  │         ├─ 每张卡片展示：来源标签、域名、日期、阅读进度徽章、翻译徽章、状态徽章、标题、正文告警
  │         ├─ **标签行**：展示已有标签胶囊（点击即切换按该标签筛选）+ 「+ 标签」内联弹出框（搜索/点选已有标签、回车新建、点 × 删除）
  │         └─ 操作区：打开阅读、后台翻译、AI 打标（仅已保存正文且 AI 开启）、重新抓取、转存配图、补录正文、归档、二次确认删除
  └─ 视图 3：GlobalAnnotationsView（全局摘录）

阅读模式 (mode="reader")
  ├─ 顶栏「稍后阅读」按钮：打开轻量 ClipPanel 抽屉（同步支持标签显示/内联编辑/标签筛选，头部新增「展开剪藏库」按钮）
  ├─ 当打开的是 `剪藏/` 下文档时：
  │    ├─ 面包屑：书架 > 剪藏库（点击回全页剪藏库）> [若选中标签则显示 #标签名] > 文档标题
  │    ├─ 左侧 SidebarTree：切入「剪藏主题目录模式」（按当前选中标签或全部剪藏从 /api/clips 拉取，展示文章真实标题与阅读进度点，顶部可直接切换标签筛选！）
  │    └─ 底部 ChapterNav：顺着当前剪藏主题列表（同标签或全部待读）衔接上一篇 / 下一篇
```

### 5.2 路由、URL 状态与阅读器合集边界（`src/client/url.ts`）
- 书架页支持 `?view=clips`（打开全页剪藏库）、`?view=clips&tag=AI`（支持重复 `tag`）与 `?view=clips&untagged=1`，支持浏览器前进/后退与刷新保留视图。
- 阅读页剪藏合集上下文（我的默认决定）：
  - URL 支持可选参数：`clipTag`（单标签；若用户从剪藏库多选标签进入阅读，携带首个主标签）、`clipUntagged=1`（从未打标进入）与 `clipArchived=1`（从已归档进入）。
  - `SidebarTree` 进入「剪藏主题目录模式」时调用 `GET /api/clips?hasFile=1&limit=200`（带对应 `tag` / `untagged` / `archived` 条件），支持「加载更多」分页拉取，顶部下拉可随时切换 `全部待读` / `未打标` / `#各标签` / `已归档`。
  - `ChapterNav` 复用侧边栏当前已加载的剪藏合集列表计算上一篇 / 下一篇（若通过直链打开超过前 200 篇的历史剪藏，则不强行查全库，加载更多后自动衔接）。
- PWA 分享目标（`/?clip=...` / `/?url=...` / `/?text=...`）：
  - 若当前处于书架页，直接进入全页剪藏库并预填链接；若当前正在阅读文档，保持打开轻量 `ClipPanel` 抽屉不打断阅读上下文。

### 5.3 视觉方向（沿用既有 Any Reader 暖纸/墨夜设计系统）
- **风格承袭**：完全沿用现有 `--color-bg`、`--color-surface`、`--color-accent`、`--color-border`、`--radius-card`、`--radius-control` 暖纸/墨夜双主题 token，不引入花哨彩虹色标签。
- **标签胶囊视觉**：低饱和中性底（`var(--color-fill)`）+ 清晰文字，选中态使用主题强调色（`var(--color-accent-soft)` + `var(--color-accent)` 边框与文字），在卡片与筛选栏保持克制、高信息密度但呼吸感充足。
- **响应式适配**：
  - `>= 960px`：剪藏库采用「左侧 220px 固定标签栏 + 右侧自适应卡片网格（宽屏 2 列）」，单屏可视信息量远超原 420px 抽屉；
  - `< 960px`（含 390px 手机端）：标签栏自动折叠为顶部单行横向可滚动胶囊条，卡片切为单列，保证零横向溢出。

---

## 6. 留给实现阶段与已做出的默认判断

### 我的默认判断（请审批时确认是否符合预期）
1. **多标签筛选语义**：同时选中多个标签时按 **AND（交集）** 过滤（例如同时选 `AI` + `待精读` 找到两者交集）；点卡片上的某个标签默认单选切换为该标签。
2. **标签不写回 R2 frontmatter**：仅存 D1 `clip_tags`，换标签零 R2 写入延迟与冲突风险。
3. **批量补标由前端串行驱动**：点「AI 补标未分类」时前端每次调用 1 篇 `POST /api/clips/:id/auto-tag`（带取消按钮与进度条），避免新增队列消息类型或触发 Workers 单请求超时，对几十到上百篇存量足够稳健。
4. **书架上 `剪藏/` 入口卡片**：保留在书架书籍列表首位（带剪藏图标与「剪藏库 · N 篇 · M 个标签」副文案），点击直接进入全页剪藏库；同时在 `TopBar` 提供固定「剪藏」入口（图标或文案切换），双入口互补。

### 留给实现者决定的细节
- 搜索输入防抖时长（建议 250–300ms）与请求取消（`AbortController` 防止慢响应覆盖新搜索结果）。
- 标签内联编辑器弹窗的键盘交互（Enter 添加、Backspace 删除末项、Esc 关闭、上下键选择建议项）。
- 组件拆分粒度（建议抽离 `ClipCard.tsx`、`ClipTagEditor.tsx`、`ClipComposer.tsx`，让 `ClipsLibraryView` 与 `ClipPanel` 复用同一套卡片与打标逻辑，避免代码重复）。

---

## 7. 验证计划（上线前必测）
1. **后端 TDD 单测**（`node:sqlite` + 真实 6 个 SQL 迁移）：
   - 标签规范化与大小写复用、最多 5 个限制；
   - `GET /api/clips` 组合筛选（`tag` 单/多交集、`__untagged__`、`q` 匹配标题/域名/标签、`source`、`read`、`archived` + 分页 + `tags` 计数准确性）；
   - `PUT /api/clips/:id/tags`、`PATCH /api/clip-tags/:tag`（重命名与合并去重）、`DELETE /api/clip-tags/:tag` 的鉴权与同源校验；
   - `processClip` 抓取后自动 AI 打标（复用已有标签、不覆盖已有手动标签、AI 报错时剪藏依然 `ready`）；
   - `POST /api/clips/:id/auto-tag` 保留用户标签并替换旧 AI 标签；
   - 删除剪藏/文件/目录时同步清理 `clip_tags`。
2. **前端单测**：
   - `ClipsLibraryView` / `ClipPanel` 标签筛选、内联增删、重命名合并、批量补标进度与取消；
   - `SidebarTree` 剪藏标签合集模式与 `ChapterNav` 连续翻篇；
   - URL `?view=clips&tag=...` 与 `?file=剪藏/...&clipTag=...` 解析与还原。
3. **全量校验 + 迁移提醒**：
   - `npm run typecheck`、`npm test`、`npm run build` 全绿；
   - 部署前需执行 `npm run db:migrate:local`（本地）与 `npm run db:migrate:remote`（远端 D1 应用 `0006_clip_tags.sql`）。
