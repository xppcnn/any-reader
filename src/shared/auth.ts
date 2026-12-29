export type TokenKind = 'pat' | 'device';
export type TokenScope = 'clip' | 'read' | 'full';
export type AuthKind = 'cookie' | 'bearer';

export const MAX_TOKEN_NAME_LENGTH = 60;
export const MAX_ACTIVE_TOKENS = 50;
export const DEFAULT_TOKEN_TTL_DAYS = 90;
export const MAX_PAT_TTL_DAYS = 3650;
export const MAX_DEVICE_TTL_DAYS = 365;
export const TOKEN_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

export const VALID_TOKEN_SCOPES: ReadonlySet<TokenScope> = new Set(['clip', 'read', 'full']);
export const BEARER_TOKEN_FORMAT_RE = /^ar_(pat|dev)_[A-Za-z0-9_-]{43}$/;

export interface ApiTokenInfo {
  id: string;
  name: string;
  kind: TokenKind;
  tokenPrefix: string;
  scope: TokenScope;
  expiresAt: number | null;
  lastUsedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface CreatePatRequest {
  name: string;
  scope: TokenScope;
  expiresInDays?: number | null;
}

export interface CreateDeviceTokenRequest {
  username: string;
  password: string;
  name: string;
  scope?: TokenScope;
  expiresInDays?: number;
}

export interface CreateTokenResponse {
  token: string;
  tokenInfo: ApiTokenInfo;
}

export interface ListTokensResponse {
  tokens: ApiTokenInfo[];
}

export interface RevokeTokenResponse {
  ok: true;
  id: string;
  revokedAt: number;
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/g;

export function normalizeTokenName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > MAX_TOKEN_NAME_LENGTH) return null;
  return cleaned;
}

export function isValidTokenScope(raw: unknown): raw is TokenScope {
  return typeof raw === 'string' && VALID_TOKEN_SCOPES.has(raw as TokenScope);
}
