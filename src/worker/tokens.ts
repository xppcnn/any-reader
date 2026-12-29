import {
  BEARER_TOKEN_FORMAT_RE,
  DEFAULT_TOKEN_TTL_DAYS,
  isValidTokenScope,
  MAX_ACTIVE_TOKENS,
  MAX_DEVICE_TTL_DAYS,
  MAX_PAT_TTL_DAYS,
  normalizeTokenName,
  TOKEN_LAST_USED_THROTTLE_MS,
  type ApiTokenInfo,
  type TokenKind,
  type TokenScope,
} from '../shared/auth';

const encoder = new TextEncoder();
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_PREFIX_LEN = 15;
const TOKEN_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export class TokenStorageUnavailableError extends Error {
  constructor(message = '令牌数据表未初始化，请先执行数据库迁移') {
    super(message);
    this.name = 'TokenStorageUnavailableError';
  }
}

interface ApiTokenRow {
  id: string;
  name: string;
  kind: TokenKind;
  token_prefix: string;
  scope: TokenScope;
  expires_at: number | null;
  last_used_at: number | null;
  created_at: number;
  revoked_at: number | null;
}

function isTokenTableMissingError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /no such table/i.test(msg);
}

function assertDb(db: D1Database | undefined | null): D1Database {
  if (!db || typeof db.prepare !== 'function') {
    throw new TokenStorageUnavailableError();
  }
  return db;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

export function generateOpaqueToken(kind: TokenKind): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const prefix = kind === 'pat' ? 'ar_pat_' : 'ar_dev_';
  return `${prefix}${toBase64Url(bytes)}`;
}

export function parseBearerHeader(
  header: string | null | undefined,
): { present: false } | { present: true; token: string | null } {
  if (header === null || header === undefined || header.trim() === '') {
    return { present: false };
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return { present: true, token: null };
  const candidate = match[1] ?? '';
  if (!BEARER_TOKEN_FORMAT_RE.test(candidate)) {
    return { present: true, token: null };
  }
  return { present: true, token: candidate };
}

function rowToInfo(row: ApiTokenRow): ApiTokenInfo {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    tokenPrefix: row.token_prefix,
    scope: row.scope,
    expiresAt: row.expires_at ?? null,
    lastUsedAt: row.last_used_at ?? null,
    createdAt: row.created_at,
    revokedAt: row.revoked_at ?? null,
  };
}

export async function verifyBearerToken(
  db: D1Database | undefined,
  rawToken: string,
  nowMs: number = Date.now(),
): Promise<{ tokenInfo: ApiTokenInfo; needsTouch: boolean } | null> {
  const database = assertDb(db);
  const hash = await sha256Hex(rawToken);
  let row: ApiTokenRow | null;
  try {
    row = await database
      .prepare(
        `SELECT id, name, kind, token_prefix, scope, expires_at, last_used_at, created_at, revoked_at
         FROM api_tokens
         WHERE token_hash = ?`,
      )
      .bind(hash)
      .first<ApiTokenRow>();
  } catch (error) {
    if (isTokenTableMissingError(error)) throw new TokenStorageUnavailableError();
    throw error;
  }
  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (row.expires_at !== null && row.expires_at <= nowMs) return null;
  const needsTouch = row.last_used_at === null || nowMs - row.last_used_at >= TOKEN_LAST_USED_THROTTLE_MS;
  return { tokenInfo: rowToInfo(row), needsTouch };
}

export async function touchBearerToken(db: D1Database | undefined, id: string, nowMs: number = Date.now()): Promise<void> {
  if (!db || typeof db.prepare !== 'function') return;
  try {
    await db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(nowMs, id).run();
  } catch {
    // Best-effort audit timestamp; never fail the caller request.
  }
}

export function validateCreatePatInput(
  raw: unknown,
): { ok: true; value: { name: string; scope: TokenScope; expiresInDays: number | null } } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '请求体格式错误' };
  }
  const record = raw as Record<string, unknown>;
  const name = normalizeTokenName(record.name);
  if (!name) return { ok: false, error: '令牌名称不能为空且不超过 60 字' };
  if (!isValidTokenScope(record.scope)) return { ok: false, error: '无效的令牌权限范围' };

  let expiresInDays: number | null = DEFAULT_TOKEN_TTL_DAYS;
  if (record.expiresInDays === null) {
    expiresInDays = null;
  } else if (record.expiresInDays !== undefined) {
    if (
      typeof record.expiresInDays !== 'number' ||
      !Number.isInteger(record.expiresInDays) ||
      record.expiresInDays < 1 ||
      record.expiresInDays > MAX_PAT_TTL_DAYS
    ) {
      return { ok: false, error: `有效期需为 1–${MAX_PAT_TTL_DAYS} 天的整数或 null（永不过期）` };
    }
    expiresInDays = record.expiresInDays;
  }

  return { ok: true, value: { name, scope: record.scope, expiresInDays } };
}

export function validateCreateDeviceTokenInput(
  raw: unknown,
):
  | { ok: true; value: { username: string; password: string; name: string; scope: TokenScope; expiresInDays: number } }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '请求体格式错误' };
  }
  const record = raw as Record<string, unknown>;
  const username = typeof record.username === 'string' ? record.username : '';
  const password = typeof record.password === 'string' ? record.password : '';
  const name = normalizeTokenName(record.name);
  if (!name) return { ok: false, error: '设备名称不能为空且不超过 60 字' };

  const scope: TokenScope = record.scope === undefined ? 'full' : isValidTokenScope(record.scope) ? record.scope : ('' as TokenScope);
  if (!scope) return { ok: false, error: '无效的令牌权限范围' };

  let expiresInDays = DEFAULT_TOKEN_TTL_DAYS;
  if (record.expiresInDays !== undefined) {
    if (
      typeof record.expiresInDays !== 'number' ||
      !Number.isInteger(record.expiresInDays) ||
      record.expiresInDays < 1 ||
      record.expiresInDays > MAX_DEVICE_TTL_DAYS
    ) {
      return { ok: false, error: `设备令牌有效期需为 1–${MAX_DEVICE_TTL_DAYS} 天的整数` };
    }
    expiresInDays = record.expiresInDays;
  }

  return { ok: true, value: { username, password, name, scope, expiresInDays } };
}

export async function createApiToken(
  db: D1Database | undefined,
  input: { kind: TokenKind; name: string; scope: TokenScope; expiresInDays: number | null },
  nowMs: number = Date.now(),
): Promise<{ ok: true; token: string; tokenInfo: ApiTokenInfo } | { ok: false; status: 400; error: string }> {
  const database = assertDb(db);
  let activeCountRow: { cnt: number } | null;
  try {
    activeCountRow = await database
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM api_tokens
         WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .bind(nowMs)
      .first<{ cnt: number }>();
  } catch (error) {
    if (isTokenTableMissingError(error)) throw new TokenStorageUnavailableError();
    throw error;
  }
  if (Number(activeCountRow?.cnt ?? 0) >= MAX_ACTIVE_TOKENS) {
    return { ok: false, status: 400, error: `活跃令牌数量已达上限（${MAX_ACTIVE_TOKENS}），请先吊销闲置令牌` };
  }

  const id = crypto.randomUUID();
  const token = generateOpaqueToken(input.kind);
  const tokenPrefix = token.slice(0, TOKEN_PREFIX_LEN);
  const tokenHash = await sha256Hex(token);
  const expiresAt = input.expiresInDays === null ? null : nowMs + input.expiresInDays * DAY_MS;

  try {
    await database
      .prepare(
        `INSERT INTO api_tokens (
           id, name, kind, token_prefix, token_hash, scope, expires_at, last_used_at, created_at, revoked_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
      )
      .bind(id, input.name, input.kind, tokenPrefix, tokenHash, input.scope, expiresAt, nowMs)
      .run();
  } catch (error) {
    if (isTokenTableMissingError(error)) throw new TokenStorageUnavailableError();
    throw error;
  }

  return {
    ok: true,
    token,
    tokenInfo: {
      id,
      name: input.name,
      kind: input.kind,
      tokenPrefix,
      scope: input.scope,
      expiresAt,
      lastUsedAt: null,
      createdAt: nowMs,
      revokedAt: null,
    },
  };
}

export async function listApiTokens(db: D1Database | undefined, includeRevoked: boolean): Promise<ApiTokenInfo[]> {
  const database = assertDb(db);
  const sql = includeRevoked
    ? `SELECT id, name, kind, token_prefix, scope, expires_at, last_used_at, created_at, revoked_at
       FROM api_tokens
       ORDER BY created_at DESC`
    : `SELECT id, name, kind, token_prefix, scope, expires_at, last_used_at, created_at, revoked_at
       FROM api_tokens
       WHERE revoked_at IS NULL
       ORDER BY created_at DESC`;
  try {
    const { results } = await database.prepare(sql).all<ApiTokenRow>();
    return (results ?? []).map(rowToInfo);
  } catch (error) {
    if (isTokenTableMissingError(error)) throw new TokenStorageUnavailableError();
    throw error;
  }
}

export function isValidTokenId(id: string): boolean {
  return TOKEN_ID_RE.test(id);
}

export async function revokeApiToken(
  db: D1Database | undefined,
  id: string,
  nowMs: number = Date.now(),
): Promise<{ id: string; revokedAt: number } | null> {
  const database = assertDb(db);
  let row: { id: string; revoked_at: number | null } | null;
  try {
    row = await database.prepare('SELECT id, revoked_at FROM api_tokens WHERE id = ?').bind(id).first<{
      id: string;
      revoked_at: number | null;
    }>();
    if (!row) return null;
    if (row.revoked_at !== null) {
      return { id: row.id, revokedAt: row.revoked_at };
    }
    await database.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ?').bind(nowMs, id).run();
    return { id: row.id, revokedAt: nowMs };
  } catch (error) {
    if (isTokenTableMissingError(error)) throw new TokenStorageUnavailableError();
    throw error;
  }
}
