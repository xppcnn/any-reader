# Markdown 后台全篇翻译（轻量混合模式）设计方案

> 状态：已批准（2026-12-22，按「前端提交段落清单 + Cloudflare Queue 批接力」轻量混合方案实施；遵循前序约定直接落盘至 `docs/artideck/specs/` 并在聊天中审阅确认，不启用局域网 Artideck 页面）

## 1. 背景与目标

Any Reader 已上线 Markdown 中英对照翻译 v1（参见 [2026-12-21-bilingual-translation-design.md](./2026-12-21-bilingual-translation-design.md)）：阅读时按视口优先级通过 `POST /api/translations/batch` 分批翻译并写入 D1 `translations` 表。该模式首屏快、随看随翻不浪费额度，但存在一个明显短板：**翻长篇英文技术博客或电子书章节时，必须一直停留在页面并向下滚动；手机切回后台或锁屏后翻译就会中断。**

本次在此基础上新增 **按需触发的后台全篇翻译**，形成「前台视口即时翻译 + 后台 Queue 批接力全篇翻译」的混合模式，同时严格适配 Cloudflare 免费套餐约束（Workers 10 ms CPU / 次、D1 50 次查询 / 次、Queues 10,000 次操作 / 天、128 KB 消息上限）。

### 目标（Goals）
1. **保留前台秒开体验**：打开 Markdown 并开启翻译仍默认走现有视口优先前台分批翻译（`原文` / `双语` / `仅译文` 三态与快捷键/偏好不变）。
2. **一键提交后台全篇翻译**：在 `TranslationBar` 新增「后台全篇」按钮；用户点击后，前端把当前文档已提取并去重的未译段落清单一次性提交给 Worker 持久化到 D1 并投递到独立队列，用户随即可以切走应用、锁屏或关闭页面。
3. **100% 复用既有缓存与哈希**：后台翻译结果写入同一张 D1 `translations` 表，使用与前台完全相同的 `hashTranslationSource` 键与占位符保护规则；任务完成后（或进行中）在 Android / Mac 任意设备重开该文档即可秒开已译段落。
4. **免费套餐安全运行**：Worker 消费端不解析 Markdown、不建 DOM，每次 Queue 投递仅翻译 1 批（≤ 6 段 / ≤ 2,400 字），CPU 消耗维持在约 1–3 ms，单批结束后自动接力下一批；队列拥堵或投递失败由现有 5 分钟 Cron 兜底续跑。
5. **可观测、可取消、无竞态**：页面停留时低频轮询并实时渲染新完成的译文；支持随时「取消后台」；与现有「重新翻译」（清缓存）和前台批次互不冲突，不会并发双倍调用 AI 或用旧任务回写脏缓存。

### 非目标（Non-Goals）
- 剪藏文章完成后**默认自动触发**后台翻译（避免每篇英文收藏无差别消耗 AI 额度与免费套餐队列次数；如需此能力留作后续可选项）。
- 在 Worker 端重新解析 R2 中的 Markdown 文件（规避 Workers Free 10 ms CPU 风险及前后端 DOM 提取规则漂移导致的 `content_hash` 不一致）。
- 全局后台翻译任务中心 / 多文档队列管理面板（首版仅在对应文档的 `TranslationBar` 内展示状态与控制）。
- PDF / 纯文本翻译、中译英、推送通知（Web Push）或离线缓存。

### 反目标（Anti-Goals）
- **禁止改动 R2 原始 Markdown 文件**，也禁止破坏现有 `data-block-id` 进度锚点与划词摘录定位。
- **禁止前台批翻译与后台任务对同一文档并发请求上游 AI**（防止双倍计费与触发上游 429 限流）。
- **禁止与剪藏共用同一个 Queue**（防止长文多批翻译接力阻塞新收藏的网页剪藏）。
- **禁止把整篇段落正文塞进 Cloudflare Queue 消息体**（规避 128 KB 消息上限与重投放大；Queue 消息仅传 `{ jobId, version }`）。
- **禁止在任务已被取消或「重新翻译」清空缓存后，把在途批次的旧译文写回 `translations` 表**。

---

## 2. 已确认方向与我的工程判断

### 已确认方向（来自上一轮评估与选定）
1. **混合模式**：保留前台视口优先翻译，新增按需「后台全篇」按钮。
2. **前端提交段落清单**：触发后台翻译时由浏览器提交 `extractTranslatableSegments` 提取出的段落列表，Worker 不重复做 Markdown/DOM 解析。
3. **Cloudflare Queue 批接力**：使用 Cloudflare Queues 按小批次顺序接力翻译，适配免费套餐。

### 我的工程判断（审批时请一并核对）
- **独立 Queue**：新增专用队列 `any-reader-translations`（绑定 `TRANSLATIONS_QUEUE`，`max_batch_size: 1`、`max_batch_timeout: 5`、`max_retries: 3`），在 `src/worker/index.ts` 的 `queue(batch, env)` 中按 `batch.queue` 分发，彻底隔离剪藏队列与翻译队列。
- **视口优先排序提交**：前端点击「后台全篇」收集未译段落时，按「当前视口可见 → 视口下方 → 视口上方」的顺序提交清单（同一文档内去重）。这样用户如果停留在页面继续看，第 1 批几秒后就会先点亮当前屏幕，同时后台继续翻完全篇。
- **单次任务段落上限**：后端校验单次提交上限 **300 个唯一未译段落**、原始请求体上限 **512 KB**、单段 ≤ `MAX_TRANSLATE_ITEM_CHARS`（3,000 字）。超长章节若未译段超过 300 段，前端提示已先提交前 300 段（或单次提交前 300 段，完成后可再点一次继续剩余段，避免大文档完全无法使用后台翻译）——**本文采用：前端自动截取前 300 个未译唯一段提交并在状态提示中说明，后端硬校验 ≤ 300 段**。
- **跨批次节流**：每完成 1 批、接力投递下一批消息时设置 `{ delaySeconds: 1 }`，降低连续请求触发上游 `deepseek-v4.1-flash` 429 限流的概率；遇 `429` / `5xx` / 网络超时采用递进重试延迟（`15s → 30s → 60s`），单批连续瞬时失败最多 4 次后标记任务 `failed`（已译段落永久保留在 `translations` 表，再次点击「后台全篇」会自动断点续翻剩余段落）。
- **页面关闭不取消，显式按钮才取消**：关闭 `TranslationBar`、切换回 `原文`、切文档或关闭浏览器标签页均**不会**取消后台任务；仅点击「取消后台」或触发「重新翻译」才取消。
- **重开文档自动感知进度**：仅当用户打开 `TranslationBar`（点击顶部翻译图标）时拉取 `GET /api/translations/job?path=...&lang=zh`（不打开翻译条时不增加任何额外请求，避免打开中文笔记产生无谓 D1 读取）。若存在运行中任务，立即恢复进度展示并开启 4 秒低频轮询（页面切后台时暂停轮询，切回可见时立即刷新一次）。
- **任务期间禁用「重新翻译」**：后台任务处于 `queued` / `running` 时禁用 `TranslationBar` 的「重新翻译」图标，避免误点清空正在进行的翻译（若确实要重翻，先点「取消后台」再点「重新翻译」）；同时后端 `DELETE /api/translations` 仍原子删除同文档该语言的 `translation_jobs` 与 `translations` 记录（在途批次写入前复核不到行即自动丢弃），既防多端并发回写脏数据，也一并清除旧的 `failed` / `partial` 终态告警。
- **服务端 + 客户端双重互斥（防多端并发调 AI）**：前端打开 `TranslationBar` 时先并发完成 `GET /api/translations` 与 `GET /api/translations/job` 检查，再决定是否启动前台 `pump()`；同时 `POST /api/translations/batch` 在命中缓存检查后、真正调用上游 AI 前增加 1 次索引查询，若同文档存在 `queued`/`running` 后台任务则返回 `409 Conflict`（`code: 'BACKGROUND_JOB_ACTIVE'` + `job` 摘要），前端识别后将本批段回退为 `idle` 并无缝切入后台轮询模式，彻底杜绝多标签/多设备并发触发 429。
- **历史终态告警的时效与消隐**：`GET /api/translations/job` 始终返回 `queued`/`running` 活跃任务；对于终态记录（`done`/`partial`/`failed`/`cancelled`），仅返回最近 24 小时内更新的最新记录（超过 24 小时不再弹窗式常驻提醒）。若文档当前已全部译完（`stats.done >= stats.total`），或用户在同一会话内继续前台翻译/单段重试，前端立即收起历史终态告警并展示实时前台状态。
- **终态清理清单以节省 D1 空间**：任务进入终态（`done` / `partial` / `failed` / `cancelled`）时立即将 `items_json` 清空为 `'[]'`；5 分钟 Cron 顺带清理 30 天前的终态任务元数据行。

---

## 3. 架构与数据流

```
[浏览器 MdViewer + TranslationBar]
  │  用户点击「后台全篇」
  │  1. 从已提取 segments 过滤出：未 done && 长度 <= 3000 && 按 hash 去重
  │  2. 按 [视口内 -> 视口下方 -> 视口上方] 排序，最多取 300 段
  │  3. 中止前台正在排队的 batch，暂停前台自动泵送
  ▼
[POST /api/translations/jobs]  (requireOwner + strict Origin)
  ├─ 校验 AI 已配置 & TRANSLATIONS_QUEUE 已绑定
  ├─ 查 D1 是否已有同文档活跃任务 (queued/running) -> 有则幂等返回
  ├─ 服务端重新 normalize + hashTranslationSource，分块查 D1 translations 剔除已缓存项
  ├─ 若剩余 0 条 -> 直接返回 { job: null, alreadyCached: true }（0 Queue 消耗）
  ├─ 写入 D1 translation_jobs (status='queued', version=1, items_json=[...])
  └─ env.TRANSLATIONS_QUEUE.send({ jobId, version: 1 })
        │
        ▼
[Queue Consumer: any-reader-translations (max_batch_size: 1)]
  1. 乐观锁抢占：UPDATE translation_jobs SET status='running', lease_until=now+2min
                 WHERE id=? AND version=? AND (status='queued' OR (status='running' AND lease_until<now))
  2. 从 items_json[next_index..] 向后扫描：
       - 先查 D1 translations（单次最多 40 个 hash）跳过已被缓存的段，累加 done_count
       - 组装 1 批待译段（最多 6 段、总字数 <= 2400，至少 1 段）
  3. 调用共享 AI 翻译助手（timeout 45s，严格 JSON + 占位符多重集校验）
  4. 二次校验 job.version & status === 'running'（防并发取消/重译回写脏数据）
  5. db.batch() Upsert 本批译文写入 D1 translations 表
  6. 推进游标：
       - 还有剩余段 -> UPDATE status='queued', next_index=..., attempts=0 -> Queue.send({ jobId, version }, { delaySeconds: 1 })
       - 已到末尾   -> UPDATE status=('done'|'partial'), items_json='[]', lease_until=0
  (若步骤 3 遇 429/5xx/超时：attempts+1，未达 4 次则置回 queued 并 message.retry({ delaySeconds })；达 4 次或 401/403 则置 failed + 清 items_json)

[Cron */5 * * * *]
  └─ sweepTranslationJobs(env)：扫描滞留 queued (>90s) 或 lease 过期的 running 任务重新入队 + 清理 30 天前终态行
```

---

## 4. 数据模型设计（D1 迁移）

新增迁移文件 `migrations/0005_translation_jobs.sql`（不修改既有 `0004_translations.sql`）：

```sql
-- Background full-document EN->ZH translation jobs (single Owner, chunked Queue relay).
CREATE TABLE IF NOT EXISTS translation_jobs (
  id             TEXT PRIMARY KEY,
  doc_path       TEXT NOT NULL,
  target_lang    TEXT NOT NULL DEFAULT 'zh',
  prompt_version INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | partial | failed | cancelled
  version        INTEGER NOT NULL DEFAULT 1,
  lease_until    INTEGER NOT NULL DEFAULT 0,
  total_count    INTEGER NOT NULL DEFAULT 0,
  done_count     INTEGER NOT NULL DEFAULT 0,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  next_index     INTEGER NOT NULL DEFAULT 0,
  attempts       INTEGER NOT NULL DEFAULT 0,
  error          TEXT NOT NULL DEFAULT '',
  items_json     TEXT NOT NULL DEFAULT '[]',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- Enforce at most one active (queued/running) job per document + language + prompt version.
CREATE UNIQUE INDEX IF NOT EXISTS idx_translation_jobs_one_active
  ON translation_jobs(doc_path, target_lang, prompt_version)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_translation_jobs_doc
  ON translation_jobs(doc_path, target_lang, prompt_version, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_translation_jobs_sweep
  ON translation_jobs(status, lease_until, updated_at);
```

字段与约束说明：
- `total_count`：本任务实际需要处理的唯一未译段落总数（提交时剔除已缓存项后的 `items_json.length`）。
- `done_count`：本任务内已完成数（包含运行期间被其它路径/前台提前缓存而跳过的段落 + 本任务 AI 翻译成功数）。
- `failed_count`：本任务内上游返回 200 但单段缺失/占位符校验失败的段落数（不阻断后续批次，任务完结时若 `failed_count > 0` 则终态为 `partial`，否则为 `done`）。
- `next_index`：已处理完的 `items_json` 游标位置（`0..total_count`）。
- `attempts`：当前批次（`next_index` 处）的连续瞬时失败计数；每成功推进 `next_index` 时清零为 `0`。
- `version`：乐观锁版本号。初始为 `1`，取消任务时递增，所有消费端状态更新均带 `WHERE id = ? AND version = ?`。
- `idx_translation_jobs_one_active`：SQLite 部分唯一索引，从数据库层保证同一文档同一时间最多存在 1 个 `queued`/`running` 任务，即使双端同时点击「后台全篇」也不会产生重复任务。
- **D1 参数上限保护**：D1 单条 SQL 最多 100 个绑定参数；`findCachedHashes` 按每片最多 80 个 hash 分块查询（300 段最多 4 次 `SELECT`），`upsertTranslations` 改用 `db.batch()` 合并单批写入，保证每次 Worker 调用总 D1 查询数 ≤ 8 次（远低于免费版 50 次/调用上限）。

---

## 5. Worker 与 Queue 设计

### 5.1 配置与类型变更
1. **`wrangler.jsonc`**：
   - `queues.producers` 追加 `{ "binding": "TRANSLATIONS_QUEUE", "queue": "any-reader-translations" }`。
   - `queues.consumers` 追加 `{ "queue": "any-reader-translations", "max_batch_size": 1, "max_batch_timeout": 5, "max_retries": 3 }`。
2. **`src/worker/env.ts`**：
   - `Env` 追加 `TRANSLATIONS_QUEUE?: Queue<import('./translation-jobs').TranslationQueueMessage>;`。
3. **`src/worker/index.ts`**：
   - `queue(batch, env)` 按 `batch.queue` 分发：
     - 当 `batch.queue === 'any-reader-translations'` 时调用 `processTranslationJob(env, message.body as TranslationQueueMessage)`：
       - 若返回 `{ retryDelaySeconds }`，调用 `message.retry({ delaySeconds })`；
       - 若抛出未预期异常，调用 `message.retry()`；
       - 其余情况正常返回（自动 ack）。
     - 其余队列名保持原有 `processClip(env, body)` 逻辑不变。
   - `scheduled(_controller, env, ctx)` 改为 `ctx.waitUntil(Promise.allSettled([sweepClips(env), sweepTranslationJobs(env)]))`，两个清理器故障隔离。

### 5.2 共享类型与常量（`src/shared/translation.ts`）
新增导出：
```ts
export const MAX_TRANSLATION_JOB_ITEMS = 300;
export const MAX_TRANSLATION_JOB_BODY_BYTES = 512 * 1024;
export const JOB_BATCH_MAX_ITEMS = 6;
export const JOB_BATCH_MAX_CHARS = 2400;

export type TranslationJobStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled';

export interface TranslationJobSummary {
  id: string;
  docPath: string;
  targetLang: TranslationTargetLang;
  status: TranslationJobStatus;
  totalCount: number;
  doneCount: number;
  failedCount: number;
  error: string;
  createdAt: number;
  updatedAt: number;
}

export interface CreateTranslationJobRequest {
  docPath: string;
  targetLang: TranslationTargetLang;
  items: TranslateBatchItemInput[];
}

export interface CreateTranslationJobResponse {
  job: TranslationJobSummary | null;
  created: boolean;
  alreadyCached: boolean;
}

export interface TranslationJobGetResponse {
  job: TranslationJobSummary | null;
}
```

### 5.3 核心逻辑复用（`src/worker/translations.ts` + 新增 `src/worker/translation-jobs.ts`）
从 `src/worker/translations.ts` 抽离可复用内部函数供同步批接口与后台任务共用（避免双份提示词或双份解析逻辑）：
- `findCachedHashes(db, docPath, targetLang, hashes)`：升级支持分块查询（每片 ≤ 80 个 hash）。
- `upsertTranslations(db, docPath, targetLang, model, entries, now)`：升级使用 `db.batch()`（兼容单语句 mock DB 回退）。
- `callUpstreamTranslate(env, missing, signal)`：封装 OpenAI SDK 调用、`SYSTEM_PROMPT`、`parseUpstreamTranslations` 与结构化错误分类：
  - 返回 `{ ok: true, translated: Map<string, string> }`；
  - 或 `{ ok: false, message: string, retryable: boolean, status?: number }`：
    - `retryable: false`：`401` / `403` / `400` / `404` / `422`（鉴权、模型名或参数错误，重试无意义）；
    - `retryable: true`：`429` / `408` / `5xx` / 网络连接错误 / `TimeoutError`（`AbortSignal.timeout(45_000)`）。
    - 注意：前台 `POST /api/translations/batch` 在无活跃后台任务时保持原有响应语义（中止返回 `499`，上游错误返回 `502`）；若同文档存在活跃后台任务且存在未缓存段，则按 §5.4 #5 返回 `409 Conflict`。

### 5.4 HTTP 接口契约
所有路由注册于 `registerTranslationRoutes(app)`，全部使用 `requireOwner`，所有 `POST` / `DELETE` 使用既有严格同源 `allowedOrigin(c.req.raw)`（失败返回 `403`）：

1. **`GET /api/translations/job?path=<docPath>&lang=zh`**
   - 校验 `isValidKey(docPath)` 与 `lang === 'zh'`（失败 `400`）。
   - 查询该 `(docPath, lang, TRANSLATION_PROMPT_VERSION)` 的任务：
     1. 优先返回 `status IN ('queued', 'running')` 的活跃任务；
     2. 若无活跃任务，则返回最近 24 小时内更新的最近一条终态记录（`updated_at >= now - 24 * 60 * 60_000 ORDER BY updated_at DESC, created_at DESC LIMIT 1`）；超过 24 小时返回 `null`。
   - `200`: `{ job: TranslationJobSummary | null }`（绝不返回 `items_json`）。

2. **`POST /api/translations/jobs`**
   - 校验顺序：
     1. `allowedOrigin` → `403`。
     2. `isAiConfigured(c.env)` → `503 { error: 'AI 服务未配置' }`。
     3. `c.env.TRANSLATIONS_QUEUE` 存在 → `503 { error: '后台翻译队列未配置' }`。
     4. 读取原始文本并检查 UTF-8 字节长度 ≤ `512 * 1024`（`new TextEncoder().encode(raw).byteLength`）→ 超限返回 `413`。
     5. JSON 解析 + 字段校验：`isValidKey(docPath)`、`targetLang === 'zh'`、`items` 为长度 `1..300` 的数组；每项 `text` 经 `normalizeTranslationSource` 后长度 `1..3000`，服务端重新计算 `hashTranslationSource`，按首次出现顺序去重。
   - 检查是否已有活跃任务（`status IN ('queued', 'running')`）→ 若有直接返回 `200 { job, created: false, alreadyCached: false }`。
   - 调用分块 `findCachedHashes` 过滤掉已在 `translations` 表中的项：
     - 若剩余 `missing.length === 0` → 返回 `200 { job: null, created: false, alreadyCached: true }`。
   - 生成 `id = "${now.toString(36)}-${crypto.randomUUID().slice(0, 8)}"`，插入 `translation_jobs`：
     - 若触发唯一索引冲突（并发提交）→ 重新查询活跃任务并返回 `200 { job, created: false, alreadyCached: false }`。
   - 调用 `await c.env.TRANSLATIONS_QUEUE.send({ jobId: id, version: 1 })`（`try/catch` 吞掉发送异常，依赖 D1 持久化与 Cron 补投）。
   - 返回 `201 { job, created: true, alreadyCached: false }`。

3. **`DELETE /api/translations/jobs/:id`**
   - 校验 `allowedOrigin`（`403`）与 `id` 格式（`/^[a-z0-9-]{8,64}$/`，`400`）。
   - 尝试取消活跃任务：
     ```sql
     UPDATE translation_jobs
     SET status = 'cancelled', version = version + 1, lease_until = 0, items_json = '[]', updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running')
     RETURNING *
     ```
   - 若命中则返回 `200 { job }`；若未命中则查询该 `id` 是否存在：已处于终态则幂等返回 `200 { job }`，不存在返回 `404`。

4. **既有 `DELETE /api/translations?path=<docPath>&lang=zh` 的协同改造**
   - 通过单次 `db.batch()` 原子执行两条删除，既终止活跃任务又清除已过时的 `failed`/`partial` 历史终态告警：
     ```sql
     DELETE FROM translation_jobs WHERE doc_path = ? AND target_lang = ?;
     DELETE FROM translations WHERE doc_path = ? AND target_lang = ?;
     ```
   - 说明：在途的后台消费端在写入 `translations` 前执行 §5.5 步骤 4 的行与版本复核（`SELECT status, version FROM translation_jobs WHERE id = ?`），查无此行即直接放弃写入；残留的 Queue 消息在步骤 1 抢占租约时匹配 0 行自动忽略。
   - 返回 `200 { ok: true }`。

5. **既有 `POST /api/translations/batch` 的服务端互斥守卫**
   - 在查完 `findCachedHashes` 后，若 `missing.length === 0` 则照常返回 `200`（纯缓存命中不受影响，不增加查询）；
   - 若 `missing.length > 0`，调用前查 1 次索引：`SELECT ... FROM translation_jobs WHERE doc_path = ? AND target_lang = ? AND prompt_version = ? AND status IN ('queued', 'running') LIMIT 1`；
   - 若命中活跃后台任务，直接返回 `409 Conflict`：`{ error: '后台全篇翻译正在进行中', code: 'BACKGROUND_JOB_ACTIVE', job: TranslationJobSummary }`，不调用上游 AI。

### 5.5 后台消费者与兜底扫描（`src/worker/translation-jobs.ts`）

**常量**：
- `LEASE_MS = 2 * 60_000`（单批租约 2 分钟）
- `UPSTREAM_TIMEOUT_MS = 45_000`（单批 AI 请求硬超时 45 秒）
- `MAX_BATCH_ATTEMPTS = 4`（单批最大连续瞬时失败次数）
- `RETRY_DELAYS_SEC = [15, 30, 60]`（第 1/2/3 次失败的 Queue 重试退避秒数）
- `RELAY_DELAY_SEC = 1`（批次间 1 秒节流）
- `CACHE_LOOKAHEAD = 40`（每次最多向前检查 40 条是否已被缓存）
- `STALE_QUEUED_MS = 90_000`（Cron 判定 `queued` 滞留阈值）
- `TERMINAL_RETENTION_MS = 30 * 24 * 60 * 60_000`（终态元数据保留 30 天）

**`processTranslationJob(env, msg)` 精确步骤**：
1. **抢占租约**：
   ```sql
   UPDATE translation_jobs
   SET status = 'running', lease_until = ?, updated_at = ?
   WHERE id = ? AND version = ?
     AND (status = 'queued' OR (status = 'running' AND lease_until < ?))
   RETURNING *
   ```
   未命中则直接返回 `{ retryDelaySeconds: null }`（幂等忽略过期/重复/已取消消息）。
2. **解析 `items_json` 并定位下一批**：
   - 若 `items_json` 损坏或解析失败，标记 `status = 'failed'`, `error = '任务数据异常'`, `items_json = '[]'`, `lease_until = 0`（带 `WHERE id = ? AND version = ?`）并返回。
   - 从 `cursor = job.next_index` 开始：
     - 向前取最多 `CACHE_LOOKAHEAD` 条查 `findCachedHashes`，连续跳过已缓存项并累加 `skippedCached`；
     - 遇到第一条未缓存项后，继续贪心装批直到满足 `batch.length === 6` 或（`batch.length > 0 && batchChars + item.text.length > 2400`）或遇到已缓存项后继续扫描至批满（为保持游标单调简洁，**批内若夹杂个别已缓存项则跳过并计入 `skippedCached`，游标推进到本批最后选中项的下一位**）。
   - 若本轮扫描未收集到任何未缓存项：
     - 若 `cursor >= items.length`：所有项均已完结，更新为 `status = failed_count > 0 ? 'partial' : 'done'`, `done_count = done_count + skippedCached`, `next_index = items.length`, `attempts = 0`, `error = ''`, `items_json = '[]'`, `lease_until = 0`（`WHERE id = ? AND version = ?`），结束！
     - 若 `cursor < items.length`（意味着刚好连续 40 条全已缓存）：无需发 Queue 也可在同次调用内继续循环（最多循环 8 轮，300 条只需 ≤ 8 次极快 D1 查），直到找到第一批需翻译项或到达末尾。
3. **调用上游 AI**：
   - 若 `!isAiConfigured(env)`：永久失败，更新 `status = 'failed'`, `error = 'AI 服务未配置'`, `items_json = '[]'`, `lease_until = 0`，返回。
   - 调用 `callUpstreamTranslate(env, batch, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS))`。
   - **若返回 `{ ok: false }`**:
     - `nextAttempts = job.attempts + 1`。
     - 若 `!result.retryable || nextAttempts >= MAX_BATCH_ATTEMPTS`：
       - 永久终止：更新 `status = 'failed'`, `done_count = job.done_count + skippedCached`, `next_index = batchStartCursor`（已跳过的已缓存段可保留推进进度）, `attempts = nextAttempts`, `error = result.message`, `items_json = '[]'`, `lease_until = 0`（`WHERE id = ? AND version = ?`），返回（ack）。
     - 若可重试：
       - 更新 `status = 'queued'`, `done_count = job.done_count + skippedCached`, `next_index = batchStartCursor`, `attempts = nextAttempts`, `error = result.message`, `lease_until = 0`, `updated_at = now`（`WHERE id = ? AND version = ?`）。
       - 返回 `{ retryDelaySeconds: RETRY_DELAYS_SEC[Math.min(nextAttempts - 1, RETRY_DELAYS_SEC.length - 1)] }`，由外层 `queue()` 调用 `message.retry({ delaySeconds })`。
4. **写入前版本复核（关键防竞态屏障）**：
   - 执行 `SELECT status, version FROM translation_jobs WHERE id = ?`。
   - 若不存在或 `row.version !== job.version || row.status !== 'running'`：**放弃写入 `translations` 表**，直接返回。
5. **写入译文并推进状态**：
   - 若 `fresh.size > 0`：调用 `upsertTranslations(env.DB, job.doc_path, job.target_lang, env.AI_MODEL ?? '', fresh, now)`（内部 `db.batch()`）。
   - 计算 `batchDone = fresh.size`、`batchFailed = batch.length - fresh.size`：
     - `nextDone = job.done_count + skippedCached + batchDone`
     - `nextFailed = job.failed_count + batchFailed`
     - `hasMore = batchEndCursor < items.length`
   - 若 `hasMore`：
     - 更新 `status = 'queued'`, `next_index = batchEndCursor`, `done_count = nextDone`, `failed_count = nextFailed`, `attempts = 0`, `error = ''`, `lease_until = 0`, `updated_at = now` `WHERE id = ? AND version = ?`。
     - 若 `res.meta.changes > 0`：调用 `env.TRANSLATIONS_QUEUE?.send({ jobId: job.id, version: job.version }, { delaySeconds: RELAY_DELAY_SEC })`（异常静默，交由 Cron 兜底）。
   - 若 `!hasMore`：
     - 更新 `status = nextFailed > 0 ? 'partial' : 'done'`, `next_index = items.length`, `done_count = nextDone`, `failed_count = nextFailed`, `attempts = 0`, `error = ''`, `items_json = '[]'`, `lease_until = 0`, `updated_at = now` `WHERE id = ? AND version = ?`。

**`sweepTranslationJobs(env)`（5 分钟 Cron）**：
1. 扫描滞留或租约超时的活跃任务：
   ```sql
   SELECT id, version FROM translation_jobs
   WHERE attempts < ?
     AND ((status = 'queued' AND updated_at < ?) OR (status = 'running' AND lease_until < ?))
   ORDER BY updated_at ASC
   LIMIT 10
   ```
   逐条 `env.TRANSLATIONS_QUEUE?.send({ jobId: row.id, version: row.version })`（异常跳过待下次扫描）。
2. 清理 30 天前终态任务行：
   ```sql
   DELETE FROM translation_jobs
   WHERE status IN ('done', 'partial', 'failed', 'cancelled') AND updated_at < ?
   ```

---

## 6. 客户端集成与交互设计

### 6.1 视觉方向与 UI 变更
延续 Any Reader 现有暖纸质感与紧凑阅读条风格（40px 高度 `.tr-bar`、复用 `.icon-btn` / 细边框胶囊按钮与 `--accent` / `--muted` / `--warn` 变量，不引入新浮层或弹窗）：
- **`TranslationBar` 新增一个上下文按钮**（位于 `.tr-bar-actions` 中「重新翻译」左侧）：
  - **常规态**（无活跃后台任务，且 `stats.total > 0 && stats.done < stats.total`）：显示紧凑按钮 **`后台全篇`**（图标 `Cloud` 或 `Layers`，`disabled={stats.jobSubmitting}`）。
  - **后台运行态**（`job?.status === 'queued' || job?.status === 'running'`）：
    - 按钮切换为 **`取消后台`**（图标 `Square`，柔和警示边框，点击调用 `DELETE /api/translations/jobs/:id`）；
    - 状态文案切换为 `后台翻译中 ${stats.done}/${stats.total}`（当尚未有任何缓存译文且 `job.status === 'queued'` 时显示 `后台排队中 0/${stats.total}`；若用户正处于 `原文` 模式仍显示 `仅看原文 · 后台翻译中 ${stats.done}/${stats.total}`，让用户明确知道后台在跑）；
    - 同时禁用「重新翻译」按钮（`disabled={stats.busy || isJobActive || stats.total === 0}`），防误清。
  - **全部完成态**（`stats.total > 0 && stats.done >= stats.total`）：不显示「后台全篇」按钮（保持界面清爽）。
  - **后台中断/部分失败态**（`job?.status === 'failed'` 或 `partial`，且 `stats.done < stats.total` 且未被当前会话的新前台翻译消隐）：
    - 状态文案以 `.is-warn` 展示（如 `后台中断：${job.error}` 或 `后台已完成，${stats.failed || job.failedCount} 段失败`）；
    - 按钮恢复为 **`后台全篇`**，再次点击会自动提交剩余未译段落断点续翻；若用户在页面上继续前台翻译或重试单段，则自动消隐该历史终态告警，切回实时前台进度。
- **移动端适配（≤ 640px）**：按钮文字保持短标签（`后台全篇` / `取消后台`），`.tr-bar-status` 继续 `min-width: 0; overflow: hidden; text-overflow: ellipsis` 避免窄屏溢出。

### 6.2 客户端 API（`src/client/translationApi.ts`）
新增 3 个函数（统一 `credentials: 'same-origin'` + `ApiRequestError`）：
- `fetchTranslationJob(docPath: string, signal?: AbortSignal): Promise<TranslationJobGetResponse>`
- `startBackgroundTranslation(body: CreateTranslationJobRequest, signal?: AbortSignal): Promise<CreateTranslationJobResponse>`
- `cancelBackgroundTranslation(jobId: string, signal?: AbortSignal): Promise<TranslationJobGetResponse>`

### 6.3 控制器与 Hook 协同（`controller.ts` + `useBilingualTranslation.ts` + `MdViewer.tsx` + `App.tsx`）
1. **`TranslationQueueController` 扩展**：
   - 新增 `setBackgroundActive(active: boolean)`：
     - `active = true` 时：中止正在飞行中的前台 `POST /api/translations/batch`（将 `loading` 段回退为 `idle`）并暂停 `pump()`，避免前台与后台并发请求上游 AI；
     - `active = false` 时：恢复前台 `pump()`（若当前模式非 `original`，仅对用户手动点击单段重试或新滚动进入视口的未译段恢复正常前台翻译）。
   - 新增 `mergeTranslations(items: Record<string, string>)`：
     - 将最新拉取到的 D1 缓存合并应用到尚未 `done` 的段落，并从 `pendingTier` 中移除；不触碰已是 `done` 的段落（避免无意义 DOM 重绘与闪动），然后 `emitStats()`。
   - 新增 `collectBackgroundItems(maxItems = MAX_TRANSLATION_JOB_ITEMS)`：
     - 收集所有 `status !== 'done'` 且 `sourceText.length <= MAX_TRANSLATE_ITEM_CHARS` 的段落，按 `hash` 去重，并按 `[visible -> below-viewport -> above-viewport]` 排序，返回 `{ items, truncated: boolean }`。
   - `pump()` 响应 `409 BACKGROUND_JOB_ACTIVE`：
     - 若多标签/多设备并发导致 `POST /api/translations/batch` 返回 `409`（附带活跃 `job` 摘要），控制器将本批 `loading` 段回退为 `idle`（不标红报错），自动调用 `setBackgroundActive(true)` 并通过回调 `onBackgroundJobDetected(job)` 通知 `useBilingualTranslation` 切入后台轮询模式。
2. **`useBilingualTranslation` 扩展**：
   - 新增参数 `barOpen: boolean`（来自 `App.tsx` 的 `trBarOpen`）。
   - 当 `enabled && barOpen` 首次为真（或文档切换后打开翻译条）时，并发执行 `fetchDocTranslations(docPath)` 与 `fetchTranslationJob(docPath)`，并在该初始检查完成前暂缓首次前台 `pump()`（避免打开正在后台翻译的文档时多发 1 次无谓前台 batch）：
     - 若返回活跃任务（`queued` / `running`），立即 `controller.setBackgroundActive(true)` 并进入轮询循环；
     - 若无活跃任务且当前为双语/仅译文模式，立即放行视口优先前台 `pump()`。
   - **历史终态消隐**：若检测到 24 小时内的历史 `failed`/`partial` 任务但用户随后触发了前台单段重试或新一轮前台翻译成功，在本地记录 `dismissedJobId = job.id` 以收起旧告警，避免干扰实时前台状态。
   - **低频轮询（4,000 ms）**：
     - 仅在 `job` 为 `queued` / `running` 且 `enabled && barOpen` 时运行；
     - 监听 `document.visibilitychange`：页面不可见时暂停定时轮询，切回可见时立即拉取一次 `fetchTranslationJob` +（若进度变化或已终态）`fetchDocTranslations`；
     - 当观察到 `nextJob.doneCount > lastSeenDoneCount` 或 `nextJob.status` 变为终态（`done` / `partial` / `failed` / `cancelled`）时，拉取一次 `fetchDocTranslations(docPath)` 并调用 `controller.mergeTranslations(res.items)` 实时点亮页面；
     - 收到终态后停止轮询，调用 `controller.setBackgroundActive(false)`；若 `nextJob.status === 'done'` 且 `mode !== 'original'`，此时所有已提交段落均已就位；
     - 收到 `401` 时调用 `onUnauthorized()` 并停止轮询。
   - 暴露给 `MdTranslationHandle`：`{ retranslate, startBackground, cancelBackground }`，并将 `backgroundJob` 与 `jobSubmitting` 纳入 `TranslationStats`（或单独字段）传给 `TranslationBar`。
   - **文档切换 / 卸载清理**：与现有 `App.tsx` 同步重置一致，切换文档或关闭页面时仅 `AbortController.abort()` + `clearInterval`，**绝不调用取消接口**。

---

## 7. 免费套餐用量评估与生产部署前提

### Cloudflare Free 套餐核对
| 资源 | 免费额度 | 单篇 100 段长文估算 | 日翻 10 篇占比 |
|---|---|---|---|
| Cloudflare Queues | 10,000 ops/天（每条 3 ops） | ~17 批 × 3 = 51 ops | ~5.1% |
| Workers 请求数 | 100,000 次/天 | ~17 次消费 + ~10 次轮询 = 27 次 | ~0.27% |
| Workers CPU 时间 | 10 ms/次 | ~1–3 ms/批（纯 JSON + D1，等待 AI 不计 CPU） | 安全裕量充足 |
| D1 写入 / 读取 | 10 万写 / 500 万读 / 天；50 查询/次 | ~7 次查询/批；~120 次写/篇 | < 1.2% |

### 生产部署前提（需上线前按序执行）
1. 创建新队列：`npx wrangler queues create any-reader-translations`
2. 应用远程 D1 迁移：`npx wrangler d1 migrations apply any-reader-db --remote`（执行 `0005_translation_jobs.sql`）
3. 部署 Worker：`npx wrangler deploy`

---

## 8. 测试与验收计划

### 自动化验证（本地 TDD，纳入 `npm run verify`）
1. **Worker 路由与安全（`test/translation-jobs-worker.test.ts`）**：
   - 未登录 `401`、跨源/缺 `Origin` `403`、未配置 AI / 未绑定 Queue `503`、非法 `docPath` / 超 300 段 / 超 512 KB 请求体 `400/413`。
   - 服务端重新计算哈希并去重；全部已缓存时返回 `alreadyCached: true` 且不写入任务、不入队。
   - 同一文档并发/重复提交返回已有活跃任务（触发部分唯一索引保护，不创建双任务）。
   - `DELETE /api/translations/jobs/:id` 正确取消任务并递增 `version`、清空 `items_json`。
   - `DELETE /api/translations` 原子删除同文档 `translation_jobs`（终止活跃任务并清除历史 `failed`/`partial` 告警）与 `translations` 缓存。
   - `GET /api/translations/job` 超过 24 小时的历史终态记录返回 `null`，24 小时内终态与任意活跃任务正常返回。
   - `POST /api/translations/batch` 在同文档有活跃后台任务且存在未缓存段时返回 `409 BACKGROUND_JOB_ACTIVE`（纯缓存命中仍返回 `200`）。
2. **Queue 批接力与故障恢复（同测试文件，SQLite D1 + mock Queue + mock OpenAI）**：
   - 15 段文章分 3 批（6 + 6 + 3）完整接力，验证中间每批写入 `translations` 表、`delaySeconds: 1` 投递、终态 `done` 且 `items_json === '[]'`。
   - 跳过已缓存段落（含超过 40 条连续缓存的循环推进）。
   - 单批内 1 段占位符损坏 → 其余段照常入库、任务继续完结并标记 `partial`。
   - 上游 `429` 瞬时失败 → 递增 `attempts`、置回 `queued` 并返回 `15s/30s/60s` 退避重试；达 4 次后标记 `failed` 但已译段保留；`401` 鉴权错误立即标记 `failed` 不重试。
   - 并发取消竞态测试：在 AI 请求飞行期间取消任务或调用 `DELETE /api/translations`，模拟 AI 随后返回结果 → 确认二次版本复核拦住脏写入，`translations` 表保持干净。
   - `sweepTranslationJobs` 补投滞留 `queued`、租约过期 `running` 任务，并清理 30 天前终态任务行。
3. **客户端控制器、轮询与 UI（`test/translation-queue.test.ts` + `test/translation-ui.test.ts`）**：
   - 点击「后台全篇」按视口优先收集未译段、提交后中止/暂停前台 batch 泵送。
   - 轮询观察到 `doneCount` 增长后合并新译文至 DOM，终态后停止轮询。
   - 关闭 `TranslationBar` / 卸载组件仅停轮询、不发 `DELETE /api/translations/jobs/:id`。
   - 重开文档打开 `TranslationBar` 在初始 `GET /api/translations/job` 返回前不抢跑前台 batch；发现活跃任务后直接进入轮询；收到 `409 BACKGROUND_JOB_ACTIVE` 时平滑切入后台轮询且不标错。
   - `TranslationBar` 在常规/排队/运行中/已完成/中断态的按钮文案、禁用态与点击回调，以及前台重试后历史终态告警消隐。

### 留待线上实测的项目（上线前不宣称已验证）
- 真实 Cloudflare Queues `any-reader-translations` 的 `delaySeconds` 投递延迟与多批接力稳定性。
- 真实 `deepseek-v4.1-flash` 上游在 1 秒节流下连续 15–30 批的真实 RPM / 429 表现。
- Android 手机锁屏 / 切回后台后重开文档与 MacBook Pro 跨端秒开体验。

---

## 9. 留给实现者自行决定的细节
- 具体拆分的文件结构（例如将后台任务逻辑放在 `src/worker/translation-jobs.ts` 还是并入 `src/worker/translations.ts`）。
- 轮询防抖细节与按钮的具体 lucide 图标选取（只要视觉融入现有 `.tr-bar` 风格即可）。
- 测试辅助函数与 SQLite D1 mock 的组织方式。
