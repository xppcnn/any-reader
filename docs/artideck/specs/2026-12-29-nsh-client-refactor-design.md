# Any Reader NSH（Native Shell）客户端重构技术方案

基于 `longbridge/nsh`（Native Shell v0.11.x，Rust + TSX 跨平台原生 UI 框架）在独立目录 `clients/nsh/` 构建全新的跨端原生客户端，覆盖桌面端与移动端；现有 Web 端、移动端网页与 Cloudflare Worker 后端（`src/client/`、`src/worker/`、`src/shared/`、`index.html`、`wrangler.jsonc` 等）严格保持只读零修改。

- Design: `.artideck/artifacts/document/nsh-client-refactor/doc.xml`
- Read: `adeck get --artifact document/nsh-client-refactor --detail --project-dir /Users/xppcnn/Code/vibe-coding/any-reader`
- Boards: none
- Approved: 2026-12-30

## 核心规格摘要（已批准）

1. **零修改基线 & 工程隔离**：全部新代码位于 `clients/nsh/`，仅以只读方式导入 `../../src/shared/*` 纯 TypeScript 领域逻辑，依托 commit `94f7cdc` 已落地的 Bearer Token 鉴权体系（`POST /api/auth/token`、`POST /api/auth/token/revoke`、`GET /api/auth/me`）直连既有 Worker。
2. **双主题与双端形态**：通过 `clients/nsh/theme.json` 1:1 复刻基线「暖纸 / 墨夜」设计 Token；桌面端采用三栏工作台 + `Popover`/`Dialog`，移动端采用原生 `NavStack` + `TabBar` + 底部 `Sheet`（摒弃 Web 悬浮球）。
3. **Markdown 双语与原生划词**：采用双层 AST（顶层 `h:<slug>` / `block-N` 对齐 Web 进度与批注，嵌套可译段严格对齐 `segments.ts` 占位规则并共享 D1 翻译缓存）；直接基于 `nsh 0.11.1` 原生 `<List>` + `<View selectable onSelectionChange selectionMenu>` + `<Overlay anchor={pageBounds}>` 实现自由划词与三色持久高亮。
4. **纯原生全端 PDF（Rust `nshm` + `pdfium-render` + 做法 A 划词）**：在 `clients/nsh/ext/any-reader-native/` 封装 `pdfium-render`（本机 Spike 实测 7.3 MB、1200×1553 光栅化 13 ms），通过 `FPDF_FILEACCESS` 对接 `HTTP 206 Range` 块缓存、后台提大纲/搜词坐标框、JPEG 直出 AI 伴读，并用 `PanResponder` + `selectRange(x1, y1, x2, y2)` 实现 0 像素偏移 PDF 划词；同一 crate 同步承载私有 R2 图片磁盘缓存、`encoding_rs`（补齐 QuickJS 缺失的 GBK/GB18030）、Keychain 凭据与 `rusqlite` 离线书架。
5. **分阶段里程碑**：M0（骨架 + 暖纸/墨夜主题 + Bearer 登录/PAT Scope 分流/503 保护）→ M1（书架/目录/纯文本/图片/基础 MD + 跨端进度）→ M2（双语/原生划词/纯原生 PDFium/剪藏库/AI 流式伴读/GBK）→ M3（离线书架/Keychain/上传/系统分享）→ M4（macOS/iOS/Android 真机打包验收）。
