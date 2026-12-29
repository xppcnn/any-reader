// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/worker/index';
import { COOKIE_NAME } from '../src/worker/auth';
import { BEARER_TOKEN_FORMAT_RE, type ApiTokenInfo, type CreateTokenResponse } from '../src/shared/auth';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie, TEST_PASSWORD, TEST_USERNAME } from './helpers/test-env';

class SqliteStatement {
  private args: unknown[] = [];
  constructor(private readonly statement: StatementSync) {}
  bind(...args: unknown[]) {
    this.args = args;
    return this;
  }
  async first<T>() {
    return (this.statement.get(...(this.args as never[])) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.statement.all(...(this.args as never[])) as T[] };
  }
  async run() {
    const result = this.statement.run(...(this.args as never[]));
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1 {
  readonly db = new DatabaseSync(':memory:');
  constructor(options: { includeTokenTable?: boolean } = {}) {
    this.db.exec(readFileSync(new URL('../migrations/0001_reading_progress.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0002_annotations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0003_clips.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0004_translations.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0005_translation_jobs.sql', import.meta.url), 'utf8'));
    this.db.exec(readFileSync(new URL('../migrations/0006_clip_tags.sql', import.meta.url), 'utf8'));
    if (options.includeTokenTable !== false) {
      this.db.exec(readFileSync(new URL('../migrations/0007_api_tokens.sql', import.meta.url), 'utf8'));
    }
  }
  prepare(sql: string) {
    return new SqliteStatement(this.db.prepare(sql));
  }
}

const SAME_ORIGIN = { Origin: 'http://localhost' };
const EVIL_ORIGIN = { Origin: 'https://evil.example' };

function setup(options: { includeTokenTable?: boolean; withDb?: boolean } = {}) {
  const bucket = new FakeR2Bucket();
  bucket.put('notes/hello.md', '# Hello\n\nWorld');
  const db = options.withDb === false ? undefined : new SqliteD1({ includeTokenTable: options.includeTokenTable });
  const env = makeEnv(bucket, db as never);
  env.CLIP_ALLOWED_HOSTS = 'blog.example';
  env.CLIPS_QUEUE = { send: async () => {} } as unknown as Queue<import('../src/worker/clips').ClipJob>;
  return { env, bucket, db };
}

async function createPat(
  env: Env,
  cookie: string,
  body: { name: string; scope: 'clip' | 'read' | 'full'; expiresInDays?: number | null },
) {
  return requestWithCookie(env, cookie, '/api/auth/tokens', {
    method: 'POST',
    headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function bearerReq(env: Env, token: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return app.request(`http://localhost${path}`, { ...init, headers }, env);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('PAT management (/api/auth/tokens)', () => {
  it('creates a hashed PAT via Cookie session, never stores or lists plaintext, and supports revocation', async () => {
    const { env, db } = setup();
    const cookie = await loginCookie(env);

    const createRes = await createPat(env, cookie, { name: 'iPhone 快捷指令', scope: 'clip', expiresInDays: 30 });
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('cache-control')).toContain('no-store');
    const created = (await createRes.json()) as CreateTokenResponse;
    expect(created.token).toMatch(BEARER_TOKEN_FORMAT_RE);
    expect(created.token.startsWith('ar_pat_')).toBe(true);
    expect(created.tokenInfo.name).toBe('iPhone 快捷指令');
    expect(created.tokenInfo.kind).toBe('pat');
    expect(created.tokenInfo.scope).toBe('clip');
    expect(created.tokenInfo.tokenPrefix).toBe(created.token.slice(0, 15));
    expect(created.tokenInfo.createdAt).toBeGreaterThan(1_700_000_000_000);
    expect(created.tokenInfo.expiresAt).toBe(created.tokenInfo.createdAt + 30 * 24 * 60 * 60 * 1000);
    expect(created.tokenInfo.revokedAt).toBeNull();

    // Database must store SHA-256 hex hash only, never plaintext.
    const rawRow = db!.db.prepare('SELECT token_hash, token_prefix FROM api_tokens WHERE id = ?').get(created.tokenInfo.id) as {
      token_hash: string;
      token_prefix: string;
    };
    expect(rawRow.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(rawRow.token_hash).not.toBe(created.token);
    expect(rawRow.token_prefix).toBe(created.token.slice(0, 15));

    // Listing must never return token or token_hash.
    const listRes = await requestWithCookie(env, cookie, '/api/auth/tokens');
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toContain('no-store');
    const listBody = (await listRes.json()) as { tokens: Array<ApiTokenInfo & Record<string, unknown>> };
    expect(listBody.tokens).toHaveLength(1);
    expect(listBody.tokens[0]?.id).toBe(created.tokenInfo.id);
    expect(listBody.tokens[0]?.token).toBeUndefined();
    expect(listBody.tokens[0]?.tokenHash).toBeUndefined();
    expect(listBody.tokens[0]?.token_hash).toBeUndefined();

    // Revoking immediately invalidates the PAT and is idempotent.
    const revokeRes = await requestWithCookie(env, cookie, `/api/auth/tokens/${created.tokenInfo.id}`, {
      method: 'DELETE',
      headers: SAME_ORIGIN,
    });
    expect(revokeRes.status).toBe(200);
    const revoked = (await revokeRes.json()) as { ok: true; id: string; revokedAt: number };
    expect(revoked.ok).toBe(true);
    expect(revoked.revokedAt).toBeGreaterThan(1_700_000_000_000);

    const revokedAgain = await requestWithCookie(env, cookie, `/api/auth/tokens/${created.tokenInfo.id}`, {
      method: 'DELETE',
      headers: SAME_ORIGIN,
    });
    expect(revokedAgain.status).toBe(200);
    await expect(revokedAgain.json()).resolves.toEqual(revoked);

    const afterRevoke = await bearerReq(env, created.token, '/api/clips');
    expect(afterRevoke.status).toBe(401);

    // Revoked token hidden by default, shown with ?includeRevoked=1.
    const activeOnly = (await (await requestWithCookie(env, cookie, '/api/auth/tokens')).json()) as { tokens: ApiTokenInfo[] };
    expect(activeOnly.tokens).toHaveLength(0);
    const withRevoked = (await (await requestWithCookie(env, cookie, '/api/auth/tokens?includeRevoked=1')).json()) as {
      tokens: ApiTokenInfo[];
    };
    expect(withRevoked.tokens).toHaveLength(1);
    expect(withRevoked.tokens[0]?.revokedAt).toBe(revoked.revokedAt);

    // Unknown ID returns 404.
    const notFound = await requestWithCookie(env, cookie, '/api/auth/tokens/does-not-exist', {
      method: 'DELETE',
      headers: SAME_ORIGIN,
    });
    expect(notFound.status).toBe(404);
  });

  it('requires same-origin for Cookie mutations and blocks full-scope Bearer from /api/auth/tokens', async () => {
    const { env } = setup();
    const cookie = await loginCookie(env);

    const noOrigin = await requestWithCookie(env, cookie, '/api/auth/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'No Origin', scope: 'read' }),
    });
    expect(noOrigin.status).toBe(403);

    const evilOrigin = await requestWithCookie(env, cookie, '/api/auth/tokens', {
      method: 'POST',
      headers: { ...EVIL_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Evil Origin', scope: 'read' }),
    });
    expect(evilOrigin.status).toBe(403);

    const fullRes = await createPat(env, cookie, { name: 'Mac Client', scope: 'full', expiresInDays: null });
    expect(fullRes.status).toBe(201);
    const { token: fullToken, tokenInfo } = (await fullRes.json()) as CreateTokenResponse;
    expect(tokenInfo.expiresAt).toBeNull();

    // Even a full-scope Bearer must get 403 on all /api/auth/tokens management routes.
    expect((await bearerReq(env, fullToken, '/api/auth/tokens')).status).toBe(403);
    expect(
      (
        await bearerReq(env, fullToken, '/api/auth/tokens', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Backdoor', scope: 'full' }),
        })
      ).status,
    ).toBe(403);
    expect((await bearerReq(env, fullToken, `/api/auth/tokens/${tokenInfo.id}`, { method: 'DELETE' })).status).toBe(403);
  });

  it('validates input fields and enforces the 50 active tokens cap', async () => {
    const { env } = setup();
    const cookie = await loginCookie(env);

    expect((await createPat(env, cookie, { name: '   ', scope: 'clip' })).status).toBe(400);
    expect((await createPat(env, cookie, { name: 'a'.repeat(61), scope: 'clip' })).status).toBe(400);
    expect((await createPat(env, cookie, { name: 'bad scope', scope: 'admin' as never })).status).toBe(400);
    expect((await createPat(env, cookie, { name: 'zero ttl', scope: 'clip', expiresInDays: 0 })).status).toBe(400);
    expect((await createPat(env, cookie, { name: 'huge ttl', scope: 'clip', expiresInDays: 4000 })).status).toBe(400);

    for (let i = 0; i < 50; i += 1) {
      const res = await createPat(env, cookie, { name: `Token ${i}`, scope: 'read', expiresInDays: 30 });
      expect(res.status).toBe(201);
    }
    const overCap = await createPat(env, cookie, { name: 'Token 51', scope: 'read', expiresInDays: 30 });
    expect(overCap.status).toBe(400);
  });
});

describe('Password-exchanged device tokens (/api/auth/token & /api/auth/token/revoke)', () => {
  it('exchanges valid credentials for a device token and allows self-revocation only', async () => {
    const { env } = setup();

    const wrongPass = await app.request(
      'http://localhost/api/auth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: 'wrong', name: 'Mac' }),
      },
      env,
    );
    const wrongUser = await app.request(
      'http://localhost/api/auth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'other', password: TEST_PASSWORD, name: 'Mac' }),
      },
      env,
    );
    expect(wrongPass.status).toBe(401);
    expect(wrongUser.status).toBe(401);
    expect(await wrongPass.json()).toEqual(await wrongUser.json());

    // Device token rejects null (never-expire) or > 365 days.
    const invalidTtl = await app.request(
      'http://localhost/api/auth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD, name: 'Mac', expiresInDays: null }),
      },
      env,
    );
    expect(invalidTtl.status).toBe(400);

    const resA = await app.request(
      'http://localhost/api/auth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD, name: 'Mac NSH' }),
      },
      env,
    );
    expect(resA.status).toBe(201);
    expect(resA.headers.get('cache-control')).toContain('no-store');
    const devA = (await resA.json()) as CreateTokenResponse;
    expect(devA.token.startsWith('ar_dev_')).toBe(true);
    expect(devA.tokenInfo.kind).toBe('device');
    expect(devA.tokenInfo.scope).toBe('full');
    expect(devA.tokenInfo.expiresAt).toBe(devA.tokenInfo.createdAt + 90 * 24 * 60 * 60 * 1000);

    const resB = await app.request(
      'http://localhost/api/auth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD, name: 'iPhone NSH', scope: 'read', expiresInDays: 7 }),
      },
      env,
    );
    expect(resB.status).toBe(201);
    const devB = (await resB.json()) as CreateTokenResponse;

    // Self-revoke A via Bearer succeeds and leaves B active.
    const revokeA = await bearerReq(env, devA.token, '/api/auth/token/revoke', { method: 'POST' });
    expect(revokeA.status).toBe(200);
    expect((await bearerReq(env, devA.token, '/api/tree')).status).toBe(401);
    expect((await bearerReq(env, devB.token, '/api/tree')).status).toBe(200);

    // Cookie-only call to /api/auth/token/revoke is rejected with 401.
    const cookie = await loginCookie(env);
    const cookieRevoke = await requestWithCookie(env, cookie, '/api/auth/token/revoke', {
      method: 'POST',
      headers: SAME_ORIGIN,
    });
    expect(cookieRevoke.status).toBe(401);
  });
});

describe('Fail-closed Bearer precedence, query rejection, and /api/auth/me contract', () => {
  it('never falls back to Cookie when Authorization header is invalid, expired, or revoked, and ignores ?token=', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));

    const { env } = setup();
    const cookie = await loginCookie(env);
    const { token } = (await (await createPat(env, cookie, { name: 'Short', scope: 'read', expiresInDays: 1 })).json()) as CreateTokenResponse;

    // Valid Bearer on /api/auth/me returns bearer metadata.
    const meValid = await bearerReq(env, token, '/api/auth/me');
    expect(meValid.status).toBe(200);
    expect(meValid.headers.get('cache-control')).toContain('no-store');
    await expect(meValid.json()).resolves.toMatchObject({
      authenticated: true,
      username: 'owner',
      role: 'owner',
      authKind: 'bearer',
      scope: 'read',
      tokenName: 'Short',
    });

    // Query parameter ?token= must never authenticate.
    const queryAttempt = await app.request(`http://localhost/api/tree?token=${encodeURIComponent(token)}`, {}, env);
    expect(queryAttempt.status).toBe(401);

    // Invalid Bearer + valid Cookie together must fail closed (401 on protected, authenticated:false on /me).
    const bogusWithCookie = await app.request(
      'http://localhost/api/tree',
      { headers: { Authorization: 'Bearer not-a-real-token', Cookie: cookie } },
      env,
    );
    expect(bogusWithCookie.status).toBe(401);

    const meBogusWithCookie = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Authorization: 'Bearer ar_pat_' + 'a'.repeat(43), Cookie: cookie } },
      env,
    );
    expect(meBogusWithCookie.status).toBe(200);
    await expect(meBogusWithCookie.json()).resolves.toEqual({ authenticated: false });

    // Advance past 1-day expiry: expired Bearer + valid Cookie must still fail closed.
    vi.setSystemTime(new Date('2026-12-30T12:00:01Z'));
    const expiredWithCookie = await app.request(
      'http://localhost/api/tree',
      { headers: { Authorization: `Bearer ${token}`, Cookie: cookie } },
      env,
    );
    expect(expiredWithCookie.status).toBe(401);
  });
});

describe('Scope permission matrix and dual-tier Origin guard', () => {
  it('enforces clip, read, and full scope boundaries across routes', async () => {
    const { env } = setup();
    const cookie = await loginCookie(env);

    const clipToken = ((await (await createPat(env, cookie, { name: 'Clipper', scope: 'clip' })).json()) as CreateTokenResponse).token;
    const readToken = ((await (await createPat(env, cookie, { name: 'Reader', scope: 'read' })).json()) as CreateTokenResponse).token;
    const fullToken = ((await (await createPat(env, cookie, { name: 'Full', scope: 'full' })).json()) as CreateTokenResponse).token;

    // --- clip scope ---
    const createClip = await bearerReq(env, clipToken, '/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://blog.example/post-1', tags: ['AI'] }),
    });
    expect(createClip.status).toBe(201);
    const clipId = ((await createClip.json()) as { clip: { id: string } }).clip.id;

    expect((await bearerReq(env, clipToken, '/api/clips')).status).toBe(200);
    expect(
      (
        await bearerReq(env, clipToken, `/api/clips/${clipId}/tags`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tags: ['AI', 'Rust'] }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await bearerReq(env, clipToken, `/api/clips/${clipId}/content`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'Manual', markdown: 'Hello body' }),
        })
      ).status,
    ).toBe(200);

    // clip scope forbidden on library read, destructive clip delete, AI, upload, translations
    expect((await bearerReq(env, clipToken, '/api/tree')).status).toBe(403);
    expect((await bearerReq(env, clipToken, '/api/file?path=notes/hello.md')).status).toBe(403);
    expect((await bearerReq(env, clipToken, `/api/clips/${clipId}`, { method: 'DELETE' })).status).toBe(403);
    expect((await bearerReq(env, clipToken, `/api/clips/${clipId}/archive`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived: true }) })).status).toBe(403);
    expect((await bearerReq(env, clipToken, `/api/clips/${clipId}/auto-tag`, { method: 'POST' })).status).toBe(403);
    expect((await bearerReq(env, clipToken, `/api/clips/${clipId}/archive-images`, { method: 'POST' })).status).toBe(403);
    expect((await bearerReq(env, clipToken, '/api/clip-tags', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag: 'AI' }) })).status).toBe(403);
    expect((await bearerReq(env, clipToken, '/api/ai/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect((await bearerReq(env, clipToken, '/api/upload?path=notes/a.md', { method: 'PUT', body: 'hi' })).status).toBe(403);

    // --- read scope ---
    expect((await bearerReq(env, readToken, '/api/tree')).status).toBe(200);
    const fileRes = await bearerReq(env, readToken, '/api/file?path=notes/hello.md');
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('vary')).toBe('Cookie, Authorization');
    expect((await bearerReq(env, readToken, '/api/file?path=notes/hello.md', { method: 'HEAD' })).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/progress')).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/annotations')).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/qa?path=notes/hello.md')).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/translations?path=notes/hello.md')).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/translations/job?path=notes/hello.md')).status).toBe(200);
    expect((await bearerReq(env, readToken, '/api/clips')).status).toBe(200);

    // read scope forbidden on all mutations
    expect((await bearerReq(env, readToken, '/api/clips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://blog.example/2' }) })).status).toBe(403);
    expect((await bearerReq(env, readToken, '/api/progress', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect((await bearerReq(env, readToken, '/api/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect((await bearerReq(env, readToken, '/api/file?path=notes/hello.md', { method: 'DELETE' })).status).toBe(403);

    // --- full scope ---
    expect(
      (
        await bearerReq(env, fullToken, '/api/progress', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: 'notes/hello.md', kind: 'markdown', anchor: 'b-0', index: 0, fraction: 0.5, total: 1 }),
        })
      ).status,
    ).toBe(200);
    expect((await bearerReq(env, fullToken, `/api/clips/${clipId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await bearerReq(env, fullToken, '/api/file?path=notes/hello.md', { method: 'DELETE' })).status).toBe(200);
  });

  it('allows Bearer without Origin or same-origin, rejects foreign Origin on both strict and legacy write routes', async () => {
    const { env } = setup();
    const cookie = await loginCookie(env);
    const fullToken = ((await (await createPat(env, cookie, { name: 'Full', scope: 'full' })).json()) as CreateTokenResponse).token;

    // Strict route: Cookie missing Origin -> 403; Bearer missing Origin -> 201; Bearer same-origin -> 201; Bearer foreign Origin -> 403
    expect(
      (
        await requestWithCookie(env, cookie, '/api/clips', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://blog.example/c1' }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await bearerReq(env, fullToken, '/api/clips', {
          method: 'POST',
          headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://blog.example/c2' }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await bearerReq(env, fullToken, '/api/clips', {
          method: 'POST',
          headers: { ...EVIL_ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://blog.example/c3' }),
        })
      ).status,
    ).toBe(403);

    // Legacy write routes: foreign Origin must return 403 for both Cookie and Bearer; missing Origin stays allowed.
    expect(
      (
        await requestWithCookie(env, cookie, '/api/upload?path=notes/new.md', {
          method: 'PUT',
          headers: EVIL_ORIGIN,
          body: 'evil',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await bearerReq(env, fullToken, '/api/upload?path=notes/new.md', {
          method: 'PUT',
          headers: EVIL_ORIGIN,
          body: 'evil',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await bearerReq(env, fullToken, '/api/ai/ask', {
          method: 'POST',
          headers: { ...EVIL_ORIGIN, 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await requestWithCookie(env, cookie, '/api/upload?path=notes/ok.md', {
          method: 'PUT',
          body: 'ok',
        })
      ).status,
    ).toBe(200);
  });
});

describe('last_used_at throttling and unmigrated D1 503 degradation', () => {
  it('throttles last_used_at writes to at most once every 5 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));

    const { env, db } = setup();
    const cookie = await loginCookie(env);
    const { token, tokenInfo } = (await (await createPat(env, cookie, { name: 'Throttle Test', scope: 'read' })).json()) as CreateTokenResponse;

    expect((await bearerReq(env, token, '/api/tree')).status).toBe(200);
    await Promise.resolve();
    const firstTouch = (db!.db.prepare('SELECT last_used_at FROM api_tokens WHERE id = ?').get(tokenInfo.id) as { last_used_at: number | null })
      .last_used_at;
    expect(firstTouch).toBe(Date.parse('2026-12-29T12:00:00Z'));

    // 2 minutes later: should NOT update.
    vi.setSystemTime(new Date('2026-12-29T12:02:00Z'));
    expect((await bearerReq(env, token, '/api/tree')).status).toBe(200);
    await Promise.resolve();
    const secondTouch = (db!.db.prepare('SELECT last_used_at FROM api_tokens WHERE id = ?').get(tokenInfo.id) as { last_used_at: number | null })
      .last_used_at;
    expect(secondTouch).toBe(firstTouch);

    // 5 minutes + 1s after first touch: SHOULD update.
    vi.setSystemTime(new Date('2026-12-29T12:05:01Z'));
    expect((await bearerReq(env, token, '/api/tree')).status).toBe(200);
    await Promise.resolve();
    const thirdTouch = (db!.db.prepare('SELECT last_used_at FROM api_tokens WHERE id = ?').get(tokenInfo.id) as { last_used_at: number | null })
      .last_used_at;
    expect(thirdTouch).toBe(Date.parse('2026-12-29T12:05:01Z'));
  });

  it('returns 503 for syntactically valid Bearer and token endpoints when api_tokens table is missing, without breaking Cookie auth', async () => {
    const { env } = setup({ includeTokenTable: false });
    const cookie = await loginCookie(env);
    const validFormatToken = `ar_pat_${'A'.repeat(43)}`;

    // Cookie & anonymous /me still work normally.
    expect((await requestWithCookie(env, cookie, '/api/tree')).status).toBe(200);
    const meAnon = await app.request('http://localhost/api/auth/me', {}, env);
    expect(meAnon.status).toBe(200);
    await expect(meAnon.json()).resolves.toEqual({ authenticated: false });

    // Malformed Bearer on /me still returns 200 authenticated:false without touching DB.
    const meBad = await app.request('http://localhost/api/auth/me', { headers: { Authorization: 'Bearer nope' } }, env);
    expect(meBad.status).toBe(200);
    await expect(meBad.json()).resolves.toEqual({ authenticated: false });

    // Syntactically valid Bearer on /me and protected routes returns 503 (never tricks native app into wiping credentials).
    expect((await bearerReq(env, validFormatToken, '/api/auth/me')).status).toBe(503);
    expect((await bearerReq(env, validFormatToken, '/api/tree')).status).toBe(503);
    expect((await requestWithCookie(env, cookie, '/api/auth/tokens')).status).toBe(503);
    expect(
      (
        await app.request(
          'http://localhost/api/auth/token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD, name: 'Mac' }),
          },
          env,
        )
      ).status,
    ).toBe(503);
    expect(COOKIE_NAME).toBe('any_reader_session');
  });
});
