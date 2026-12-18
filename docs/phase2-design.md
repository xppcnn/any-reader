# Any Reader — Phase 2 设计文档（阅读连续性 · PDF · PWA · 网页上传）

本文档定义 Any Reader 的 Phase 2：在已上线的 Phase 1（登录、私有 R2 代理、Markdown 阅读、书架页、全局设置）之上，补齐 **D1 跨端阅读进度**、**PDF 在线阅读**、**PWA** 与 **网页端上传**。四项全部纳入 Phase 2，分两批交付：**2A**（进度同步 + PDF + 书架续读）先上线，**2B**（PWA + 网页上传）随后。

Round 1 的七个问题已按你的选择定为：分两批交付、书卡显示进度并续读、多端进度 Last-Write-Wins、PDF 连续滚动虚拟化、PWA 仅缓存应用壳、网页上传支持电脑整文件夹 + 手机多文件、D1 由我通过已登录的 wrangler 创建并迁移。

## 1. 目标与非目标

### 1.1 Phase 2 目标

- **2A · 跨端阅读进度：**以“块级锚点 + 块内比例”记录每篇文档读到哪，桌面与手机切换时恢复到同一段附近；书架书卡显示进度并支持一键续读。
- **2A · PDF 在线阅读：**用 pdf.js 在浏览器内连续滚动、按视口虚拟化渲染大 PDF，走既有 `/api/file` 的 HTTP 206 Range，不整本下载、不阻塞首屏。
- **2B · PWA：**可安装到主屏/桌面，Service Worker 只缓存应用壳，文档与图片始终联网并鉴权。
- **2B · 网页端上传：**电脑浏览器可选整个文件夹上传（保持目录层级、并发队列、失败重试），手机可多选文件上传；上传后书架即时刷新。

### 1.2 非目标（Phase 2 不做）

- 不做多用户、注册、共享/权限（Phase 3）与网页/X 剪藏（Phase 4）。
- 不做离线文档缓存：PWA 不把 Markdown/PDF/图片写入浏览器缓存（公司电脑退出即净）。
- PDF 首版只做阅读：不做批注、表单填写、PDF 全文搜索与文本选中复制（文字层作为后续增强）。
- 不做跨设备实时推送进度（打开文档时拉取即可），不做进度历史版本与手动回滚（只有最新一条）。
- 不做 D1 文件名索引与全局搜索（仍按 R2 按层懒加载）。
- 网页上传不替代大目录首传：GB 级目录仍推荐 rclone / `npm run upload:r2`，浏览器上传定位为轻量补充。

### 1.3 禁止项（Anti-Goals）

- Service Worker 严禁缓存 `/api/*` 响应（尤其 `/api/file` 的正文、PDF 分片与图片），只允许缓存静态应用壳。
- 阅读进度只存元数据（路径、锚点、索引、比例、时间、设备名），严禁把文档正文写入 D1。
- 上传接口必须复用 Owner Cookie 鉴权与 `src/shared/path.ts` 校验，严禁信任客户端路径、文件名或 Content-Type；不得新增任何免鉴权写入入口。
- pdf.js、cmaps、字体等资源全部自托管进构建产物，不走 CDN；不关闭 `securityLevel`、不放开现有 CSP/sandbox 头。
- 不新增云资源依赖（除 D1 数据库 `any-reader-db`），不引入 Redis、KV 或外部搜索服务。

## 2. 交付批次

1. **2A-1 D1 与进度接口**
   创建 D1 数据库 `any-reader-db`、绑定 `DB`、迁移 `reading_progress` 表；实现进度读写 API（Worker + 类型 + 校验 + 测试）。
2. **2A-2 前端进度采集、恢复与书架续读**
   阅读页对 Markdown/纯文本按块采集并节流保存；打开文档时恢复；书架书卡显示“已读 X / Y 篇 · 上次 …”并改为点击续读。
3. **2A-3 PDF 在线阅读**
   接入自托管 pdf.js（动态 chunk + local worker/cmaps/fonts）、连续滚动虚拟化、缩放/适宽/页码跳转，进度以页锚点接入同一张进度表；替换现有 PDF 下载卡片。
4. **2B-1 PWA 应用壳**
   manifest、图标、iOS meta、Service Worker 壳缓存（只缓存静态资源与导航回退，排除 `/api/*`）与离线占位提示。
5. **2B-2 网页端上传**
   新增 `PUT /api/upload` 流式写入 R2；书架新增上传入口与上传弹层（文件夹/多文件选择、并发队列、进度、失败重试、大小限制提示）。

## 3. 数据与 API 设计

### 3.1 D1 表结构（单 Owner，无 user 列）

```sql

CREATE TABLE reading_progress (
  doc_path    TEXT PRIMARY KEY,   -- R2 key，按 src/shared/path.ts 校验
  anchor      TEXT NOT NULL,      -- 块锚点：Markdown 为 heading slug 或 "block-<n>"；PDF 为 "pdf"
  block_index INTEGER NOT NULL,   -- 0 基块序号（PDF 为 1 基页码），锚点失效时的兜底
  fraction    REAL NOT NULL,      -- 块内/页内比例 0..1（保留 2 位小数）
  device      TEXT NOT NULL DEFAULT '', -- 设备标识（localStorage 随机 ID + 短标签，仅展示/排查）
  updated_at  INTEGER NOT NULL    -- 服务端写入时的 epoch ms，LWW 依据
);
CREATE INDEX idx_reading_progress_updated ON reading_progress(updated_at DESC);

```

迁移文件放在 `migrations/0001_reading_progress.sql`；`wrangler.jsonc` 新增 `d1_databases` 绑定：`binding: "DB"`、`database_name: "any-reader-db"`、`database_id` 为 `wrangler d1 create` 的输出、`migrations_dir: "migrations"`。新增 npm 脚本：`db:migrate:local` 与 `db:migrate:remote`；本地 `vite dev` 直接使用 Miniflare D1，测试用内存 FakeD1。

### 3.2 进度 API（全部 Owner 鉴权，返回 JSON 统一 `{ error }`）

| 路由 | 请求 | 响应与规则 |
| --- | --- | --- |
| `PUT /api/progress` | Body `{ path, anchor, index, fraction, device? }` | 校验：`isValidKey(path)`；`anchor` 为 1–120 字符非空串；`index` 为 0–100000 整数；`fraction` 0–1（服务端钳制并保留两位）；`device` ≤ 64 字符。非法返回 `400`，未登录 `401`。<br>写入：`INSERT … ON CONFLICT(doc_path) DO UPDATE`，`updated_at` 使用服务端 `Date.now()`（避免客户端时钟偏差）；成功返回 `200 { ok: true, updatedAt }`。 |
| `GET /api/progress?path=<key>` | 无 | 合法路径返回 `200 { progress: null \| { path, anchor, index, fraction, updatedAt, device } }`；不存在返回 `progress: null`（不报 404）。 |
| `GET /api/progress` | 无（可选 `?limit=`，默认 2000 上限） | 返回 `200 { entries: [{ path, anchor, index, fraction, updatedAt }] }`，按 `updated_at DESC` 限量读取；供书架聚合各书进度与最近阅读时间，不递归扫描 R2。 |

### 3.3 上传 API（2B）

| 路由 | 请求 | 响应与规则 |
| --- | --- | --- |
| `PUT /api/upload?path=<key>` | Body 为文件原始二进制流（`application/octet-stream`，XHR 直传）；`path` 为完整 R2 key | 鉴权：Owner Cookie；跨站请求被 `SameSite=Strict` 阻断，不依赖 onChange 等危险方法。<br>校验：`isValidKey(path)`；`Content-Length` 超过 95MB 返回 `413 { error, limit }`（Workers 免费版请求体上限 100MB）；未提供长度时按流截断并中止（不落半截对象）。<br>写入：`BUCKET.put(path, request.body, { httpMetadata: { contentType: mimeForPath(path) } })`，直接流式转写、不整体缓冲进内存；同名 key 覆盖。<br>返回 `200 { ok: true, path, size }`；R2 或校验失败返回明确 `4xx/5xx { error }`。上传后 `/api/tree` 与 `/api/file` 无需额外改动即可读到。 |

【默认选型】不引入 multipart 与断点续传：单文件一次流式 PUT。删除对象不在 Phase 2 范围（仍用 rclone/控制台）。

## 4. 跨端阅读进度

### 4.1 块锚点的定义与采集

- **块集合：**渲染完成后，给 Markdown 正文容器 `.doc` 的直接子元素按顺序打上 `data-block-id`：标题元素复用现有 `markdown-it-anchor` 的 slug（如 `h2-多数派与提交索引`，加标签前缀避免与其它块冲突）；其余顶层块为 `block-<序号>`。每个块同时记录顺序序号。PDF 以每页容器为块，锚点固定为 `pdf`。
- **采集算法（纯函数，可单测）：**以阅读滚动容器的顶部加 `min(80px, 视口高度 10%)` 为参考线，取参考线所在的第一个块；`fraction = clamp((参考线 y − 块顶 y) / 块高, 0, 1)`，保留 2 位小数。若参考线落在块间隙，取最近的上一个块 fraction=1。
- **节流与落盘：**滚动时 rAF 采样、每 800ms 最多发一次 `PUT /api/progress`（仅当锚点/比例变化超过阈值）；切换文档、路由离开、`pagehide`/`visibilitychange` 时用 `fetch(..., { keepalive: true })` 冲刷最后一次位置；同一文档的请求串行化，失败静默忽略（下次滚动或离开时重试），`401` 交给现有登录失效流程。
- **恢复算法：**文档渲染完成后读取 `GET /api/progress?path=`。若 URL 带 `#hash` 则优先按页内锚点跳转、不覆盖恢复；否则先按 `anchor` 查找块（找不到时按 `block_index` 钳制到有效范围），滚动到 `块顶 y + fraction × 块高 − 顶部参考线偏移`。图片/Mermaid 异步加载完成后再校正一次（使用同一块锚点，不依赖绝对高度）。
- **恢复提示：**恢复非零位置后，在正文右上角显示一条 3 秒后淡出的轻提示「已恢复到上次阅读位置 · 回到顶部」（可点击回到顶部并清零进度），不打断阅读。
- **PDF 锚点：**锚点 `pdf`、`index` = 顶部可见页（1 基）、`fraction` = 该页顶部被滚过的高度比例；恢复时滚动到对应页与页内偏移；进度展示为「第 N / M 页 · 42%」。

### 4.2 书卡进度与续读规则

- **已读判定：**某文档存在进度记录且不在开头（`block_index > 0` 或 `fraction ≥ 0.05`，PDF 为页码 > 1 或页内比例 ≥ 0.05 的前一页判定？统一按 `index > 基线` 处理，PDF 基线为第 1 页）即视为“已读/已开始”。
- **文件夹书卡：**取该书前缀下的进度记录：已读篇数 = 其中「已开始」且为该书直接子级文档的条数；分母沿用书卡现有「N 篇文档」（直接子级文件数）。副信息显示为 `已读 12 / 51 篇 · 上次 3 天前`；没有任何进度时仍显示 `51 篇文档`。相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 超过 30 天显示日期。
- **单篇书卡：**有进度时副信息显示 `单篇文档 · 已读 35%`（PDF 为 `第 3 / 12 页`），无进度保持 `单篇文档 · 大小`。
- **点击续读：**点文件夹书卡时，若该书前缀下存在进度记录，打开 `updated_at` 最新的那篇并恢复位置（优先最近阅读）；没有记录则沿用 `resolveFirstDoc` 打开自然排序第一篇。点单篇书卡直接打开该文件并恢复位置。
- **其他入口：**侧栏目录/大纲/互链打开文档时同样恢复该文档已保存位置；面包屑点书名回到书卡续读入口的等价目标（或进入该书最近阅读页）。
- **设备标识：**首次读取时生成随机 ID 存入 `localStorage['any-reader:device']`，并附带可读标签（如「Safari · iOS」）随进度上报，仅用于展示与排查；多端同时更新按服务端最后到达为准。

## 5. PDF 在线阅读

- **依赖与自托管：**新增 `pdfjs-dist`（锁定版本）。渲染入口按需 `import()` 拆为独立 chunk；`pdf.worker.min.mjs` 由 Vite 打包为独立 worker；`cmaps/` 与 `standard_fonts/` 复制到 `public/pdf/` 随构建产物发布，`getDocument` 传入本地 `cMapUrl` / `standardFontDataUrl`，全程不依赖 CDN。
- **取数与 Range：**`getDocument({ url: '/api/file?path=…', withCredentials: true, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: false })`，pdf.js 自动发 `Range` 请求，命中既有 `206` 与 `ETag`。若 pdf.js 需要 `HEAD` 探测，则给 `/api/file` 补 `HEAD`（同鉴权/校验，仅返回头部无正文）。
- **虚拟化渲染：**先读 `numPages` 与每页 Viewport 尺寸，渲染等高的占位页列表（总页数可达数百页）；用 `IntersectionObserver` 仅对进入视口 ±2 页的页面创建 canvas 并按 `devicePixelRatio` 渲染，离开较远的页释放 canvas 引用。工具条：页码输入跳转（`3 / 52`）、缩小/放大（0.5–3 倍）、适应宽度（默认）、下载图标（同源 `/api/file`）。
- **移动端：**默认适宽连续滚动，工具条收进 PDF 顶栏（与阅读页顶栏共用返回/设置入口）；缩放按钮保持 44px 热区；不启用双指捏合（首版由按钮控制）。
- **进度：**接入 4.1 的 PDF 锚点；滚动节流保存（页码 + 页内比例），重新打开恢复到对应页偏移；书架显示「第 N / M 页」。
- **降级与错误：**PDF 加载/解析失败显示错误卡片（文件名、原因、重试、下载）；不支持加密 PDF 时明确提示（首版不处理密码输入）。注册表新增 `pdf` 分支，其余二进制仍走现有下载卡片；`/api/file` 的扩展名 MIME 兜底需补 `application/pdf`。

## 6. PWA（2B · 仅应用壳）

- **manifest：**`public/manifest.webmanifest`：`name: "Any Reader"`、`short_name: "Any Reader"`、`start_url: "/"`、`display: "standalone"`、主题/背景色沿用暖纸 tokens，图标 192/512/maskable（PNG，放 `public/icons/`）；`index.html` 补 apple-touch-icon、apple-mobile-web-app-capable 与 theme-color。
- **Service Worker：**生产构建时生成/更新静态缓存清单（Vite 构建插件或构建脚本，输出 `sw.js` 到静态产物）：安装阶段预缓存应用壳（`index.html` 与带 hash 的 JS/CSS/图标/字体）；`fetch` 规则：
- **请求策略：**凡 `/api/` 开头（含登录、树、文件、PDF Range、上传、进度）一律 `network-only`，不进入 Cache Storage；静态资源 `cache-first`；导航请求 `network-first`，失败时回退缓存 `index.html`。离线时打开应用显示壳，各接口错误态提示「当前离线，联网后可继续阅读」。
- **注册与更新：**仅生产环境注册 SW（开发环境不注册避免缓存干扰）；新版本 `install` 后 `skipWaiting` + `clients.claim`，页面下次导航使用新壳；登出只清 Cookie，不动壳缓存（壳内无任何私有内容）。
- **验收边界：**本轮不做离线阅读、后台同步或推送通知。

## 7. 网页端上传（2B）

- **入口：**书架页标题区右侧新增「上传」按钮（桌面文字按钮 + 图标；手机图标按钮，保持 44px 热区），点击打开上传弹层：两个操作「选择文件夹」（桌面浏览器，`<input type="file" webkitdirectory multiple>`，完整目录选择 API 不可用时自动回退）与「选择文件」（所有端，`multiple`）。
- **路径映射：**文件夹上传保留相对路径：所选文件夹名作为顶层前缀（例如选择 `Agent设计模式之美/` → key 为 `Agent设计模式之美/01｜….md` 与 `Agent设计模式之美/images/…`）；单文件上传的 key 为根目录文件名。以 `.` 开头的隐藏文件/目录跳过（与上传脚本一致）。
- **上传队列：**并发 3 个 XHR PUT（`PUT /api/upload?path=`），单文件 `application/octet-stream`；显示总体进度与逐文件状态（等待/上传中/成功/失败）；失败自动重试 2 次，仍失败列在结果区可单独重试；单文件超过 90MB 跳过并明确提示（并提示用 rclone/上传脚本）；上传中可取消剩余任务。
- **完成后：**关闭或最小化弹层并刷新书架（重新拉取根目录树与进度），若上传新增了书卡即时可见；上传到已有同名 key 直接覆盖（与脚本/rclone 一致），弹层中提示“同名文件将被覆盖”。
- **错误处理：**`401` 走登录失效流程；`413` 显示大小上限；`400` 显示非法路径；网络错误保留队列可重试。上传属于写操作，仅在 Owner 登录态可用。

## 8. 视觉与交互（沿用既有设计）

- 书架整体沿用已批准书架 UI 稿（见 Artideck [artboard/any-reader-bookshelf-ui](ryugi:artboard/any-reader-bookshelf-ui)）：书卡网格、顶栏齿轮全局设置、暖纸/墨夜双主题；Phase 2 仅在书卡 meta 行追加进度信息与在书架标题区新增「上传」按钮，不改变版式与色彩 token。
- PDF 阅读页复用阅读页三栏骨架（桌面侧栏目录 + 正文区 + 右侧大纲/页导航；手机抽屉），PDF 工具条放在正文区顶部，与现有顶栏视觉一致。
- 上传弹层与进度提示复用全局设置弹层的视觉语言（桌面右上角/居中弹层，手机底部弹层），按钮、分段控件使用现有 `.seg` 与 tokens。

## 9. 工程结构与测试

- **Worker：**`src/worker/progress.ts`、`src/worker/upload.ts`、`src/worker/index.ts` 装配；`src/worker/file.ts` 补 `HEAD`（如需要）与 PDF MIME；`src/shared/types.ts` 增补 Progress/Upload 类型；`wrangler.jsonc` 加 D1 绑定与迁移目录。
- **Client：**`src/client/progress.ts`（锚点采集/恢复/书架聚合纯函数 + 保存器）、`src/client/components/PdfViewer.tsx` + `src/client/pdf/`（页面窗口/虚拟化计算）、`src/client/components/UploadDialog.tsx` + `src/client/uploader.ts`（队列）、`Bookshelf.tsx` 进度展示与续读、`App.tsx` 恢复接线、`viewers/registry.ts` 注册 PDF；PWA 在 `src/client/pwa.ts` 与构建脚本中生效。
- **测试：**Vitest 新增：进度采集纯函数（多种块布局/间隙/分页）、恢复解析（锚点失效回退 index）、书架聚合（已读/最近/相对时间）、进度 API（FakeD1：校验、LWW、401/400）、上传 API（鉴权、路径、大小、MIME、覆盖）、PDF 虚拟化窗口计算；保留既有 99 条测试全绿。
- **本地端到端：**Miniflare D1 + 模拟 R2：滚动保存并刷新恢复、切手机视口恢复同一块、书架显示进度并续读、打开样例 PDF 验证 Range 206 与虚拟化、离线壳（断网打开壳）、上传接口用 curl/脚本实测后浏览器走一遍文件夹上传。

## 10. 验收标准

- 2A：桌面与手机打开同一篇 Markdown，位置恢复到同一块附近（跨端块锚点生效，图片加载后不偏移）；书架书卡显示「已读 X / Y 篇 · 上次 …」且点击续读最近一篇；PDF 可连续滚动阅读大文件且只在视口附近渲染页面，进度按页保存并恢复。
- 2B：应用可安装且断网时能打开应用壳并给出离线提示；`/api/*` 响应在 Cache Storage 中不存在；电脑浏览器整目录上传后书架与阅读页立即可读，手机可多选上传，错误/超限有明确提示。
- 安全：未登录访问进度与上传接口返回 401；非法路径、嵌套路径穿越、超限请求被拒；D1 中只有进度元数据，无正文。
- 质量：`npm run verify` 通过；本地端到端与线上烟测通过（上线按 2A、2B 分两次 `npm run deploy`）。

## 11. 部署与资源操作

1. 用已登录的 wrangler 执行 `wrangler d1 create any-reader-db`，把返回的 `database_id` 写入 `wrangler.jsonc` 的 `d1_databases` 绑定。
2. 应用迁移：本地 `wrangler d1 migrations apply any-reader-db --local`；线上 `wrangler d1 migrations apply any-reader-db --remote`。
3. 2A 完成后部署一次并烟测；2B 完成后再次部署并烟测。所需 Secret 不变（`AUTH_USERNAME`/`AUTH_PASSWORD`/`SESSION_SECRET` 已在线上）。

## 12. 实现补充裁决（Builder Check）

- **进度表字段：** 在 `doc_path / anchor / block_index / fraction / device / updated_at` 之外增加 `kind`（`markdown | text | pdf`）与 `total`（块数或 PDF 页数），使书架无需读正文即可显示「已读 35%」「第 3 / 12 页」。
- **「已开始」判定：** 存在进度记录且 `index > 基线`（PDF 基线为第 1 页，其余为 0）或 `fraction >= 0.05`；浏览器滚动位置 `scrollTop <= 24px` 时永不写入，只打开不滚动不会创建记录。
- **纯文本/代码文档：** 视为单块 `anchor = "text"`、`index = 0`、`total = 1`，`fraction = scrollTop / (scrollHeight - clientHeight)`，参与书架已读统计。
- **清零进度：** 新增 `DELETE /api/progress?path=`；恢复提示「回到顶部」调用删除并停止位置二次校正。
- **文件夹书卡聚合范围：** 已读篇数、最近时间与点击续读都只统计该书「直接子级文档」（与书卡「N 篇文档」口径一致）；嵌套子目录文档仍各自保存进度，从侧栏打开时恢复。
- **PDF 右侧面板：** 桌面右侧与手机大纲抽屉显示 PDF 页导航（第 1..N 页列表 + 当前页高亮），不做书签大纲解析。
- **上传流式写入：** 带 `Content-Length` 的请求把 `request.body` 直接交给 `R2.put`（固定长度流）；无长度（chunked）请求先按 95MB 上限缓冲再写入，避免失去定长流约束。

## 13. 实现与验收结论

- **已实现：** D1 数据库 `any-reader-db`（迁移 `migrations/0001_reading_progress.sql`，绑定 `DB`）、进度 API（GET/PUT/DELETE + 列表）、上传 API（`PUT /api/upload?path=`，95MB 上限）、`HEAD /api/file`、块锚点采集与恢复（Markdown/纯文本/PDF）、书架进度与续读、章节式 PDF 阅读器（pdf.js 5.7.284 自托管 worker/cmaps/fonts/wasm + 连续滚动虚拟化 + 页导航 + 缩放/适宽/页码）、PWA（manifest + 图标 + 仅应用壳 Service Worker，`/api/*` 永不缓存）、网页上传弹层（文件夹/多文件、并发 3、重试 2 次、逐文件进度与重试）。
- **验证结果：** `npm run verify` 通过（17 个测试文件、131 条测试；`tsc --noEmit` + `vite build` 成功，PDF 阅读器与 pdf.js worker 为独立异步 chunk，SW 清单 9 项）；`npm run verify:local` 通过；本地 Chrome 实测通过：滚动保存→刷新恢复→「回到顶部」清零、书架进度显示与点击续读最近文档、4 页 PDF 渲染/进度恢复/页导航跳转、网页上传后书架即时出现并可阅读、断网后应用壳与「当前离线」提示、402×874 手机视口布局；线上 D1 迁移与 `npm run deploy` 成功（版本 `cd70648b`，全局探测 `/`、`/api/auth/me`、`/manifest.webmanifest`、`/sw.js` 均 200，未登录 `/api/progress` 为 401）。
- **与设计的差异：** `/api/file` 的 `HEAD` 已补以配合 pdf.js 探测；图标由 `scripts/generate-icons.mjs` 生成；`public/pdf/` 由 `predev`/`prebuild` 自动复制且不入库；`scripts/generate-sw.mjs` 在 `postbuild` 生成 `dist/client/sw.js`。
[chosen: 批准，按此实现]


## 14. 增强：PDF 文字层与文内搜索（后续追加）

- **范围：** 在 PDF 阅读器上叠加 pdf.js TextLayer（透明可选中文字）并加入文内搜索；不包含批注、表单与 OCR。
- **文字层：** `PdfPageContent` 在 canvas 渲染后调用 `page.getTextContent()` 与 `new TextLayer({ textContentSource, container, viewport })`，在页面容器上声明 `--total-scale-factor` / `--scale-round-x/y` 与精简 `.textLayer` 样式；仅可见页（视口 ±800px）创建文字层，滚动/缩放时随页面组件重建并取消旧任务；canvas `pointer-events:none`，文字层在 canvas 之上接收选择与复制。
- **搜索：**
  - 点工具栏放大镜展开搜索栏；输入后 Enter 或点上下按钮提交；`Esc` 或关闭按钮清空并关闭。已提交查询存在时 Enter 跳到下一个、Shift+Enter 上一个（循环）。
  - 按页提取文本（`textCacheRef` 缓存，遍历 `1..numPages`）并以大小写不敏感、非重叠规则匹配，得到 `{ page, start, end }` 列表；状态栏显示 `当前 / 总数`、`搜索中…` 或 `无匹配`。
  - 高亮：`applySearchHighlights(container, ranges)` 先撤销旧 `<mark class="pdf-search-hit">`，再按页文本偏移在 text layer 的 span 文本节点内切分包裹 `<mark>`（支持跨 span 匹配）；当前匹配带 `.is-current` 与 `data-match-index`，普通匹配浅黄、当前项橙色。
  - 跨页跳转：`jumpToMatch` 通过 `data-match-index` 轮询新当前匹配（避免拿到旧高亮），必要时先把目标页滚入视口触发虚拟化渲染，找到后滚动到匹配上方约 30% 视口处；翻页/缩放后页面重建时用 ref 中的最新高亮 ranges 重新应用。
- **测试：** `test/pdf-search.test.ts`（6 条：匹配算法、循环索引、单/跨 span 高亮、当前项切换、清理还原）；浏览器实测见 README 验收对照第 7 条（文字选择、搜索 1 / 4、跨页跳转页码与高亮、缩放后保留、无匹配、关闭清理、移动端宽度）。

- **验证与部署：** `npm run verify` 通过（18 个测试文件 / 137 条）；浏览器实测通过；`npm run deploy` 成功，线上版本 `b1412c9d`。
