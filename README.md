# Any Reader — Phase 1

跨端私有文档阅读器：把一整套 Markdown 目录、图片与附带文件放进私有 Cloudflare R2，通过 Cloudflare Workers + 内置单账号登录页，在公司电脑、个人电脑与手机上安全地阅读。

设计依据：`docs/phase1-design.md`（已确认的 Phase 1 设计文档）。

## 功能范围（Phase 1）

- **内置单账号登录页**：用户名 / 密码由环境变量或 Secret 提供，登录成功后签发 `HttpOnly; SameSite=Strict; Secure`（本地 HTTP 除外）的 HMAC-SHA256 签名 Cookie，7 天有效；退出即刻清除。
- **私有 R2 目录树懒加载**：按层读取，自然排序（`ch2.md` 在 `ch10.md` 前），自动隐藏 `.DS_Store` 与 `.` 开头的隐藏项。
- **私有 R2 文件代理**：严格路径校验，完整 `HTTP 206 Range` 支持（为 Phase 2 大 PDF 按需加载打底），`ETag` 透传、扩展名兜底 `Content-Type`、`.svg` 附加 `Content-Security-Policy: sandbox`。
- **高保真 Markdown 阅读**：标准 GFM 相对路径（`./`、`../`，兼容空白/中文/百分号文件名）、YAML Frontmatter、KaTeX 公式、按需加载的 Mermaid 流程图（失败降级显示源码）、highlight.js 代码高亮、代码复制、相对图片与原始 HTML `<img>` 重写、相对 `.md` 互链 SPA 跳转与外链加固、DOMPurify 清洗、TOC 大纲与滚动跟随。
- **书架首页**：登录后默认进入书架，顶层文件夹与根目录 `.md` 各算一本书（文件夹书卡显示直接文档数，单篇书卡显示文件大小）；点书卡直接进入阅读（文件夹默认打开自然排序第一篇，单篇直接打开该文件），面包屑可回到书架；空桶时给出上传引导。
- **安静克制的双端阅读体验**：暖纸 / 墨夜双主题、三档字号、桌面三栏（目录 + 正文 + 大纲）与移动端目录/大纲抽屉（仅阅读页出现）、`?file=` URL 同步与浏览器前进/后退。
- **全局设置**：书架与阅读页顶栏同一个设置齿轮入口（桌面右上角弹层 / 手机底部弹层），管理外观（暖纸 / 墨夜）、正文字号、当前账号与退出登录。
- **格式兜底**：`.txt` / `.json` / `.yaml` / 代码等只读查看；`.pdf` 等暂不支持的格式展示下载卡片。

Phase 2（D1 跨端块级进度、pdf.js、网页上传、PWA）、Phase 3（单目录加密分享）、Phase 4（网页/X 剪藏）不在本期范围，但模块边界已预留。

## 技术栈

- Cloudflare Workers + Static Assets + `@cloudflare/vite-plugin`（固定 1.x 稳定线以配合 `wrangler.jsonc`）+ Hono
- React 19 + TypeScript + Vite 7 + Tailwind CSS v4
- markdown-it + markdown-it-anchor + markdown-it-task-lists + highlight.js（常用语言子集）+ KaTeX + Mermaid（动态 `import()` 拆分 chunk）+ DOMPurify
- Vitest + jsdom

## 快速开始（本地）

要求 Node.js ≥ 22.12、npm。

```bash
npm install

cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，设置 AUTH_USERNAME / AUTH_PASSWORD（可选 SESSION_SECRET）

npm run seed:local   # 把 seed/ 下的 17 个样例对象写入本地模拟 R2
npm run dev          # 启动 Vite + Workers 本地运行时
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
# 1. 创建私有 R2 桶（只需一次）
npx wrangler r2 bucket create any-reader-files

# 2. 写入运行时 Secret（不要写进仓库）
npx wrangler secret put AUTH_USERNAME
npx wrangler secret put AUTH_PASSWORD
# 可选：独立的会话签名密钥；不设置时由 AUTH_USERNAME + AUTH_PASSWORD 派生
npx wrangler secret put SESSION_SECRET

# 3. 构建并部署（构建产物在工作区根目录 dist/，由 @cloudflare/vite-plugin 生成）
npm run deploy
```

`wrangler.jsonc` 已配置：Worker 入口 `src/worker/index.ts`、静态资源 + SPA 回退（`not_found_handling: single-page-application`）、`/api/*` 优先走 Worker、R2 绑定 `BUCKET` → `any-reader-files`、可观测性与 source map 上传。

> 说明：`@cloudflare/vite-plugin` 固定为 `^1.72.2`（1.x 稳定线），因为它与 `wrangler.jsonc` / `wrangler deploy` / `wrangler secret` 工作流一致；2.x 已切换到新的 `cloudflare.config.ts` 配置格式，升级时只需迁移配置文件。

### 登录接口防爆破（Cloudflare 免费 WAF 限速）

登录页暴露在公网，建议在 Cloudflare 控制台为 `POST /api/auth/login` 加一条免费的 Rate limiting 规则（例如单 IP 每分钟 10 次，超限 Block 或 Managed Challenge）。这与代码中的常量时间校验互补，无需额外 Worker 绑定。

### 上传本地目录到 R2（内置脚本）

没有 rclone、或只需要一次性把某个目录的 `.md` 与配图传上云时，用仓库自带的上传脚本（底层调用 `wrangler r2 object put`，零额外依赖，已登录 `wrangler` 即可）：

```bash
# 把整个目录原样上传到桶根
npm run upload:r2 -- ~/notes

# 只传根目录的 .md 与 images/ 下的配图，放到桶内前缀「Agent设计模式之美/」下
npm run upload:r2 -- '/Users/xppcnn/Desktop/课件/JK_101162601-Agent设计模式之美【已完结】' \
  --prefix 'Agent设计模式之美' --include '*.md' --include 'images/**'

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
- 会话 Cookie：`any_reader_session`，`HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`，生产 HTTPS 带 `Secure`；仅 `http://localhost` / `127.0.0.1` 省略 `Secure`。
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
| `/api/tree` | GET | Owner | `?prefix=<dir/>` → `{ prefix, folders, files, truncated }`；非法前缀 `400` |
| `/api/file` | GET | Owner | `?path=<key>`；支持 `Range`（`206`/`416`），扩展名兜底 `Content-Type`，SVG 加沙箱头 |

## 验收对照

1. 自动化测试：`npm test` 覆盖登录/错误拒绝/登出清 Cookie、HMAC 验签与过期/篡改/异密钥拒绝、路径穿越与兄弟目录守卫、自然排序、Range 解析、Frontmatter、KaTeX、Mermaid 占位、相对图片/HTML 图片/`.md` 互链重写与 XSS 清洗、书架书卡映射/首篇解析/面包屑（`test/bookshelf.test.ts`）。
2. 类型检查与构建：`npm run verify`（`tsc --noEmit` + Vitest + `vite build`），构建产物中 Mermaid 为独立异步 chunk。
3. 本地端到端：`npm run seed:local && npm run verify:local`，真实 Workers 运行时 + 模拟 R2 验证登录、目录树、文件读取、206 Range、SVG CSP 与登出后 `401`。
4. 部署与同步手册：见上方「部署到 Cloudflare」、「上传本地目录到 R2（内置脚本）」与「同步本地大目录到 R2（rclone）」。
5. 上传脚本：`npm test` 中 `test/upload-r2.test.ts` 覆盖 glob、前缀规范化、参数解析、文件筛选与 Key 映射；已用 `--local --verify` 实测上传回读与 sha256 校验。

## 已知边界与后续阶段

- Phase 1 不提供在线编辑、多用户注册/权限、EPUB/DOCX 渲染与全局文件名搜索。
- 渲染后的图片来自同源 `/api/file`，自动携带 `HttpOnly` Cookie；外部图片直接加载，可能受目标站点防盗链影响。
- 登录与 API 在 Workers 免费版额度内运行；R2 免费额度为 10GB 存储、零下行流量费（需绑卡激活）。
