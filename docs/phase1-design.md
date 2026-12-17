# Any Reader — Phase 1 设计文档（核心阅读器骨架与安全基线） {#f-AdnP-V}

本文档定义跨端私有文档阅读器 **Any Reader** 的 Phase 1 完整设计。Phase 1 的目标是交付一套**架构安全、零返工缝隙、可立即部署并日常使用**的 Markdown 文件夹阅读器，同时为 Phase 2（PDF + D1 跨端进度同步 + 网页上传）、Phase 3（单目录加密分享）与 Phase 4（网页/X 剪藏）预留清晰的模块边界。

> [!NOTE]
> **变更与确认摘要：**已按你的确认更新为**内置单账号登录页**（账号密码存于环境变量/Secret，不再使用 URL 传参），Markdown 聚焦**标准 GFM 相对路径**，并在 Phase 1 一并内置 **YAML Frontmatter**、**KaTeX 数学公式**与**按需加载的 Mermaid 流程图**。文中未显式指定的技术细节均已标明**【默认选型】**。

## 1. 背景与目标 {#tFR9bYZc}

核心使用场景横跨三端：**公司电脑**（浏览器免安装、不落本地文件、离开一键退出清痕迹）、**个人主力电脑**（本地维护大型 MD 文件夹，支持增量同步）和**手机端**（响应式沉浸阅读）。现有阅读器大多按“单文件”设计，上传整套 MD 目录会导致相对路径图片与文档互链断裂。

### 1.1 Phase 1 目标（Goals） {#yp_6dMHD}

- **单仓全栈工程：**前端与边缘 API 共处同一仓库，本地零云依赖即可模拟 R2 联调，并可一键部署至 Cloudflare。
- **内置单账号登录页与安全会话：**提供简洁的用户名 + 密码登录页面，凭环境变量/Secret 校验后签发 `HttpOnly` 同源签名 Cookie；支持公司电脑一键退出清 Cookie。
- **私有 R2 目录树懒加载：**按层读取目录，支持自然排序（`ch2.md` 排在 `ch10.md` 前）与系统隐藏文件过滤。
- **私有 R2 流式文件代理：**严格路径穿越防护、正确 `Content-Type` 与 `ETag` 透传，并提前内置完整的 **HTTP 206 Range** 支持（为 Phase 2 大 PDF 按需加载零返工打底）。
- **高保真标准 Markdown 文件夹阅读器：**支持标准 GFM 相对路径（`./` 与 `../`），正确重写 Markdown 图片、**原始 HTML **`<img>` 与**相对 **`.md`** 文档互链**，兼容中文/空格/`%` 文件名，内置 **YAML Frontmatter 头部解析**、**KaTeX 数学公式**、**Mermaid 流程图（懒加载）**、代码高亮、TOC 大纲与 XSS 清洗。
- **安静克制的双端阅读体验：**桌面端可折叠目录树 + 最佳行宽阅读区 + 大纲；手机端侧滑抽屉 + 浅色暖纸/深色墨夜双主题。

### 1.2 非目标（Non-Goals，留待后续阶段） {#Muq3wtjW}

- **Obsidian 专有语法：**不支持 `[[wikilinks]]`、`![[attachment.png]]` 全局最短路径查找（已确认为标准 GFM 相对路径）。
- **多用户注册/权限体系：**仅内置单一 Owner 账号，不做注册、找回密码或用户表。
- **Phase 2：**D1 数据库、跨端块级阅读进度同步、`pdf.js` 虚拟化 PDF 阅读器、网页端上传与 PWA 离线清单。
- **Phase 3：**单目录加密分享（`/s/:token`、提取码、有效期与只读隔离）。
- **Phase 4：**网页与 X（Twitter）文章剪藏、浏览器扩展、分批图片本地化。
- **远期可选：**在线编辑文档、EPUB/DOCX 渲染器、D1 全局文件名索引搜索。

### 1.3 禁止项（Anti-Goals） {#ZE8fUQmm}

- 严禁开启 R2 存储桶公开访问（Public Access），所有文件必须经鉴权后由后端代理输出。
- 严禁将账号密码硬编码进 Git 仓库源码，严禁将任何凭证写入 URL Query、`<img src>` 或 `localStorage`。
- 严禁未经 `DOMPurify` 清洗直接注入渲染后的 Markdown HTML，严禁开启 Mermaid 非严格安全模式。
- 严禁在后端接口中递归全量扫描整个 R2 存储桶。

## 2. 技术架构与默认选型 {#xa_WGpdi}

```mermaid
flowchart LR
  C["公司PC / 个人PC / 手机浏览器"] -->|"登录页 HTTPS Body -> HttpOnly Cookie"| W["Cloudflare Workers + Static Assets"]
  W -->|"鉴权 + 路径校验 + 206 Range 代理"| R2["Cloudflare R2 私有桶"]
  W -.->|"Phase 2-4 预留绑定"| D1["Cloudflare D1 (暂不启用)"]
  PC["个人电脑本地大目录"] -->|"rclone S3 增量同步"| R2
```

| 层级 | 选型 | 属性 | 理由 |
| --- | --- | --- | --- |
| 边缘运行时 | Cloudflare Workers + Static Assets + `@cloudflare/vite-plugin` + Hono | 【默认选型】 | Cloudflare 官方现主推方案，Vite 开发服务器与 Workers 本地模拟合一，免费额度与 Pages 一致。 |
| 前端框架 | React 19 + TypeScript + Vite + Tailwind CSS v4 | 【默认选型】 | 组件生态成熟，便于后续扩展 PDF/EPUB 渲染器，类型安全覆盖前后端共享契约。 |
| Markdown 核心 | `markdown-it` + `markdown-it-anchor` + `markdown-it-task-lists` + `highlight.js` + `dompurify` | 【默认选型】 | 插件高度可控，便于精准处理图片与互链；`highlight.js` 注册常用语言子集控体积。 |
| MD 扩展能力 | Frontmatter 轻量解析器 + `katex`（公式）+ `mermaid`（动态按需加载） | 已确认 | KaTeX 渲染快、纯静态 HTML/MathML 输出；Mermaid 仅在文档包含 `mermaid` 代码块时动态 `import()`，不拖慢普通文章首屏。 |
| 对象存储 | Cloudflare R2（私有桶，默认桶名 `any-reader-files`） | 已确认 | 10GB 免费、零下行流量费、兼容 S3 协议可直接用 `rclone` 同步大目录。 |
| 自动化测试 | Vitest（单测 + Workers 接口集成测试） | 【默认选型】 | 覆盖登录鉴权、路径安全、Range 响应、自然排序、MD 路径重写、Frontmatter/KaTeX/Mermaid 管线与 XSS 清洗。 |

## 3. 鉴权与路径安全设计 {#_us8-zFR}

### 3.1 内置单账号登录与 HttpOnly Cookie 会话 {#rUMwZO3D}

面向“无注册单人使用 + 公司电脑安全登出 + 图片/PDF 同源自动鉴权”场景，采用内置单账号登录页配合 Web Crypto API（`HMAC-SHA256`）无状态签名 Cookie：

- **账号配置方式（不入库、不进 Git）：**通过 Workers 环境变量/Secret 配置 `AUTH_USERNAME` 与 `AUTH_PASSWORD`（另支持可选 `SESSION_SECRET`，未单独配置时自动由账号密码通过 HMAC 派生签名密钥）。本地开发写入被 `.gitignore` 忽略的 `.dev.vars`（提供 `.dev.vars.example` 模板），线上通过 `wrangler secret put` 注入。
- **常量时间双项校验：**`POST /api/auth/login` 始终同时对提交的用户名、密码与服务端配置分别计算 `SHA-256` 摘要后逐字节异或比对，避免通过响应时间或错误信息区分“用户名不存在”与“密码错误”（统一返回 `401 用户名或密码错误`）。
- **防暴力破解（【默认选型】）：**由于登录页对外网开放且人类可记忆密码熵值低于随机密钥，部署指南附带一条 Cloudflare 免费版 WAF Rate Limiting 规则（对 `POST /api/auth/login` 限制单 IP 请求频率，如 10 次/分钟），零额外 Worker 绑定即可防线上爆破。
- **Cookie 规范与安全属性：**名称 `any_reader_session`，值 `v1.<expUnixSec>.<base64urlSig>`；生产环境强制 `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`（7 天有效）；仅本地 HTTP（`localhost` / `127.0.0.1`）自动省略 `Secure`。
- **公司电脑无痕退出：**顶部工具栏常驻“退出登录”按钮，点击调用 `POST /api/auth/logout` 立即下发 `Max-Age=0` 清除会话 Cookie，同时清空内存中的目录树与文档状态并回到登录页。
- **防搜索引擎收录：**内置 `public/robots.txt`（全站 `Disallow: /`）且 `index.html` 含 `<meta name="robots" content="noindex, nofollow">`。

### 3.2 统一路径规范化与前缀守卫（为 Phase 3 提前固化） {#tgTo_Gng}

所有触达 R2 的路径均经过共享模块 `src/shared/path.ts` 严格校验：

1. 拒绝空字节（`\0`）、反斜杠（`\`）、控制字符（ASCII < 0x20）与前导斜杠（`/`）。
2. 按 `/` 拆分路径段，拒绝任何 `.`、`..` 或空段（允许目录前缀末尾单个 `/`），绝不信任客户端未规范化路径。
3. 预留 `isPathAllowed(path, scope)`：Owner 放行全部合法路径；后续 Phase 3 Share 模式严格要求单文件 `path === targetPrefix` 或目录 `targetPrefix.endsWith("/") && path.startsWith(targetPrefix)`，彻底杜绝兄弟目录越权。

## 4. 后端 API 契约（`src/worker/`） {#mMQOArV-}

| 路由 | 方法 | 鉴权 | 请求与响应规范 |
| --- | --- | --- | --- |
| `/api/auth/me` | GET | 公开 | 始终返回 `200`：`{ authenticated: boolean, username?: string, role?: "owner" }`，避免未登录时浏览器控制台出现无意义 401 红字。 |
| `/api/auth/login` | POST | 公开 | Body: `{ username: string, password: string }`。常量时间校验通过则下发 `HttpOnly` Cookie 并返回 `200 { ok: true, username }`；失败统一返回 `401 { error: "用户名或密码错误" }`；服务端未配置账号环境变量返回 `500`。 |
| `/api/auth/logout` | POST | 公开 | 下发 `Max-Age=0` 清除会话 Cookie，返回 `200 { ok: true }`。 |
| `/api/tree` | GET | Owner | Query: `prefix`（可选，空串代表根目录）。循环调用 `BUCKET.list({ prefix, delimiter: "/", cursor })`（最多 5 页 / 5000 项防超时），过滤 `.DS_Store` 与以 `.` 开头的隐藏项，按自然排序返回 `{ prefix, folders, files, truncated }`。 |
| `/api/file` | GET | Owner | Query: `path`（必填，合法 R2 Key）。完整支持 `Range: bytes=start-end`（返回 `206` + `Content-Range`，非法返回 `416`）；正常返回 `200` + `Accept-Ranges: bytes` + `ETag` + 扩展名兜底 `Content-Type` + `Cache-Control: private, max-age=60`。若为 `.svg` 额外附加 `Content-Security-Policy: sandbox` 防同源脚本执行。 |

[](ryugi:)实现差异：`/api/file` 的 `Content-Security-Policy: sandbox` 除 `.svg` 外也覆盖 `.html/.htm/.xml/.xhtml`，防止同源加载的文件执行脚本读取会话。

## 5. 前端渲染与核心模块设计 {#1k_NyrNN}

### 5.1 渲染器注册表（为多格式扩展预留缝隙） {#-8IxjRho}

前端通过 `src/client/viewers/registry.ts` 按文件扩展名分发阅读器组件，Phase 1 注册两类：

- **MarkdownViewer**（`.md`, `.markdown`, `.mdx`）：完整排版、YAML Frontmatter、KaTeX 公式、Mermaid 流程图、相对图片代理、`.md` 互链跳转、代码高亮与 TOC 大纲。
- **PlainTextViewer（【默认选型】轻量兜底）**（`.txt`, `.json`, `.yaml`, `.yml`, `.toml`, `.xml`, `.csv`, `.ts`, `.js`, `.py`, `.sh` 等文本与代码文件）：纯文本或语法高亮只读浏览，不浪费文件夹中附带的脚本与配置文档。
- **未支持格式（如 Phase 1 阶段点击 **`.pdf`**）**：展示友好卡片（文件名、大小、下载按钮，并提示 PDF 在线阅读将在 Phase 2 接入）。

### 5.2 标准 Markdown 渲染、扩展与路径重写管线 {#kooFoDKE}

面向标准 CommonMark/GFM（VS Code、Typora、GitHub 等常见写法），明确完整处理管线如下：

1. **YAML Frontmatter 剥离与元信息展示**
   解析前提取文档开头由 `---` 包裹的 YAML Frontmatter 块（仅匹配文档起始位置，避免误伤水平分割线），解析常见字段（`title`、`date`、`tags`、`description`）渲染为文章顶部极简元信息区；正文移交后续渲染管线。
2. **LaTeX 数学公式（KaTeX）与 Mermaid 代码块识别**
   在 `markdown-it` 中挂载数学公式规则：支持行内 `$...$`（避免误匹配货币符号如 `$10`）与块级 `$$...$$`，通过 `katex.renderToString(..., { throwOnError: false, strict: "warn" })` 生成 HTML；对于 ````mermaid` 代码块，不走代码高亮，而是输出带 `data-mermaid-source` 占位容器（源码转义存放），交由阅读视图在挂载后按需动态 `import("mermaid")` 渲染。
3. **相对路径归一化（resolveRelativeKey）**
   兼容编辑器产生的百分号编码路径（如 `%20`）以及 Typora/HTML 中的裸空格路径（如 `<img src="../img/图 1 (100%).png">` 或 `<../img/图 1.png>`）：

   - 先对路径安全执行单次解码（遇到字面量 `%` 如 `100%` 时捕获解码异常并保留原样，彻底避免双重编码）。
   - 对 `.md` 链接分离合法页内锚点 `#hash`（图片路径不按 `#` 截断）；将当前文档路径与相对路径逐段 `encodeURIComponent` 后交由 `new URL(encodedRel, "https://any-reader.invalid/" + encodedBase)` 归一化，再逐段解码并校验不得越出根目录。
4. **DOMPurify 安全清洗（兼容 KaTeX）**
   渲染结果经 `DOMPurify` 严格清洗，移除 `<script>`、事件处理器与 `javascript:` 链接；为 KaTeX 输出配置最小必要白名单（`USE_PROFILES: { html: true, mathMl: true }` 与 KaTeX 样式属性 `style` 仅限安全范围或保留 KaTeX 类名），确保数学公式完整呈现且无 XSS 隐患。
5. **统一 DOM 后处理重写与 Mermaid 按需渲染**
   - **所有 **`<img src>`**（含 MD 图片与手写 HTML 图片）：**非 `http(s):` / `data:` 路径一律经 `resolveRelativeKey` 重写为 `/api/file?path=<encodedKey>`，并设置 `loading="lazy"`；因同源自动携带 `HttpOnly` Cookie，无需 URL 鉴权参数。
   - **所有 **`<a href>`**：**外链自动补 `target="_blank" rel="noopener noreferrer"`；页内锚点平滑滚动；相对 `.md` 链接标为 `data-internal-md`（及可选 `data-internal-hash`），由 React 容器拦截点击并在 SPA 内无缝切文跳转。
   - **Mermaid 懒加载与主题联动：**仅当页面存在 Mermaid 占位块时才动态加载 `mermaid`，强制 `securityLevel: "strict"`，并在用户切换浅色/深色主题时自动重绘对应配色，渲染失败时优雅降级显示原始 Mermaid 代码与错误提示。

### 5.3 视觉方向与界面布局（【默认选型】） {#621Yilui}

围绕**“安静克制的数字书房（Editorial Reading Room）”**设计，文字与留白为核心，弱化后台管理感：

- **内置登录页（**`LoginView`**）：**居中的暖纸/墨夜质感卡片，包含应用标题、用户名输入框、密码输入框（支持显隐切换与回车提交）、清晰错误提示，兼容浏览器密码管理器自动填充。
- **双阅读主题：**
  - **暖纸浅色（Paper，默认）：**画布 `#FAF9F5`、侧栏 `#F3F1EA`、正文 `#1F1F1D`、次级文字 `#6B6860`、细线 `#E6E2D8`、强调色深靛青 `#2C5282`。
  - **墨夜深色（Ink）：**画布 `#141517`、侧栏 `#1B1C20`、正文 `#E4E2DC`、次级文字 `#8E8B82`、细线 `#2A2C32`、强调色 `#7AA2F7`。
- **排版与阅读控制：**正文最大阅读宽 `72ch`，基础字号 16px、行高 1.8，顶栏支持一键切换浅/深主题与三档字号（小 / 中 / 大）；代码块、表格、长公式与 Mermaid 图支持独立横向滚动不撑破手机屏幕。
- **响应式布局：**
  - **桌面端（≥ 1024px）：**左侧 272px 可折叠目录树（支持面包屑路径、文件夹懒展开、当前文件高亮）+ 中央阅读区 + 右侧 220px 可折叠文章大纲（≥ 1280px 默认展开）。
  - **移动端（< 1024px）：**精简吸顶顶栏（目录按钮 + 文档标题 + 大纲/主题/退出按钮），目录与大纲通过侧滑抽屉打开，所有点击热区 ≥ 44px。
- **URL 状态同步：**当前打开的文件路径同步到浏览器 URL 查询参数（如 `/?file=docs/rust/ch1.md`），支持刷新保留当前文档与浏览器前进/后退切换历史阅读文档。

[](ryugi:)实现差异：桌面端保留顶栏三档字号，移动端在目录与大纲两个抽屉底部提供同样的「小 / 中 / 大」正文字号切换，保证 <1024px 也有字号入口。

## 6. 项目目录规划 {#jzM-0kZG}

```text
any-reader/
├── wrangler.jsonc              # Workers + Static Assets + R2 绑定配置
├── .dev.vars.example           # 本地开发环境变量模板（AUTH_USERNAME / AUTH_PASSWORD）
├── vite.config.ts              # Vite + @cloudflare/vite-plugin + Tailwind v4
├── vitest.config.ts            # 测试配置
├── package.json
├── public/
│   └── robots.txt              # Disallow: / 防止搜索引擎收录
├── index.html                  # 含 noindex meta 与主题防闪烁初始化脚本
├── src/
│   ├── shared/
│   │   ├── path.ts             # 路径安全校验、自然排序、相对路径归一化
│   │   └── types.ts            # 前后端共享 API 响应类型
│   ├── worker/
│   │   ├── index.ts            # Hono 入口与路由装配
│   │   ├── auth.ts             # 内置单账号校验、HMAC Cookie 签发/验签、鉴权中间件
│   │   ├── tree.ts             # GET /api/tree 按层懒加载 + 过滤 + 自然排序
│   │   └── file.ts             # GET /api/file 流式代理 + HTTP 206 Range + MIME/SVG 沙箱
│   └── client/
│       ├── main.tsx
│       ├── App.tsx             # 鉴权态路由、URL ?file= 同步、全局布局
│       ├── api.ts              # 前端类型化请求封装
│       ├── components/
│       │   ├── LoginView.tsx   # 内置账号登录页（用户名 + 密码）
│       │   ├── SidebarTree.tsx # 懒加载目录树与移动端抽屉
│       │   ├── TopBar.tsx      # 顶栏（面包屑、字号、主题切换、大纲、退出）
│       │   └── TocPanel.tsx    # 文章目录大纲
│       └── viewers/
│           ├── registry.ts     # 按扩展名分发阅读器（预留 PDF/EPUB 扩展点）
│           ├── frontmatter.ts  # YAML Frontmatter 提取器
│           ├── md-renderer.ts  # markdown-it + KaTeX + DOMPurify + 图片/互链重写 + TOC
│           ├── MdViewer.tsx    # Markdown 阅读视图（内部 .md 跳转 + Mermaid 懒渲染）
│           └── PlainTextViewer.tsx # 文本/代码只读兜底视图
├── test/                       # 单元与集成测试
└── scripts/
    └── seed-local-r2.mjs       # 一键写入带图片/互链/公式/Mermaid/中文路径的本地样例到模拟 R2
```

## 7. 留给实现阶段自主决定的细节 {#D_fXyT5o}

- 具体的图标集选择（如 `lucide-react`）与过渡动画微调。
- `highlight.js` 预注册的常用语言清单（覆盖 JS/TS、Python、Go、Rust、Bash、SQL、JSON、YAML、CSS、HTML、Diff 等主流语言）。
- Typora 裸空格 Markdown 链接（如 `![](../img/图 1.png)`）的预处理方式，确保兼容而不破坏代码块内的字面文本。
- 本地联调样例文档的具体内容（至少覆盖 2 级嵌套目录、Frontmatter、KaTeX 行内/块级公式、Mermaid 流程图、`./` 与 `../` 相对图片、原始 HTML `<img>`、中文含空格文件名及相互跳转的 `.md` 文件）。

## 8. 验收标准与上线指引 {#6JD98aLM}

Phase 1 完成时，将以实际运行结果作为交付依据：

- [ ] **自动化测试全部通过：**内置账号登录/错误拒绝/登出清除 Cookie、HMAC 验签与过期拦截、路径穿越与兄弟目录守卫、自然排序、HTTP 206 Range 切片、Frontmatter 剥离、KaTeX 公式、Mermaid 占位输出、相对图片/HTML `<img>`/相对 `.md` 互链重写（含中文/空格/`%`）与 XSS 清洗单测全绿。
- [ ] **类型检查与生产构建通过：**`tsc --noEmit` 与 `npm run build` 零报错，确认 Mermaid 已拆分独立异步 chunk。
- [ ] **本地 Workers + 模拟 R2 端到端实测通过：**注入样例目录后验证登录页登录 -> 展开多级目录 -> 打开含 Frontmatter/公式/Mermaid/相对图片与 HTML 图片的 MD 文档 -> 图片正常加载且 URL 不含任何凭证 -> 点击相对 `.md` 链接无缝跳转 -> `Range` 请求返回 `206` -> 退出后再次请求 API 返回 `401`。
- [ ] **部署与同步手册完备：**提供开箱即用的 `wrangler r2 bucket create`、`wrangler secret put AUTH_USERNAME` / `AUTH_PASSWORD`、Cloudflare 免费 WAF 登录限流配置建议、`npm run deploy` 与 `rclone sync` 命令清单。

## 9. 实现结论 {#-j1Vq_eb}

[](ryugi:)

Phase 1 已按本文档落地并通过本地 Workers + 模拟 R2 的端到端验证；工作区为 `any-reader/`。常规检查：typecheck 通过、Vitest 77/77 通过、vite build 通过，Mermaid 已拆为独立异步 chunk；运行、部署与同步命令见 `README.md`。

### 与设计文档的差异 {#F36BswEQ}

- **文件沙箱范围扩大：**`/api/file` 对 `.svg` 之外还覆盖 `.html/.htm/.xml/.xhtml`（CSP `sandbox`），阻断同源脚本执行；若将来需要在线渲染 HTML 文件，需要改用独立子域或接受沙箱限制。
- **移动端字号入口位置：**除桌面顶栏的三档字号外，在手机目录/大纲抽屉底部增加「正文字号 小 / 中 / 大」；若后续希望在手机顶栏直接切换，可再迁移。
- **Frontmatter 判定更严格：**仅当起始 `---` 与后续 `---` 之间全部是 YAML-ish 行（`key: value`、列表项、注释）且至少一个 key 行时才按 Frontmatter 剥离，避免把以分割线开头的正文吞掉；代价是纯注释块的 Frontmatter 不会被识别。
- **Vite 插件版本：**`@cloudflare/vite-plugin` 固定 `^1.72.2`（1.x 稳定线）以继续使用 `wrangler.jsonc` / `wrangler deploy`；2.x 需迁移到 `cloudflare.config.ts`，升级时仅改配置不影响业务代码。
- **Mermaid 源码传输：**`data-mermaid-source` 以 URI 编码存放（DOMPurify 会移除包含箭头的属性值），由渲染层解码后交给 Mermaid；外部代码读取该属性时需先 `decodeURIComponent`。

### 设计文档留白处的落地选择 {#COZYt6eZ}

- 图标使用 `lucide-react`；highlight.js 只注册常用语言子集（JS/TS、Python、Go、Rust、Bash、SQL、JSON、YAML、XML/HTML、CSS、Markdown、Diff）。
- Typora 裸空格 Markdown 链接通过「仅在代码围栏与行内代码之外，把目的地包进尖括号」预处理兼容，不破坏代码块内的字面文本。
- 本地样例目录 `seed/` 覆盖两级嵌套目录、Frontmatter、行内/块级 KaTeX、Mermaid、`./` 与 `../` 图片、原始 HTML 图片、中文含空格与 `100%` 文件名、互链与隐藏项；`npm run seed:local` 写入本地模拟 R2。
- 主题与字号偏好存入 `localStorage`（非敏感），配合 `index.html` 首屏防闪烁脚本与 `data-appearance`/`data-font-size` 属性。

### 实施中踩到的坑 {#7-8vluiw}

- `@cloudflare/vite-plugin` 2.x 拒绝读取 `wrangler.jsonc` 并要求 `cloudflare.config.ts` —— 固定 1.x 解决。
- markdown-it 无法解析含裸空格与括号的目标地址（如 `../img/图 1 (100%).png`）—— 渲染前用 `preprocessBareLinks` 将目的地包入尖括号。
- DOMPurify 会丢弃包含 `-->` 的 `data-*` 属性值（Mermaid 源码含箭头）—— 改为 URI 编码存放并在渲染前解码。
- `wrangler r2 bucket create` 不支持 `--local` —— 本地模拟 R2 由 `wrangler r2 object put --local` 自动创建桶，种子脚本只负责写入。

