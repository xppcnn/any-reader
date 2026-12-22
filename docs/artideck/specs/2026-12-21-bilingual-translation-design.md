# 中英对照翻译（Markdown 双语阅读）设计方案

> 状态：已批准（2026-12-21，由 Round 1 确认结果收敛；Artideck 讨论文档：`document/bilingual-translation`，因手机端局域网 HTTP 无法加载，改由聊天表单完成 Round 1 决策并直接产出完整设计稿）

## 1. 背景与目标

Any Reader 目前用于 Android 手机与 MacBook Pro 双端阅读 R2 私有桶中的 Markdown 笔记、电子书和 Phase 4 剪藏的英文技术博客（如 `claude.dev`、`go.dev`），并已配置 OpenAI 兼容推理接口（`AI_BASE_URL` / `AI_MODEL` / `AI_API_KEY`，当前默认 `deepseek-v4.1-flash`）与 D1 数据库。

本次新增 **Markdown 中英对照翻译** 功能，让用户在读英文技术文章时可以一键开启沉浸式双语对照，无需离开阅读器，同时复用双端 D1 缓存并保护现有阅读体验。

### 目标（Goals）
1. **Markdown 三态阅读**：在 Markdown 阅读页支持 `原文` / `双语` / `仅译文` 切换；`双语` 模式下译文紧跟在对应英文段落下方。
2. **英译中专注**：首版仅支持英文 → 中文（`en-zh`），针对技术文档优化，保留代码块、数学公式、Mermaid 图表与常见英文技术术语。
3. **视口优先渐进翻译**：开启后优先拉取整篇 D1 缓存，对未缓存段落按当前视口及下方一屏优先分批调用 AI 翻译，随滚动继续，关闭即中止。
4. **跨设备 D1 缓存**：按文档路径 + 段落内容哈希 + 目标语言 + 提示词版本缓存译文，Android 与 Mac 换设备秒开；支持整篇「重新翻译」与单段失败重试。
5. **零破坏现有能力**：不改写 R2 原文件；不破坏阅读进度锚点（`data-block-id`）、历史划词摘录定位（`startOffset` / `endOffset`）与 AI 伴读。

### 非目标（Non-Goals）
- PDF、纯文本（`PlainTextViewer`）的整篇对照翻译或划词翻译。
- 中文 → 英文（`zh-en`）或其他语种翻译。
- 桌面端左右分栏对照布局。
- 离线译文缓存（Service Worker / IndexedDB）。
- 自定义术语表、翻译提示词编辑 UI、多模型切换 UI。
- 在中文译文上创建划词摘录/批注（允许浏览器原生复制中文译文，但划词工具栏不对译文块弹出）。

### 反目标（Anti-Goals）
- **禁止修改 R2 原始 Markdown 文件**（译文仅存于 D1 并作为客户端只读展示层挂载）。
- **禁止向前端暴露 `AI_API_KEY` 或上游地址**（全部经 Worker `/api/translations*` + `requireOwner` 代理）。
- **禁止把代码块、数学公式、Mermaid 或纯中文段落送往 AI 翻译**。
- **禁止通过 `innerHTML` 注入模型返回的原始 HTML**（所有译文节点均由安全 DOM API 构造，防 XSS）。

---

## 2. 已确认决策与我的工程判断

### 用户确认（Round 1）
1. **文档范围**：首版仅覆盖 Markdown 文档（`你的选择`）。
2. **对照排版**：段落下方紧跟译文，支持 `原文 / 双语 / 仅译文` 三态切换（`你的选择`）。
3. **翻译节奏**：开启后视口优先分批翻译，随滚动自动继续，关闭即停（`你的选择`）。
4. **翻译方向**：首版仅做英文 → 中文（`你的选择`）。
5. **译文缓存**：存入 D1 数据库，按内容哈希跨设备复用，支持重新翻译（`你的选择`）。

### 我的工程判断（请审批时一并确认）
- **默认开启状态**：打开文档默认停留在 `原文`（避免打开中文笔记或误点长文时产生意外 AI 消耗）；用户最近偏好的活跃模式（`双语` 或 `仅译文`）记在 `localStorage`（`any-reader:tr-active-mode`，默认 `bilingual`），点击翻译按钮即进入该模式；若该篇已有 D1 缓存，切入后直接秒显缓存译文。
- **跳过非英文段落**：首版固定英→中，对提取后不含足够英文正文的段落（移除行内代码、URL、数字、标点后，ASCII 字母少于 2 个或中文字符占比 ≥ 40%）自动跳过不发请求。
- **批处理与并发**：每批最多 6 段且源文本总计 ≤ 2,400 字符；客户端维持 **单并发优先级队列**（视口内可见段落最优先，其次视口下方预取区），避免触发上游 429 限流与 Workers 资源抖动。
- **单篇重新翻译行为**：点击「重新翻译」时先清空该篇在 D1 的 `zh` 缓存（`DELETE /api/translations`），再按当前视口重新分批翻译（不会一次性把整篇长文全量重翻导致额度突增）。
- **AI 未配置时隐藏入口**：复用 `/api/auth/me` 已有的 `features.ai`，当 `aiEnabled === false` 时不显示翻译入口（与 AI 伴读保持一致）。

---

## 3. 架构与数据流

```
[MdViewer 渲染原文 DOM]
        │
        ├─ 1. 扫描可翻译段落（跳过代码/公式/Mermaid/纯中文）
        │     提取占位符保护后的源文本 -> 计算稳定 contentHash
        │
        ├─ 2. 用户切换至「双语」或「仅译文」
        │     └─ GET /api/translations?path=<docPath>&lang=zh
        │           └─ 命中缓存的段落立即挂载 .md-tr 译文节点
        │
        └─ 3. IntersectionObserver 监听未缓存段落（视口内优先 + 下方 800px 预取）
              └─ 优先级队列按批（≤6段 / ≤2400字，单并发）
                    └─ POST /api/translations/batch
                          ├─ Worker 查 D1（防并发重复翻）
                          ├─ 仅将未命中项调用 AI_BASE_URL / AI_MODEL（严格 JSON 输出）
                          ├─ Upsert 写入 D1 translations 表
                          └─ 返回 { translations, failed } -> 客户端安全挂载 DOM
```

---

## 4. 数据存储设计（D1）

新增迁移文件 `migrations/0004_translations.sql`：

```sql
-- Cached EN->ZH block translations for Markdown documents (single Owner).
CREATE TABLE IF NOT EXISTS translations (
  doc_path       TEXT NOT NULL,
  content_hash   TEXT NOT NULL,
  target_lang    TEXT NOT NULL DEFAULT 'zh',
  prompt_version INTEGER NOT NULL DEFAULT 1,
  translated     TEXT NOT NULL,
  model          TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (doc_path, content_hash, target_lang, prompt_version)
);

CREATE INDEX IF NOT EXISTS idx_translations_doc
  ON translations(doc_path, target_lang, prompt_version);
```

说明：
- 主键包含 `content_hash`：当 R2 中的 Markdown 文件发生局部修改时，未改动段落继续命中缓存，仅改动段落重新翻译。
- 主键包含 `prompt_version`（当前常量 `TRANSLATION_PROMPT_VERSION = 1`）：未来升级翻译策略时可无痛失效旧译文。
- 无需定时清理任务；单篇可通过 `DELETE /api/translations?path=...` 手动清除重译。

---

## 5. Worker API 设计

所有接口挂在 `src/worker/index.ts`，由新模块 `src/worker/translations.ts` 实现，并共享 `src/shared/translation.ts` 中的类型、常量与文本哈希/跳过判定逻辑。

### 鉴权与安全（与现有接口一致）
- 全部 `/api/translations*` 路由使用 `requireOwner` 中间件。
- 写/删接口（`POST /api/translations/batch`、`DELETE /api/translations`）严格复用 `clips` 的同源 `Origin` 校验（`Origin` 头必须存在且等于 `new URL(request.url).origin`，缺失或跨源均返回 `403`，与 `src/worker/clips/index.ts` 保持一致；`我的判断`）。
- `docPath` 使用 `isValidKey(docPath)` 校验；`targetLang` 仅接受 `'zh'`。

### 接口契约

1. **`GET /api/translations?path=<docPath>&lang=zh`**
   - 返回当前文档、当前 `promptVersion` 下的全部缓存译文（单次查询上限 2,000 条）：
   - `200`: `{ items: Record<string, string>, promptVersion: number }`（key 为 `content_hash`，value 为含占位符的译文文本）。

2. **`POST /api/translations/batch`**
   - 未配置 AI 时返回 `503 { error: "AI 服务未配置" }`。
   - 请求体：
     ```ts
     interface TranslateBatchRequest {
       docPath: string;
       targetLang: 'zh';
       items: Array<{
         hash: string;      // 16位十六进制，与服务端重新计算一致校验或规范化校验
         text: string;      // 含 {{C0}}/{{M0}} 占位符的源文本，单条 ≤ 3000 字符
         kind: 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'caption';
       }>;
     }
     ```
   - 校验：
     - `items` 为非空数组，长度 `1..10`，全部 `text` 总长度 ≤ `6000`。
     - 服务端对每条 `text` 用同一 `hashTranslationSource(text)` 函数计算标准 `content_hash`（防止客户端伪造/不一致缓存键），并在批内按 `content_hash` 去重。
   - 处理流程：
     - 先查 D1，已存在的直接归入 `translations`（同时记入 `cached`）。
     - 对未命中项构造一次 Chat Completions 请求（非流式，`temperature: 0.2`，复用 `resolveChatBaseUrl(env.AI_BASE_URL)` 与 `env.AI_MODEL`）。
     - System Prompt 约束：
       - 将英文技术文档片段翻译为自然、准确的简体中文；
       - 保留常见英文技术专有名词（如 API、Worker、React、DOM、HTTP、SQLite 等）；
       - **原样保留**所有 `{{C0}}`、`{{M0}}` 等双花括号占位符及其编号，不得翻译、删改或拆开；
       - 严格输出 JSON：`{"translations":[{"id":"<hash>","text":"<中文译文>"}]}`，不得输出多余说明文字。
     - 响应解析：去除可能包裹的 Markdown 代码围栏后 `JSON.parse`；逐条校验 `id` 属于本次请求且 `text` 为非空字符串；成功项批量 upsert 写入 D1，缺失或非法项记入 `failed` 数组。
     - 若整批上游报错（401/403/429/5xx/网络失败），映射友好中文错误并返回 `502`（复用 `ai.ts` 风格错误映射）。
   - `200`: `{ translations: Record<string, string>, failed: string[], cached: string[] }`。

3. **`DELETE /api/translations?path=<docPath>&lang=zh`**
   - 删除该文档在 `translations` 表中对应 `target_lang` 的所有缓存记录。
   - `200`: `{ ok: true }`。

---

## 6. 客户端 DOM 集成与现有能力保护

### 6.1 段落扫描与占位符提取（`src/client/translation/segments.ts`）
在 `MdViewer` 渲染出 `.md-content` 后，扫描可翻译节点：
- **扫描范围**：`h1, h2, h3, h4, h5, h6, p, blockquote, li, td, th, figcaption`。
- **容器去重规则**：
  - `blockquote` 内部若有 `<p>` / 列表等子块，翻译子块而非外层 `blockquote`；仅当 `blockquote` 直接包含文本节点时才作为整体翻译。
  - `li` 若包含 `<p>`（松散列表），翻译其子 `<p>`；若为紧凑列表（`<li>text <code>x</code><ul>...</ul></li>`），只提取该 `<li>` 自身直接归属的行内节点（跳过嵌套 `ul`/`ol`/`.codeblock`/`.mermaid-block`/`.math-block`）。
  - 跳过 `.codeblock`、`pre`、`.mermaid-block`、`.math-block`、`.katex` 以及任何 `[data-bilingual-tr]` 内部节点。
- **占位符保护**：
  - 遍历段内子节点：
    - `<code>` → 记录原始 DOM 引用并替换为 `{{C0}}`、`{{C1}}`...
    - `.katex`（行内公式）→ 记录原始 DOM 引用并替换为 `{{M0}}`、`{{M1}}`...
    - `<img>` / `<br>` → `<img>` 跳过（纯图片段落会被无英文规则自然跳过），`<br>` 转为换行符。
    - 其余文本/强调/链接保留纯文本内容。
  - 规范化空白后做 `shouldTranslateEnToZh(text)` 判断（去除占位符、URL、数字、标点后需含 ≥2 个拉丁字母且 CJK 占比 < 40%）。
  - 用共享 `hashTranslationSource(normalizedText)` 生成 16 位十六进制 `contentHash`。
- **安全渲染译文节点（无 `innerHTML`）**：
  - 按正则 `/\{\{([CM])(\d+)\}\}/g` 拆分译文字符串：普通文本创建 `TextNode`，合法占位符克隆对应的 `<code>` 或 `.katex` 节点插入；未知/损坏占位符直接按纯文本或忽略处理，绝不抛错、绝不执行 HTML。

### 6.2 译文节点挂载与三态显示
- **挂载位置**：
  - `h1`–`h6`、`p`、`figcaption`（及直接文本 `blockquote`）：在原元素**紧后方**插入同级 `<div class="md-tr" data-bilingual-tr="1" data-tr-hash="..." data-tr-kind="...">`。
  - 紧凑 `<li>`、`<td>`、`<th>`：将原节点内属于本条目的直接行内子节点包裹进 `<span class="md-tr-orig">`（不增删任何文本字符，保持全部既有 `<mark>` 高亮和文本偏移完全不变），在其后插入 `<span class="md-tr md-tr-inline" data-bilingual-tr="1" ...>`。
- **三态展示规则（通过 `.md-content` 的 `data-tr-mode="original|bilingual|translated"` 控制）**：
  - `original`（原文）：隐藏所有 `[data-bilingual-tr]`；所有原文正常显示。
  - `bilingual`（双语）：原文与 `.md-tr` 同时显示；正在请求中的段落显示柔和骨架条，失败段落显示「翻译失败 · 重试」内联按钮。
  - `translated`（仅译文）：仅对**已有完成译文**的段落设置 `data-tr-has="1"` 并隐藏其原文部分（原块或 `.md-tr-orig`），`.md-tr` 切换为主正文色；尚未译完、跳过（纯中文/代码/图片/公式/图表）或失败的段落保留原文显示，避免页面出现空白断层。

### 6.3 保护阅读进度、划词摘录与 Mermaid
这是本次实现必须严格通过自动化测试的硬不变量：
1. **`src/client/progress.ts`**：
   - `tagBlocks(container)` 跳过所有带 `[data-bilingual-tr]` 的直接子元素，保证 `data-block-id` 编号与开启翻译前逐一对应。
   - `measureScroller` 与 `restoreScroller` 跳过 `[data-bilingual-tr]`；当某块在 `仅译文` 模式下被隐藏（`getBoundingClientRect().height === 0` 且紧随其后的同级 `[data-bilingual-tr]` 可见）时，改以该译文块的几何位置代替测量/滚动定位，确保 `仅译文` 模式下滚动恢复同样精准。
2. **`src/client/text-marks.ts`**：
   - `collectTextNodes(container)` 与 `containerText(container)` 跳过位于 `[data-bilingual-tr]` 内部的全部文本节点，保证 `applyAnnotationHighlights` 在双语/仅译文状态下重绘批注时，字符偏移量与原文模式下完全一致。
3. **`src/client/annotations/selection.ts`**：
   - `resolveSelectionRoot`：若选区起点或终点位于 `[data-bilingual-tr]` 内，直接返回 `null`（不弹出摘录/AI 划词条，浏览器原生复制照常工作）。
   - `boundaryOffset`：在遍历文本节点计算偏移时跳过 `[data-bilingual-tr]`，确保用户在双语模式下对英文原文（特别是紧凑列表与表格）划词新建摘录时，保存的 `startOffset`/`endOffset` 与关闭翻译时完全一致。
4. **`MdViewer.tsx` 与 `App.tsx` 生命周期与批注跳转**：
   - 切换文档或 `rendered.html` 变化时，先清理旧的翻译状态与 `AbortController`，再基于最新 DOM 扫描段落。
   - 切换 `原文 / 双语 / 仅译文` 不触发 `rendered.html` 重新赋值，从而不重绘 Mermaid 图表、不丢失滚动位置。
   - **摘录跳转联动（`我的判断`）**：在 `仅译文` 模式下原文块隐藏，若用户从 `AnnotationsPanel` 点击某条文字摘录跳转（`jumpToAnnotation`），自动将 `trMode` 从 `translated` 切为 `bilingual`（保持翻译控制条开启），待下一帧原文与 `<mark>` 显示后再滚动并闪烁高亮，保证原摘录与气泡正常可用。

---

## 7. 交互与视觉方向（沿用「暖纸 / 墨夜」设计系统）

- **设计基准**：完全沿用 `src/client/index.css` 中已批准的「暖纸（light）」与「墨夜（dark）」设计令牌，不引入新色板或额外字体。
- **入口与控制条状态机（双状态：`barOpen` + `trMode`，`我的判断`）**：
  - **桌面端 `TopBar`**（阅读页且 `kind === 'markdown' && aiEnabled`）：在字号 `.seg` 与大纲按钮之间新增 `Languages` 图标按钮（`aria-label="中英对照翻译"`，`aria-pressed={barOpen}`）。点击开启控制条并恢复上次活跃模式（`双语` 或 `仅译文`）；若控制条已开启，再点则关闭控制条、切回 `原文` 并中止进行中的翻译请求。
  - **手机端 `MobileRadialMenu`**（阅读页且 `kind === 'markdown' && aiEnabled`）：新增一个 `翻译` 径向按钮（`Languages` 图标，`accent: barOpen`），点击切换开启/关闭控制条与翻译。
- **翻译控制条（桌面与手机统一，`barOpen === true` 时显示）**：
  - 贴合阅读区顶部（不遮挡正文标题，固定一行，支持横向自适应不溢出 390px 屏）：
    - 左侧：三态分段开关 `.seg`：`原文` / `双语` / `仅译文`。在控制条内点 `原文` 会切回原文显示并立即中止进行中的请求，但**保留控制条显示**，方便手机端临时瞄一眼原文后一键切回 `双语` / `仅译文`（无需重新拉出径向菜单）。
    - 中间：简洁状态文案（如 `正在翻译 6/24`、`已译 24 段`、`2 段失败`）。
    - 右侧：「重新翻译」图标按钮（`RotateCw`，清空本篇 D1 缓存并按当前视口重新翻译）+ 关闭按钮（`×`，切回 `原文`、中止请求并收起控制条）。
- **译文排版细节**：
  - **双语模式**：`.md-tr` 使用 `--font-reading`，字号略收一档（`0.94em`，行高 `1.78`），文字色 `--color-text-secondary`，左侧 `2px solid var(--color-border)` 细线 + `padding-left: 12px`，紧贴上方英文段落（`margin-top: -6px; margin-bottom: 18px`），形成清晰的「英+中」配对视觉组。
  - **标题译文**（`.md-tr-heading`）：无左细线，紧跟英文标题下方，继承略小一号衬线体，克制不喧宾夺主。
  - **仅译文模式**：`.md-tr` 去掉左细线与左缩进，文字色恢复 `--color-text`，字号 `1em`，阅读观感等同原生中文文档。
  - **加载与错误态**：仅对当前正在请求的批次展示 1–2 行柔和脉动占位条（`--color-fill`），不给整篇未滚到的段落挂满 loading；失败段落在段落下方显示柔和错误提示和「重试」按钮。

---

## 8. 留给实现者自行决定的细节

以下属于实现层细节，在不违背上述约束的前提下由实现阶段确定：
- 具体 Prompt 措辞微调（满足技术中文自然度、保留占位符和严格 JSON 输出即可）。
- `src/client/translation/` 目录内的内部模块拆分与 hook 组织方式。
- 视口观察器防抖时间（建议 120–200ms）与骨架条动画曲线微调。
- 失败后的轻量自动重试次数（建议批内失败不无限自动重试，直接把失败项交给用户点单段「重试」）。

---

## 9. 验收标准与验证计划

1. **单元测试与 Worker 集成测试（Vitest）**：
   - `shouldTranslateEnToZh`：英文技术段落返回 true；纯中文、纯代码、纯数字/URL、空段落返回 false。
   - 占位符提取与安全重建：含行内 `<code>` 和 `.katex` 的英文段落正确替换并还原；模型输出 `<script>` 或损坏占位符时不执行脚本、不崩溃。
   - 不变量测试：双语与仅译文模式下，`tagBlocks` 生成的 `data-block-id` 集合与原文模式完全一致；`applyAnnotationHighlights` 与 `readSelection` 的偏移量与原文模式完全一致；选区落在 `.md-tr` 内时 `readSelection` 返回 `null`。
   - Worker `/api/translations*` 测试（内存 SQLite + mock OpenAI）：未登录 401、跨源 403、AI 未配置 503、合法批翻译写入 D1 并返回、二次请求 100% 走 D1 缓存不调上游、修改单段原文仅重翻改动段、`DELETE` 清空缓存、上游失败返回 502。
2. **全量校验**：`npm run verify`（`tsc --noEmit` + 全量 Vitest + `vite build`）通过。
3. **视觉与真机/浏览器核验**：
   - 本地无头浏览器对 390px 手机（暖纸/墨夜）与 1280px 桌面（暖纸）的双语态、仅译文态截图检查 0 横向溢出、排版层级清晰。
   - 部署前需在远程 D1 应用 `0004_translations.sql`；线上实测 `deepseek-v4.1-flash` 实际响应耗时与翻译质量（如实报告，不预判成功）。
