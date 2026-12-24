import type { MiddlewareHandler } from 'hono';

export const COOKIE_NAME = 'any_reader_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface AuthConfig {
  username: string;
  password: string;
  /** Raw key material used to derive the HMAC signing key. */
  keyMaterial: string;
}

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function sha256(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return new Uint8Array(digest);
}

async function importSigningKey(keyMaterial: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(keyMaterial), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
}

export function readAuthConfig(env: Env): AuthConfig | null {
  const username = env.AUTH_USERNAME?.trim();
  const password = env.AUTH_PASSWORD;
  if (!username || !password) return null;
  const keyMaterial = env.SESSION_SECRET?.trim() || `any-reader-session-key:${username}:${password}`;
  return { username, password, keyMaterial };
}

/**
 * Compares both username and password digests without short-circuiting so the
 * response timing and body cannot distinguish "unknown user" from "wrong password".
 */
export async function verifyCredentials(username: string, password: string, config: AuthConfig): Promise<boolean> {
  const [submittedUser, submittedPass, expectedUser, expectedPass] = await Promise.all([
    sha256(username),
    sha256(password),
    sha256(config.username),
    sha256(config.password),
  ]);
  const userOk = timingSafeEqual(submittedUser, expectedUser);
  const passOk = timingSafeEqual(submittedPass, expectedPass);
  return userOk && passOk;
}

export async function signSession(expiresAtUnixSec: number, config: AuthConfig): Promise<string> {
  const key = await importSigningKey(config.keyMaterial);
  const payload = `v1.${expiresAtUnixSec}`;
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySessionWithExpiry(
  token: string,
  config: AuthConfig,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
): Promise<{ ok: true; expiresAt: number } | { ok: false }> {
  const match = /^v1\.(\d{1,15})\.([A-Za-z0-9_-]+)$/.exec(token);
  if (!match) return { ok: false };
  const expiresAt = Number(match[1]);
  const signaturePart = match[2] ?? '';
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowUnixSec) return { ok: false };
  const provided = fromBase64Url(signaturePart);
  if (!provided) return { ok: false };
  const key = await importSigningKey(config.keyMaterial);
  const expected = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`v1.${expiresAt}`)),
  );
  if (!timingSafeEqual(provided, expected)) return { ok: false };
  return { ok: true, expiresAt };
}

export async function verifySession(
  token: string,
  config: AuthConfig,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const result = await verifySessionWithExpiry(token, config, nowUnixSec);
  return result.ok;
}

export function shouldRenewSession(expiresAt: number, nowUnixSec: number = Math.floor(Date.now() / 1000)): boolean {
  return expiresAt - nowUnixSec < SESSION_TTL_SECONDS / 2;
}

export function parseCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key === name) return part.slice(index + 1).trim();
  }
  return null;
}

function isPrivateDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return true;
  if (host.endsWith('.local') || host.endsWith('.localhost')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const parts = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])];
    if (!parts.every((part) => part >= 0 && part <= 255)) return false;
    const [a = 0, b = 0] = parts;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    // Tailscale assigns addresses from the 100.64.0.0/10 CGNAT range.
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    const inner = host.slice(1, -1);
    if (inner === '::1') return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(inner) || /^fe80:/i.test(inner)) return true;
  }
  return false;
}

function isLocalHttp(url: URL): boolean {
  return url.protocol === 'http:' && isPrivateDevHost(url.hostname);
}

function cookieAttributes(requestUrl: string, maxAge: number): string {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    url = new URL('https://any-reader.invalid/');
  }
  const secure = !isLocalHttp(url) ? '; Secure' : '';
  return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

export function buildSessionCookie(token: string, requestUrl: string, maxAge = SESSION_TTL_SECONDS): string {
  return `${COOKIE_NAME}=${token}; ${cookieAttributes(requestUrl, maxAge)}`;
}

export function buildClearCookie(requestUrl: string): string {
  return `${COOKIE_NAME}=; ${cookieAttributes(requestUrl, 0)}`;
}

export async function isAuthenticated(
  request: Request,
  env: Env,
): Promise<{ ok: boolean; username?: string; renewedCookie?: string }> {
  const config = readAuthConfig(env);
  if (!config) return { ok: false };
  const token = parseCookie(request.headers.get('cookie'), COOKIE_NAME);
  if (!token) return { ok: false };
  const nowSec = Math.floor(Date.now() / 1000);
  const result = await verifySessionWithExpiry(token, config, nowSec);
  if (!result.ok) return { ok: false };
  let renewedCookie: string | undefined;
  if (shouldRenewSession(result.expiresAt, nowSec)) {
    const nextToken = await signSession(nowSec + SESSION_TTL_SECONDS, config);
    renewedCookie = buildSessionCookie(nextToken, request.url, SESSION_TTL_SECONDS);
  }
  return { ok: true, username: config.username, renewedCookie };
}

export const requireOwner: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const config = readAuthConfig(c.env);
  if (!config) return c.json({ error: '服务端账号未配置' }, 500);
  const token = parseCookie(c.req.header('cookie'), COOKIE_NAME);
  const nowSec = Math.floor(Date.now() / 1000);
  const result = token ? await verifySessionWithExpiry(token, config, nowSec) : { ok: false as const };
  if (!result.ok) return c.json({ error: '未登录或会话已过期' }, 401);
  if (shouldRenewSession(result.expiresAt, nowSec)) {
    const nextToken = await signSession(nowSec + SESSION_TTL_SECONDS, config);
    c.header('Set-Cookie', buildSessionCookie(nextToken, c.req.url, SESSION_TTL_SECONDS));
  }
  await next();
};
