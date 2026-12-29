# Any Reader Worker 安全 Bearer Token 鉴权设计方案

为 `any-reader` 的 Cloudflare Worker API 增加基于 D1 哈希存储、可按设备独立吊销、支持最小权限分级（`clip` / `read` / `full`）的 `Authorization: Bearer` 鉴权体系，同时支持网页端设置页签发 PAT（`ar_pat_...`）与原生客户端账号密码换发设备令牌（`ar_dev_...`），并在零降级的前提下与既有 Cookie 会话及 CSRF 防线共存。

- Design: `.artideck/artifacts/document/bearer-token-auth/doc.xml`
- Read: `adeck get --artifact document/bearer-token-auth --detail --project-dir /Users/xppcnn/Code/vibe-coding/any-reader`
- Boards: none
- Approved: 2026-12-29

## 核心规格摘要（已批准）

1. **D1 迁移（`migrations/0007_api_tokens.sql`）**：新建 `api_tokens` 表，仅存明文 SHA-256 小写十六进制哈希（`token_hash UNIQUE`）与前 15 字符脱敏前缀（`token_prefix`）；全部时间戳（`expires_at`、`last_used_at`、`created_at`、`revoked_at`）统一使用 **Unix 毫秒（`Date.now()`）**，活跃令牌上限 50 个，`last_used_at` 节流 ≥ 5 分钟通过安全 `waitUntil` 异步更新。
2. **双轨签发与严格 Fail-Closed**：
   - 网页 Cookie 会话通过 `GET/POST/DELETE /api/auth/tokens` 管理令牌（创建 PAT 时明文 `ar_pat_<43位base64url>` 仅返回一次）；Bearer 严禁调用该组管理接口（`403`）。
   - 原生客户端通过 `POST /api/auth/token` 校验账号密码签发 `ar_dev_<43位base64url>`（默认 `scope: 'full'`、90 天，1–365 天，不支持永不过期），并可通过 `POST /api/auth/token/revoke` 吊销自身。
   - 请求一旦携带 `Authorization` 头但校验失败，立即拒绝（受保护接口 `401`，`/api/auth/me` 返回 `authenticated: false`），绝不静默回退 Cookie；严禁支持 `?token=` Query 传参。
   - 若 `env.DB` 缺失或 `0007_api_tokens.sql` 未迁移，Cookie 与匿名访问不受影响，但格式合法的 Bearer 校验（含 `/api/auth/me`）及 `/api/auth/token*` 返回 `503`。
3. **五原子权限与双层 Origin 防线**：
   - `library:read`、`clips:read`、`clips:write`、`owner:write`、`tokens:manage` 分别映射 `clip`（仅剪藏读/写/改标/补录/重试）、`read`（全站只读）、`full`（全量业务，不含令牌管理）、`cookie`（全量）。
   - 14 个既有严格写路由 + 令牌管理写路由 + 自吊销路由走 `isAllowedMutationOrigin`（Cookie 严格同源，Bearer 无 Origin 或同源放行、跨源 `403`）；10 个历史写路由（`PUT /api/upload`、`/api/progress`、`/api/annotations`、`/api/qa`、`/api/ai/ask`）走 `isNotForeignOrigin`（允许无 Origin 保持兼容，显式跨源返回 `403`）。
   - `/api/file` 补充 `Vary: Cookie, Authorization`；所有 `/api/auth/token*` 与 `/api/auth/me` 响应附带 `Cache-Control: no-store`。
4. **前端 UI**：`SettingsPanel` 增加「API 令牌」入口打开 `ApiTokensDialog`，支持新建（名称/Scope/有效期）、一次性明文复制（含 `curl` 与 iOS 快捷指令示例）与行内二次确认吊销。
