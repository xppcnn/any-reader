# Any Reader

跨端私有文档阅读器：把一整套 Markdown 目录、PDF、图片与剪藏文章放进私有 Cloudflare R2，通过 Cloudflare Workers + D1 + Queues 与内置单账号登录页，在公司电脑、个人电脑与手机上安全地阅读、摘录、AI 伴读与中英对照翻译。

设计文档：`docs/phase1-design.md`、`docs/phase2-design.md`、`docs/artideck/specs/2026-12-19-phase4-web-clipper-design.md`、`docs/artideck/specs/2026-12-21-bilingual-translation-design.md`、`docs/artideck/specs/2026-12-22-clipper-expansion-design.md`、`docs/artideck/specs/2026-12-22-background-translation-design.md`、`docs/artideck/specs/2026-12-28-clips-tag-library-design.md`、`docs/artideck/specs/2026-12-29-bearer-token-auth-design.md`。

## 功能范围（已上线）

- **内置单账号登录页**：用户名 / 密码由环境变量或 Secret 提供，登录成功后签发 `HttpOnly; SameSite=Strict; Secure`（本地 HTTP 除外）的 HMAC-SHA256 签名 Cookie，7 天有效；退出即刻清除。
- **私有 R2 目录树懒加载**：按层读取，自然排序（`ch2.md` 在 `ch10.md` 前），自动隐藏 `.DS_Store` 与 `.` 开头的隐藏项。
- **私有 R2 文件代理**：严格路径校验，完整 `HTTP 206 Range` 支持，`ETag` 透传、扩展名兜底 `Content-Type`、`.svg` 附加 `Content-Security-Policy: sandbox`；客户端支持 UTF-8 / UTF-16 BOM / GB18030 / GBK 文本编码自动回退解码。
- **高保真 Markdown 阅读**：标准 GFM 相对路径（`./`、`../`，兼容空白/中文/百分号文件名）、中文标点相邻强调/删除线优化、YAML Frontmatter、KaTeX 公式、按需加载的 Mermaid 流程图（失败降级显示源码）、highlight.js 代码高亮、代码复制、相对图片与原始 HTML `<img>` 重写（外链图片统一 `referrerpolicy="no-referrer"`）、相对 `.md` 互链 SPA 跳转与外链加固、DOMPurify 清洗、TOC 大纲与滚动跟随。
- **书架首页**：登录后默认进入书架，顶层文件夹与根目录 `.md` 各算一本书；点书卡直接进入或续读，面包屑可回到书架；空桶时给出上传引导。
- **安静克制的双端阅读体验**：暖纸 / 墨夜双主题、三档字号、桌面三栏（目录 + 正文 + 大纲）与移动端自由拖拽贴边径向悬浮菜单、`?file=` URL 同步与浏览器前进/后退。
- **跨端阅读进度（Phase 2）**：D1 表 `reading_progress` 以「块级锚点 + 块内比例」记录阅读位置（Markdown / 纯文本 / PDF），最后写入为准；打开文档自动恢复并支持「回到顶部」。
- **PDF 在线阅读（Phase 2）**：pdf.js（`pdfjs-dist`）自托管 worker / cmaps / 字体 / wasm，连续滚动 + 视口虚拟化、适宽/缩放/页导航/文字层选择复制与全文高亮搜索。
- **PWA（应用壳）与网页端上传（Phase 2）**：Service Worker 预缓存应用壳，`/api/*` 永不缓存；支持 Android PWA `share_target`；网页端支持桌面目录/多文件与手机多选上传（单文件上限 90MB）。
- **摘录批注与 AI 伴读问答**：支持 Markdown / 纯文本 / PDF 划词收藏高亮、图片/Mermaid/PDF 单页摘录与笔记编辑、全局摘录视图与导出；集成 OpenAI 兼容流式 AI 伴读问答（文字、图片、图表、PDF 页图、全文与自由提问）并记录问答历史（D1 `annotations` / `qa_history`）。
- **Markdown 中英对照翻译（前台即时 + 后台全篇混合）**：支持 `原文 / 双语 / 仅译文` 三态切换（段落下紧跟译文），默认按当前视口优先分批英译中，自动跳过代码块、公式、Mermaid 与纯中文段，按内容哈希持久化缓存至 D1（`translations`）实现跨端秒开；控制条支持一键「后台全篇」，前端视口优先提交未译段清单至 D1（`translation_jobs`）并由独立 Cloudflare Queue（`any-reader-translations`）按小批（≤6 段 / 2400 字、1s 节流）顺序接力翻译，关闭页面或锁屏后后台照常完成，重开文档自动同步进度，支持随时取消与单篇重译，全程保护阅读进度与划词批注偏移。
- **Phase 4 · 网页 / 微信公众号 / X 剪藏（稍后阅读）**：支持安卓 PWA 系统分享、Mac 无密钥跳转书签、剪贴板一键粘贴链接与手动补录；链接先入 D1（`clips`）后经 Cloudflare Queues + 定时扫描后台异步提取为 Markdown 写入 `剪藏/`。支持任意公网 HTTPS 博客（三态 `CLIP_ALLOWED_HOSTS` + DoH 双栈私网拦截）、微信公众号单篇（解锁 `#js_content`、清理跟踪参数、验证页识别）与 X（FxTwitter 主 + VxTwitter 备，覆盖单推/Note 长推/X Articles/引用/自回复串文 ≤10 条）。默认轻图片模式保留原图直链不占 R2，卡片支持按需手动「转存配图到 R2」并自动迁移图片摘录 `asset_key`。

**尚未开始的主线阶段**：Phase 3（单目录加密分享，`/s/:token`、提取码、有效期与只读隔离，模块边界已在 `src/shared/path.ts` 预留）。

## 技术栈

- Cloudflare Workers + Static Assets + `@cloudflare/vite-plugin`（1.x 稳定线配合 `wrangler.jsonc`）+ Hono + Cloudflare D1 + R2 + Queues + Cron Triggers
- React 19 + TypeScript + Vite 7 + Tailwind CSS v4
- markdown-it + markdown-it-anchor + markdown-it-task-lists + highlight.js + KaTeX + Mermaid（动态 `import()` 拆分 chunk）+ DOMPurify
- `pdfjs-dist`（自托管懒加载）+ OpenAI SDK（伴读问答 & 中英对照翻译）+ `defuddle` & `linkedom`（网页剪藏正文提取）
- Vitest + jsdom

## 快速开始（本地）

要求 Node.js ≥ 22.12、npm。

```bash
npm install

cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，设置 AUTH_USERNAME / AUTH_PASSWORD（可选 SESSION_SECRET）

npm run db:migrate:local  # 对本地模拟 D1 应用 migrations/（阅读进度表，只需一次）
npm run seed:local        # 把 seed/ 下的 17 个样例对象写入本地模拟 R2
npm run dev               # 启动 Vite + Workers 本地运行时（predev 自动复制 pdf.js 资源到 public/pdf）
```

打开终端输出的本地地址（默认 `http://localhost:5173`），使用 `.dev.vars` 里的账号登录。

### 手机 / 局域网联调

```bash
npm run dev:lan   # vite --host 0.0.0.0，监听局域网所有网卡
```

终端会打印形如 `http://192.168.x.x:5173/` 的 Network 地址，用手机（同一 Wi-Fi）打开即可。如果电脑和手机都装了 Tailscale，也可以直接用电脑的 Tailscale IP 访问（例如 `http://100.x.x.x:5173/`），手机在任何网络下都可达（需在手机端打开 Tailscale）。为了在手机上能通过 HTTP 登录成功，当请求源是 `localhost` / `127.0.0.1` 或私有网段（`10.x`、`172.16–31.x`、`192.168.x`、`169.254.x`、`*.local`，以及 Tailscale 使用的 `100.64.0.0/10`）的纯 HTTP 地址时，会话 Cookie 会自动省略 `Secure` 属性；生产自定义域名始终是 HTTPS，Cookie 仍带 `Secure`。若手机浏览器打不开，请确认 macOS 防火墙已允许 Node 入站连接，或先关闭代理/VPN。

本地模拟 R2 的持久化目录为 `.wrangler/state/v3`，与 `vite dev` 的本地 Worker 共用。样例库覆盖：两级嵌套目录、Frontmatter、行内/块级公式、Mermaid、`./` 与 `../` 图片、原始 HTML `<img>`、中文含空格与 `%` 文件名、`.md` 互链与锚点、纯文本/代码/JSON、PDF 占位卡以及应被隐藏的 `.DS_Store`。

## 测试与验证

```bash
npm test            # 单元 + Worker 接口测试（Vitest）
npm run typecheck   # tsc --noEmit
npm run verify      # typecheck + test + build
npm run verify:local # 真实本地 Workers + 模拟 R2 端到端流程（需先 seed:local）
```

## 部署到 Cloudflare

前置：已安装并登录 `wrangler`（`npx wrangler login`），账号已开通 R2（需绑定支持外币扣款的卡片；不超额不扣费），并准备一个自定义域名（R2 需绑卡激活，国内访问建议绑定自定义域名而非 `*.workers.dev`）。

```bash
# 1. 创建私有 R2 桶、D1 数据库与后台队列（只需一次）
npx wrangler r2 bucket create any-reader-files
npx wrangler d1 create any-reader-db   # 把输出的 database_id 填入 wrangler.jsonc 的 d1_databases
npx wrangler queues create any-reader-clips
npx wrangler queues create any-reader-translations
npx wrangler d1 migrations apply any-reader-db --remote   # 或 npm run db:migrate:remote

# 2. 写入运行时 Secret（不要写进仓库）
npx wrangler secret put AUTH_USERNAME
npx wrangler secret put AUTH_PASSWORD
# 可选：独立的会话签名密钥；不设置时由 AUTH_USERNAME + AUTH_PASSWORD 派生
npx wrangler secret put SESSION_SECRET
# 可选：启用 AI 伴读问答与 Markdown 中英对照翻译（配合 wrangler.jsonc 中的 AI_BASE_URL / AI_MODEL）
npx wrangler secret put AI_API_KEY

# 3. 构建并部署（构建产物在工作区根目录 dist/，由 @cloudflare/vite-plugin 生成）
npm run deploy
```

`wrangler.jsonc` 已配置：Worker 入口 `src/worker/index.ts`、静态资源 + SPA 回退（`not_found_handling: single-page-application`）、`/api/*` 优先走 Worker、R2 绑定 `BUCKET` → `any-reader-files`、D1 绑定 `DB` → `any-reader-db`（`database_id: 710df33c-a2f4-42ff-a6ac-3873473a11fe`，迁移目录 `migrations/`）、可观测性与 source map 上传。`npm run build` 的 `prebuild` 会把 pdf.js 资源复制到 `public/pdf/`（已 gitignore，随部署上传 264 个静态资源），`postbuild` 生成 `dist/client/sw.js`。

> 说明：`@cloudflare/vite-plugin` 固定为 `^1.72.2`（1.x 稳定线），因为它与 `wrangler.jsonc` / `wrangler deploy` / `wrangler secret` 工作流一致；2.x 已切换到新的 `cloudflare.config.ts` 配置格式，升级时只需迁移配置文件。

### 登录接口防爆破（Cloudflare 免费 WAF 限速）

登录页与密码换发接口暴露在公网，建议在 Cloudflare 控制台为 `POST /api/auth/login` 与 `POST /api/auth/token` 加一条免费的 Rate limiting 规则（例如单 IP 每分钟 10 次，超限 Block 或 Managed Challenge）。这与代码中的常量时间校验互补，无需额外 Worker 绑定。

### 上传本地目录到 R2（内置脚本）

没有 rclone、或只需要一次性把某个目录的 `.md` 与配图传上云时，用仓库自带的上传脚本（底层调用 `wrangler r2 object put`，零额外依赖，已登录 `wrangler` 即可）：

```bash
# 把整个目录原样上传到桶根
npm run upload:r2 -- ~/notes

# 只传根目录的 .md 与 images/ 下的配图，放到桶内前缀「课程笔记/」下
npm run upload:r2 -- ~/notes/课程笔记 \
  --prefix '课程笔记' --include '*.md' --include 'images/**'

# 先看会上传哪些对象，不实际写入
npm run upload:r2 -- ~/notes --prefix notes --dry-run

# 上传后逐个回读校验 sha256（较慢）；--local 则写入本地模拟 R2
npm run upload:r2 -- ~/notes --prefix notes --verify
```

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `--prefix <路径>` | 空（桶根） | 桶内前缀目录，拒绝 `..` / 反斜杠 / 控制字符 |
| `--bucket <名称>` | `$R2_BUCKET` 或 `any-reader-files` | 目标桶 |
| `--local` | 关 | 写入本地模拟 R2（默认上传远程 R2） |
| `--include <glob>` | `**`（全部） | 只上传匹配的相对路径；可重复；`*` 限单段、`**` 跨段、`?` 单字符，其余字符按字面量（`[ ] ( ) +` 不作通配） |
| `--exclude <glob>` | 无 | 排除匹配的相对路径；可重复 |
| `--hidden` | 关 | 包含点开头的隐藏文件/目录（默认跳过，如 `.DS_Store`） |
| `--concurrency <n>` | `6` | 并发上传数（1–64） |
| `--retries <n>` | `1` | 单文件失败重试次数（0–10） |
| `--dry-run` / `--verify` | 关 | 只列清单 / 上传后逐个回读校验 sha256 |

- 相对路径原样成为 R2 Key，桶内层级即阅读器目录树；`.md` 里的 `images/...` 相对路径随目录结构保持一致即可正常显示。
- 同名对象会被覆盖（`--force`）；脚本不做删除，清理旧文件请用 rclone 或控制台。
- `--local` 时对象写入 `.wrangler/state/v3/r2/<bucket>/`，与 `vite dev` 使用的本地模拟 R2 一致。

### 同步本地大目录到 R2（rclone，增量同步推荐）

R2 兼容 S3 协议，在个人电脑上用 rclone 做增量同步最稳。`~/.config/rclone/rclone.conf`：

```ini
[any-reader]
type = s3
provider = Cloudflare
access_key_id = <R2 API Token Access Key ID>
secret_access_key = <R2 API Token Secret Access Key>
endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com
acl = private
```

同步命令（把 `~/notes` 换成你的 MD 目录）：

```bash
rclone sync ~/notes r2:any-reader-files --fast-list --transfers 8 --checkers 16
```

文件路径就是 R2 Key，目录层级会直接映射成阅读器里的目录树；图片与 `.md` 相对路径在同步后保持可用。

上传样例库到线上桶（可选）：`node scripts/seed-local-r2.mjs --remote`（先确保桶已创建）。

## 安全说明

- 关闭 R2 公开访问——所有文件必须经鉴权后由 Worker 代理输出；任何凭证都不进入 URL、`<img src>` 或 `localStorage`。
- 会话 Cookie：`any_reader_session`，`HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`，生产 HTTPS 带 `Secure`；仅 `http://localhost` / `127.0.0.1` 及私有局域网 HTTP 省略 `Secure`。
- Bearer Token（PAT `ar_pat_...` & 设备令牌 `ar_dev_...`）：256-bit CSPRNG 生成，D1 `api_tokens` 表仅存 SHA-256 哈希与前 15 字符脱敏前缀；仅接受 `Authorization: Bearer` 请求头（拒绝 Query 传参），无效 Bearer 严格 Fail-Closed 绝不回退 Cookie；支持 `clip` / `read` / `full` 三级最小权限，且令牌管理接口（`/api/auth/tokens*`）仅允许浏览器 Cookie 会话调用。
- 登录校验对用户名与密码分别计算 SHA-256 后常量时间比对，统一返回 `401 用户名或密码错误`。
- `src/shared/path.ts` 统一拒绝空字节、反斜杠、控制字符、`.` / `..` 空段与前导斜杠；目录分享前缀校验强制以 `/` 结尾（Phase 3 复用）。
- Markdown 渲染后经 DOMPurify 清洗（保留 KaTeX/MathML 与 `data-*` 内部标记）；Mermaid 强制 `securityLevel: 'strict'`；SVG 代理响应附 `Content-Security-Policy: sandbox`。
- `public/robots.txt` 全站 `Disallow: /`，`index.html` 带 `noindex, nofollow`。
- 切换主题/字号只把非敏感偏好写入 `localStorage`。

## 项目结构

```
any-reader/
├── wrangler.jsonc              # Workers + Static Assets + R2 绑定配置
├── .dev.vars.example           # 本地环境变量模板（AUTH_USERNAME / AUTH_PASSWORD）
├── vite.config.ts              # Vite + React + Tailwind v4 + Cloudflare 插件
├── vitest.config.ts            # 测试配置
├── index.html                  # noindex meta 与主题/字号防闪烁初始化
├── public/robots.txt
├── docs/phase1-design.md       # 已批准的 Phase 1 设计文档
├── seed/                       # 本地联调样例笔记库
├── scripts/
│   ├── seed-local-r2.mjs       # 一键写入样例到本地模拟 R2（--remote 可传线上）
│   ├── upload-to-r2.mjs        # 通用目录上传：前缀 / include / exclude / 并发 / 校验（npm run upload:r2）
│   └── verify-local.mjs        # 本地端到端流程验证
├── src/
│   ├── shared/                 # 前后端共享：路径校验/自然排序/相对路径/MIME/类型
│   ├── types/                  # 第三方插件类型声明
│   ├── worker/                 # Hono 边缘 API：auth / tree / file
│   └── client/
│       ├── App.tsx             # 鉴权态、URL 同步、布局、主题与字号
│       ├── api.ts  url.ts  format.ts
│       ├── components/         # LoginView / SidebarTree / TopBar / TocPanel
│       └── viewers/            # registry / MdViewer / PlainTextViewer /
│                               # UnsupportedViewer / md-renderer / mermaid
└── test/                       # Vitest 单测与 Worker 接口集成测试
```

## API 摘要

| 路由 | 方法 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `/api/auth/me` | GET | 公开 | 始终 `200`：`{ authenticated, username?, role? }` |
| `/api/auth/login` | POST | 公开 | `{ username, password }` → `200 { ok, username }` + `Set-Cookie`；失败统一 `401`，未配置账号 `500` |
| `/api/auth/logout` | POST | 公开 | `200 { ok: true }` + 清除 Cookie |
| `/api/auth/token` | POST | 公开（校验密码） | `{ username, password, name, scope?, expiresInDays? }` → `201 { token, tokenInfo }`（签发 `ar_dev_...` 设备令牌，明文仅返回一次） |
| `/api/auth/token/revoke` | POST | Bearer | 吊销当前请求携带的 Bearer 令牌自身 → `200 { ok, id, revokedAt }` |
| `/api/auth/tokens` | GET/POST | Cookie 专属 | 查询活跃令牌列表（`?includeRevoked=1` 含已吊销）/ 签发 PAT（`ar_pat_...`，`POST` 严校验同源 `Origin`，禁止 Bearer 调用） |
| `/api/auth/tokens/:id` | DELETE | Cookie 专属 | 软吊销指定 ID 的 PAT 或设备令牌（严校验同源 `Origin`，幂等） |
| `/api/tree` | GET | Owner | `?prefix=<dir/>` → `{ prefix, folders, files, truncated }`；非法前缀 `400` |
| `/api/file` | GET | Owner | `?path=<key>`；支持 `Range`（`206`/`416`），扩展名兜底 `Content-Type`，SVG 加沙箱头 |
| `/api/file` | HEAD | Owner | 同 GET 校验与响应头，无正文（供 pdf.js Range 探测） |
| `/api/progress` | GET | Owner | 带 `path` → `{ progress: null \| { path, kind, anchor, index, fraction, total, updatedAt, device } }`；不带 `path` → `{ entries }` 按 `updated_at DESC`（默认 2000 条） |
| `/api/progress` | PUT | Owner | `{ path, kind, anchor, index, fraction, total, device? }` → `{ ok, updatedAt }`；`updated_at` 由服务端写入，同路径覆盖（LWW）；非法 `400` |
| `/api/progress` | DELETE | Owner | `?path=<key>` 删除进度（书架「回到顶部」清零） |
| `/api/upload` | PUT | Owner | `?path=<key>`，请求体直接流式写入 R2（按扩展名设置 `Content-Type`），超 95MB 返回 `413`，同名覆盖 |
| `/api/annotations` | GET/POST | Owner | 按文档或关键词查询 / 新建文字、图片、Mermaid 与 PDF 摘录 |
| `/api/annotations/:id` | PATCH/DELETE | Owner | 更新笔记/问答或删除摘录 |
| `/api/qa` | GET/POST/DELETE | Owner | 读取、保存与删除文档 AI 问答历史 |
| `/api/ai/ask` | POST | Owner | 流式 SSE 代理 OpenAI 兼容推理接口（支持文字/图片/Mermaid/PDF 页图/全文/自由提问） |
| `/api/translations` | GET/DELETE | Owner | 读取或清空单篇 Markdown 在 D1 中的英译中缓存（`DELETE` 严校验同源 `Origin` 并原子清理该篇后台任务） |
| `/api/translations/batch` | POST | Owner | 严校验同源 `Origin`；按批（≤10 段）查缓存并调 AI 翻译，校验占位符后写入 D1；同文档有活跃后台任务且含未缓存段时返回 `409` |
| `/api/translations/job` | GET | Owner | 查询当前文档的活跃后台全篇翻译任务（或 24 小时内最近一条终态摘要） |
| `/api/translations/jobs` | POST | Owner | 严校验同源 `Origin`；提交最多 300 个未译段落清单（≤512 KB），去重剔除缓存后落 D1 并投递 `any-reader-translations` 队列 |
| `/api/translations/jobs/:id` | DELETE | Owner | 严校验同源 `Origin`；显式取消进行中的后台全篇翻译任务并保留已译段落 |
| `/api/clips` | GET/POST | Owner | 查询稍后阅读列表 / 保存新链接到 D1 并投递队列（`POST` 严校验同源 `Origin`） |
| `/api/clips/:id/retry` | POST | Owner | 严校验同源 `Origin`；重新抓取失败链接或补齐未转存配图 |
| `/api/clips/:id/archive-images` | POST | Owner | 严校验同源 `Origin`；按需将该篇外链配图分批转存到 R2 并同步迁移图片摘录 `asset_key` |
| `/api/clips/:id/content` | PUT | Owner | 严校验同源 `Origin`；手动补录 Markdown/纯文本正文 |
| `/api/clips/:id/archive` | PATCH | Owner | 严校验同源 `Origin`；归档或恢复稍后阅读记录 |

## 已知边界与后续阶段

- 尚未开始的主线阶段：Phase 3（单目录加密分享 `/s/:token`、提取码、有效期与只读隔离）。
- 暂未覆盖的延展项：在线编辑、多用户注册/权限、EPUB/DOCX 渲染、全局文件名/正文搜索、R2 服务端删除/重命名、离线文档缓存（PWA 目前仅缓存应用壳）、PDF 划词翻译与 OCR、中→英双向翻译、桌面端左右双栏对照、Chrome 扩展采集器与 AI 用量限流 UI。
- 剪藏外链图片默认直连加载并附带 `referrerpolicy="no-referrer"`，如遇极少数严防盗链站点可点击卡片上的「转存配图到 R2」按需归档；需登录/付费墙/强验证码页面需手动补录正文。
- `CLIP_ALLOWED_HOSTS` 支持三态：`*` 开启公网 HTTPS + DoH 双栈私网拦截，空值全部拒绝（紧急总开关），逗号分隔域名走精确白名单。
- 登录与 API 在 Workers 免费版额度内运行；R2 免费额度为 10GB 存储、零下行流量费（需绑卡激活）。
