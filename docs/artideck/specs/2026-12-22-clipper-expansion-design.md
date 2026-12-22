# Phase 4 扩展 · 任意公网博客 + 微信公众号 + X 剪藏（轻图片模式）设计方案

> 状态：已批准（2026-12-22，由 Round 1 确认结果 + 真实接口探针结果收敛）

## 1. 背景与目标

Phase 4 首版已上线基础「稍后阅读」链路（D1 持久化、Cloudflare Queues 后台处理、R2 Markdown 存储、安卓 PWA 分享与 Mac 跳转书签），但目前存在四处核心限制：
1. `CLIP_ALLOWED_HOSTS` 仅静态配置了 `claude.dev`，其余公开博客、微信公众号和 X 链接全部被拦。
2. 每次剪藏自动下载全部配图并复用同一域名白名单，导致第三方 CDN 图片失败、耗时久且消耗 Workers 子请求与 R2 空间。
3. 缺少微信公众号（`#js_content` 隐藏、跟踪参数、验证页）和 X（SPA 无登录态拦截）的专属解析适配。
4. 手机端在微信 / X 里点「复制链接」切回 Any Reader 后，缺少一键读取剪贴板的快捷按钮。

### 目标（Goals）
1. **任意公网 HTTPS 博客自动抓取**：默认放开公开 HTTPS 博客抓取，配合严格 URL 校验、逐跳重定向检查与 DoH 公网 IP 预校验拦截私网/环回/保留地址。
2. **微信公众号单篇支持**：支持公开 `mp.weixin.qq.com` 文章抓取，清理跟踪参数、解锁 `#js_content`、升级图片直链并准确识别验证页/删除页。
3. **X（`x.com` / `twitter.com`）公开内容支持**：通过实测可用的 `FxTwitter`（主）→ `VxTwitter`（备）接口链抓取公开推文、Note Tweet 长推、X Articles 长文章、引用推文与配图，并在分享自回复串文末条时向上回溯最多 10 条。
4. **轻图片默认策略**：默认不自动转存任何图片到 R2，保留规范化 HTTPS 原图直链，并在 Markdown 阅读器为外部 `<img>` 添加 `referrerpolicy="no-referrer"`（保护隐私并绕过基础防盗链）；在剪藏卡片上提供按需手动「转存配图到 R2」按钮。
5. **移动端快捷粘贴**：剪藏输入区新增「粘贴剪贴板」按钮，从剪贴板文本中自动提取链接填入。

### 非目标（Non-Goals）
- 需登录 / 付费墙 / 私密账号页面抓取（如私密 X 账号、微信登录态验证页、知乎强登录墙；仍通过保留链接 + 手动补录兜底）。
- Chrome 浏览器扩展采集器。
- X 任意多人评论树抓取（仅支持同作者自回复串文的向上回溯）。
- 视频文件下载转存 R2（X 视频保留封面图 + 原推文外链）。
- 真机离线图片/正文缓存（PWA 仍仅缓存应用壳）。

### 反目标（Anti-Goals）
- **禁止转发用户 Cookie 或凭据到任何外部网站**。
- **禁止放行 HTTP、非 443 显式端口、IP 字面量、localhost / 内网域名，以及 DoH 解析到私网/保留 IP 段的域名**。
- **禁止在 DoH 校验全部失败时静默放行（必须 fail-closed）**。
- **禁止在手动转存配图时改写正文 Markdown 段落**（仅更新文末引用定义，保护已有划词批注与阅读进度）。

---

## 2. 前置真实探针验证结果（2026-12-22）

在起草本设计前，已对真实公网目标执行只读探针（非线上 Workers 边缘，来自本地 Node 网络）：

| 探针目标 | 实测结果 | 对设计的影响 |
| --- | --- | --- |
| `api.fxtwitter.com/jack/status/20` | `200 OK`（2.0s），返回完整 `tweet` JSON（含 `raw_text`、`is_note_tweet`、`replying_to`、`replying_to_status`、`article`、`media`、`quote`） | 作为 X 抓取主接口 |
| `api.vxtwitter.com/jack/status/20` | `200 OK`，返回独立结构化 JSON（含 `text`、`mediaURLs`、`media_extended`、`qrt`、`article`） | 作为 X 抓取一级备用接口 |
| `cdn.syndication.twimg.com/tweet-result` | `403 Forbidden`（即使附带 Chrome UA + Referer） | **不作为主备依赖**，以 FxTwitter → VxTwitter 替代原 Syndication 设想 |
| `1.1.1.1/dns-query` & `dns.google/resolve` | 本地均返回 `200 OK`；但 Cloudflare Workers 运行时禁止直连 IP（Error 1003） | 生产 DoH 必须用域名端点：`https://cloudflare-dns.com/dns-query`（主）+ `https://dns.google/resolve`（备），并在上线前做 Workers 边缘实测 |
| 4 个真实博客（overreacted.io / blog.cloudflare.com / simonwillison.net / github.com） | 使用标准浏览器 UA 全部返回 `200 OK` 完整 HTML | 替换现有 `AnyReaderClip/0.1` 为浏览器 UA + 标准 `Accept` 头 |
| 微信公众号真文章 & `mmbiz.qpic.cn` `no-referrer` 浏览器直出 | **本次未提供真实公众号链接，尚未实测** | 实现按已验证机制编写并在上线后用真实公众号链接核验；若直出受限可点击「转存配图到 R2」兜底 |

---

## 3. 已确认决策与我的工程判断

### 用户确认（Round 1）
1. **抓取边界**：默认放行任意公网 HTTPS 博客 + 私网/IP 拦截（`你的选择`）。
2. **微信公众号**：支持公开公众号文章（去隐藏样式 + 清理跟踪参数 + 验证页提示）（`你的选择`）。
3. **X 爬取**：覆盖单条推文、Note Tweet 长推、X Articles 长文、引用推文、配图与自回复串文向上回溯最多 10 条（`你的选择`；因实测 Syndication 403，接口链调整为 FxTwitter 主 + VxTwitter 备）。
4. **轻图片策略**：默认一律保留原图直链 + `referrerpolicy="no-referrer"` 不转存 R2；卡片保留「转存配图到 R2」按需按钮（`你的选择`）。
5. **快捷入口**：剪藏面板新增「从剪贴板粘贴」一键按钮（`你的选择`）。

### 我的工程判断（请审批时一并确认）
- **`CLIP_ALLOWED_HOSTS` 三态语义（安全防误开）**：
  - `wrangler.jsonc` 显式设为 `"CLIP_ALLOWED_HOSTS": "*"` 以开启「任意公网 HTTPS + DoH 私网拦截」模式。
  - **空值 / 未配置 `""` 保持「全部拒绝」（fail-closed 紧急总开关）**，绝不在环境变量丢失时静默放开，同时 100% 兼容既有安全测试。
  - **显式逗号分隔域名列表**（如 `"claude.dev,x.com"`）继续走精确域名白名单模式且**不依赖外部 DoH**（保证紧急降级稳定性和既有单测兼容）；其中若列表包含 `x.com`（或 `*`），`x.ts` 自动允许访问其内置的 `api.fxtwitter.com` / `api.vxtwitter.com` 上游接口，无需运维手动把代理域名写进白名单。
- **Workers Free 子请求预算保护（按 50 次外部请求/次调用上限设计）**：
  - `saveClipImages` 内置显式外部请求预算计数器（单轮上限 **30 次外部 fetch** 且 `MAX_PER_RUN = 10` 张图），单次任务内按 hostname 缓存 DoH 结果；预算不足时将剩余图片保持为 `pending` 供点「补齐配图」续传，避免中途触发 `Too many subrequests` 把正常图片打成失败。
  - X 自回复串文向上回溯严格限制最多 10 次上游请求（10 条推文）。
- **图片状态语义兼容与图片摘录迁移**：
  - 为 `ClipImage['status']` 新增 `'linked'` 状态（默认直链）：文末引用 `[clip-img-N]: <https://...>` 直接指向规范化 HTTPS 原图链接，**不产生警告、不附加未保存页脚**，文章状态直接为 `ready`。
  - `saved`：已手动转存到 `剪藏/.assets/<id>/NNN.ext`，引用改为相对路径；同时在 D1 内幂等更新该文档 `annotations` 与 `qa_history` 表中匹配旧外链的 `asset_key` 为新 R2 路径，确保转存前收藏/提问过的图片摘录不失效。
  - `pending` / `failed`：仅当用户主动点击「转存配图到 R2」并发生预算分批或下载失败时出现；失败项保留既有不自动加载外链的安全页脚（兼容 `test/clip-image-render.test.ts`）并支持点「补齐配图」重试。
- **永久错误快速失败**：新增 `PermanentClipError` 区分永久性失败（非法/私网域名、404/410、验证页/已删除公众号、私密/不存在 X 推文）与临时网络失败。永久错误在 `processClip` 第 1 次即标记 `failed` 不再浪费 3 次队列重试。
- **DoH 安全策略（仅公网 `*` 模式启用）**：每次出站请求（含跳转每一跳）先查主机名 DoH（`https://cloudflare-dns.com/dns-query` 主、`https://dns.google/resolve` 备，均用标准域名避开 Workers Error 1003 IP 直连限制；单次超时 3s，查询 A 与 AAAA，单次任务内按 hostname 缓存）。任意返回 IP 命中私网/环回/链路本地/CGNAT/保留段或 DoH 双源均不可用，均直接拒绝请求（fail-closed）。
- **无新增 D1 迁移**：复用现有 `clips`、`annotations` 与 `qa_history` 表，无需新增数据库迁移文件。

---

## 4. 模块与接口设计

### 4.1 URL 规范化（`src/shared/clips.ts`）
- 扩展跟踪参数剔除：
  - 通用跟踪参数保留现有规则，并新增 `s`、`t`、`ref_src`、`ref_url`（仅在 X 域名下）与微信跟踪参数（`chksm`、`mpshare`、`scene`、`srcid`、`sharer_shareinfo`、`sharer_shareinfo_first`、`poc_token`、`exportkey`、`pass_ticket`、`wx_header`、`from`、`isappinstalled`），**保留**微信文章定位必需参数 `__biz`、`mid`、`idx`、`sn`。
  - X URL 规范化：`twitter.com` / `mobile.twitter.com` / `mobile.x.com` / `www.x.com` 统一规范化为 `https://x.com/<user>/status/<id>`（同时支持 `/i/status/<id>`、`/i/web/status/<id>` 与 `/<user>/article/<id>`），确保同一推文跨域名去重。
- 新增 `detectClipSourceKind(url): 'x' | 'wechat' | 'web'` 供前后端共用。
- 新增 `prepareImageRefs(markdown, baseUrl, initialStatus = 'linked')`：支持默认初始化为 `'linked'`，并兼容相对路径图片 URL（经 `new URL(src, baseUrl)` 转为绝对 HTTPS 链接）。

### 4.2 出站安全策略（`src/worker/clips/policy.ts`）
- `parseClipPolicy(value)`：
  - 空值 / 未配置 → `{ mode: 'deny' }`（紧急总开关，全部拒绝）。
  - 含 `*` → `{ mode: 'public' }`（公网 HTTPS + DoH 私网拦截）。
  - 其余逗号分隔合法域名 → `{ mode: 'allowlist', hosts: Set<string> }`（精确域名白名单，不走 DoH）。
- `checkedTarget(input, base, policy)`：
  - 保留严格规则：仅 `https:`、禁止显式端口/用户名/密码、禁止 IPv4/IPv6 字面量、禁止 `localhost` / `*.localhost` / `*.local` / `*.internal` / `*.arpa` / 末尾点号。
  - `deny` 模式一律拒绝；`allowlist` 模式校验精确域名命中；`public` 模式放行合法公网域名并进入 DoH 校验。
- `assertPublicHostname(hostname, dnsCache?, fetcher?)`（仅 `public` 模式执行）：
  - 查询 `https://cloudflare-dns.com/dns-query?name=<host>&type=A`（`Accept: application/dns-json`）与 `type=AAAA`，失败自动回退 `https://dns.google/resolve`（避免 Workers 禁止 IP 字面量 Error 1003）。
  - 校验返回的全部 IPv4/IPv6 记录，命中以下任意网段抛出 `PermanentClipError('目标地址指向受限网络，已拒绝抓取')`：
    - IPv4：`0.0.0.0/8`、`10.0.0.0/8`、`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.0.0.0/24`、`192.0.2.0/24`、`192.168.0.0/16`、`198.18.0.0/15`、`198.51.100.0/24`、`203.0.113.0/24`、`224.0.0.0/4`、`240.0.0.0/4`。
    - IPv6：`::/128`、`::1/128`、`fc00::/7`、`fe80::/10`、`ff00::/8`、`2001:db8::/32` 及所有 IPv4-mapped `::ffff:0:0/96`（展开后按 IPv4 规则校验）。
  - 若无任何有效公网 A/AAAA 记录或两处 DoH 均超时/报错，抛出临时错误拒绝本次抓取。

### 4.3 微信公众号适配（`src/worker/clips/wechat.ts` + `extract.ts`）
- 触发条件：最终 URL 主机为 `mp.weixin.qq.com`。
- 验证页/异常页检测：检查 `<title>` 与正文是否命中 `环境异常`、`去验证`、`wappoc_appmsgcaptcha`、`该内容已被发布者删除`、`此内容因违规无法查看`、`此内容发送失败无法查看`，命中即抛出 `PermanentClipError('微信公众号页面需要验证或已删除，已保留原始链接，可手动补录正文')`。
- DOM 预处理：
  - 提取标题：`#activity-name` → `meta[property="og:title"]` → `<title>`。
  - 提取公众号名称：`#js_name` → `meta[name="author"]`。
  - 找到 `#js_content`：清除 `visibility` / `opacity` / `display: none` 等内联隐藏样式；将所有 `img[data-src]` 补齐至 `src`，并将 `http://mmbiz.qpic.cn/` 与 `http://mmbiz.qlogo.cn/` 升级为 `https://`。
  - 以 `#js_content` 替换 `document.body` 内容交给 Defuddle 转 Markdown，并在正文顶部附加柔和元信息行（如 `> 公众号：xxx`），避免微信页头页脚噪声混入正文。

### 4.4 X 适配（`src/worker/clips/x.ts`）
- 解析目标：`parseXUrl(url)` 提取 `{ screenName, statusId }`（支持 `status` 与 `article` 路径）。
- 抓取策略：
  1. 调 `https://api.fxtwitter.com/<screenName>/status/<statusId>`（12s 超时，无 Cookie）。
  2. 若 FxTwitter 返回 404/私密（`code === 404` 或 `PRIVATE`），抛出 `PermanentClipError('该 X 推文不存在或仅限登录可见，已保留原始链接')`。
  3. 若 FxTwitter 5xx / 429 / 网络失败，自动回退至 `https://api.vxtwitter.com/<screenName>/status/<statusId>`。
- 自回复串文向上回溯：
  - 若 FxTwitter 推文含 `replying_to_status` 且 `replying_to` 与当前 `author.screen_name`（忽略大小写）一致，循环向上拉取父推文，最多累计 **10 条**（9 次向上跳转）；任意一步失败/遇到他人回复即停止并保留已获取部分（附轻量提示 `仅回溯到部分串文`），最终按时间正序拼接。
- Markdown 渲染规则：
  - **X Articles（`tweet.article`）**：提取 `article.title`、封面图与正文块（支持 `content.blocks` / `entityMap` 中的标题、段落、引用、有序/无序列表、代码块与行内图片，兜底渲染 `article.preview_text` / `tweet.text`）。
  - **普通推文 / Note Tweet**：正文来自 `tweet.raw_text?.text || tweet.text`，展开 `t.co` 链接（若响应提供 `facets`/`entities` 映射），渲染全部 `media.photos`（直链 `https://pbs.twimg.com/...`）；若有视频则插入视频封面图并标注「含视频，请打开原文观看」；若有引用推文（`tweet.quote`）以 Markdown `blockquote` 呈现。
  - 标题生成：X Article 用文章标题；推文用 `@handle：正文首句（≤48字）`。
  - 所有图片统一经 `prepareImageRefs(..., 'linked')` 抽取为文末引用定义，保持与博客一致的手动转存能力。

### 4.5 通用博客增强与按需转存配图
- **通用博客 (`src/worker/clips/extract.ts`)**：
  - 使用标准桌面 Chrome `User-Agent`、`Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8`、`Accept-Language: zh-CN,zh;q=0.9,en;q=0.8`。
  - `normalizeDom` 中对所有 `img` 解析 `<picture><source srcset>` 首选地址，并将相对路径 `src` 经 `new URL(src, url)` 绝对化、将协议相对 `//...` 补齐 `https:`，避免 Defuddle 遗漏相对路径配图。
- **手动转存配图接口 (`src/worker/clips/index.ts` & `images.ts`)**：
  - 新增 `POST /api/clips/:id/archive-images`（`requireOwner` + 严同源 `Origin` 校验）：
    - 检查 clip 存在且已有 `filePath` 且存在未保存图片；将所有非 `saved` 图片重置为 `pending`，递增 `version`，置 `status = 'queued'` 并投递 `CLIPS_QUEUE`。
  - `images.ts` 更新：
    - 使用同一套 `checkedTarget` + `assertPublicHostname` 校验图片及跳转；
    - 下载时**不发送 `Referer`**（绕过 `mmbiz.qpic.cn` 等防盗链），放宽响应头检查为 `image/*` 或 `application/octet-stream`（仍严格校验 PNG/JPEG/GIF/WebP/AVIF 文件头魔数与 4MB 上限）；
    - 自动将 `http://mmbiz.qpic.cn` / `http://mmbiz.qlogo.cn` 升级为 `https://`。
- **阅读器外链图片隐私与防盗链 (`src/client/viewers/md-renderer.ts`)**：
  - `SANITIZE_OPTIONS.ADD_ATTR` 加入 `'referrerpolicy'`；
  - `rewriteAndCollect` 为全部外链 `<img>` 添加 `referrerpolicy="no-referrer"`。

### 4.6 剪藏面板 UI 更新（`src/client/components/ClipPanel.tsx` & `src/client/clipApi.ts`）
- **剪贴板快捷按钮**：在输入框旁（或操作区）增加「粘贴剪贴板」按钮（`ClipboardPaste` 图标），点击调用 `navigator.clipboard.readText()`，从剪贴板文本中自动提取第一条 HTTP(S) 链接填入输入框（如微信分享带文案的文本），若无链接或权限受限则给出柔和提示。
- **来源标识与图片转存按钮**：
  - 卡片元信息行对 X 显示 `X`、对公众号显示 `公众号`，其余显示域名。
  - 若文章已可读且存在 `status === 'linked'` 的图片，显示轻量次级按钮「转存配图到 R2（N）」，点击调用 `POST /api/clips/:id/archive-images`；若存在 `failed`/`pending` 图片仍显示「补齐配图」。

---

## 5. 留给实现者的细节

- X Article Draft.js `blocks`/`entityMap` 边界块类型的具体降级格式（确保不丢文字、不崩溃、不引入原始 HTML）。
- `ClipPanel` 中「粘贴剪贴板」按钮在 390px 手机端与 1280px 桌面端的精确排版间距（保持 0 横向溢出）。
- DoH 响应解析内部工具函数组织与单元测试 fixture 设计。

---

## 6. 验收标准与验证计划

1. **自动化测试（Vitest）**：
   - `policy.test` / `clips.test`：公网模式放行合法公网域名；拒绝 HTTP、端口、凭据、IP 字面量、`localhost`/`*.local`；DoH 返回私网/环回/CGNAT/IPv6-mapped IP 拒绝；DoH 双源失败 fail-closed；显式 `CLIP_ALLOWED_HOSTS` 仍走严格白名单。
   - 微信公众号单测：跟踪参数清理且保留 `__biz/mid/idx/sn`；`#js_content` 隐藏移除与 `http://mmbiz.qpic.cn` 升级 HTTPS；验证页/删除页触发 `PermanentClipError` 不重试。
   - X 单测：`x.com`/`twitter.com`/`mobile.x.com` 规范化去重；FxTwitter 解析单推、Note Tweet、X Article、引用推文与配图；FxTwitter 失败降级 VxTwitter；自回复串文向上回溯（含 10 条上限与遇他人回复停止）。
   - 轻图片与按需转存单测：默认剪藏 0 次图片下载、文末引用为直链、无警告；`md-renderer` 对外链图片输出 `referrerpolicy="no-referrer"`；`POST /api/clips/:id/archive-images` 严格鉴权 + 同源 403，触发后下载写入 R2 并只更新文末引用不改正文；`application/octet-stream` + 合法 PNG 魔数通过，假图片拦截。
   - `ClipPanel` UI 测试：剪贴板提取带文案链接填入、「转存配图到 R2」按钮触发接口。
2. **全量验证**：`npm run verify`（`tsc --noEmit` + 全量 Vitest + `vite build`）通过。
3. **上线后需真机/真实链接核验项**（诚实列明，不提前宣称通过）：
   - 真实微信公众号文章在生产 Workers 的抓取成功率（是否触发微信机房 IP 验证）及 `mmbiz.qpic.cn` 在 `no-referrer` 下的真机加载表现。
   - 真实 X 长文 / 串文经 Cloudflare Workers 边缘访问 FxTwitter / VxTwitter 的延迟与稳定性。
