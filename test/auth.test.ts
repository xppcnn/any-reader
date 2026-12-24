import { describe, expect, it } from 'vitest';
import { app } from '../src/worker/index';
import { readAuthConfig, signSession, verifySession, COOKIE_NAME } from '../src/worker/auth';

const BASE_ENV = {
  AUTH_USERNAME: 'owner',
  AUTH_PASSWORD: 'correct-horse-battery-staple',
  BUCKET: {} as R2Bucket,
} as unknown as Env;

function loginRequest(body: unknown, url = 'http://localhost/api/auth/login') {
  return app.request(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    BASE_ENV,
  );
}

async function loginCookie(): Promise<string> {
  const res = await loginRequest({ username: 'owner', password: 'correct-horse-battery-staple' });
  const header = res.headers.get('set-cookie') ?? '';
  return header.split(';')[0] ?? '';
}

describe('POST /api/auth/login', () => {
  it('issues an HttpOnly SameSite=Strict cookie valid for 7 days', async () => {
    const res = await loginRequest({ username: 'owner', password: 'correct-horse-battery-staple' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, username: 'owner' });
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^any_reader_session=v1\.\d+\.[A-Za-z0-9_-]+;/);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=604800');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toContain('Secure');
  });

  it('adds Secure on https requests', async () => {
    const res = await loginRequest(
      { username: 'owner', password: 'correct-horse-battery-staple' },
      'https://reader.example.com/api/auth/login',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie') ?? '').toContain('Secure');
  });

  it('omits Secure for private LAN HTTP origins used for phone testing', async () => {
    const body = { username: 'owner', password: 'correct-horse-battery-staple' };
    for (const url of [
      'http://192.168.1.20:5173/api/auth/login',
      'http://10.0.0.5:5173/api/auth/login',
      'http://172.20.10.2:5173/api/auth/login',
      'http://my-mac.local:5173/api/auth/login',
      'http://100.73.206.32:52470/api/auth/login',
    ]) {
      const res = await loginRequest(body, url);
      expect(res.status, url).toBe(200);
      expect(res.headers.get('set-cookie') ?? '', url).not.toContain('Secure');
    }
    const publicHttp = await loginRequest(body, 'http://reader.example.com/api/auth/login');
    expect(publicHttp.headers.get('set-cookie') ?? '').toContain('Secure');
    const nonTailscaleCgnat = await loginRequest(body, 'http://100.128.0.1:5173/api/auth/login');
    expect(nonTailscaleCgnat.headers.get('set-cookie') ?? '').toContain('Secure');
    const lanHttps = await loginRequest(body, 'https://192.168.1.20:5173/api/auth/login');
    expect(lanHttps.headers.get('set-cookie') ?? '').toContain('Secure');
  });

  it('returns the same 401 response for wrong username and wrong password', async () => {
    const wrongUser = await loginRequest({ username: 'nobody', password: 'correct-horse-battery-staple' });
    const wrongPass = await loginRequest({ username: 'owner', password: 'wrong-password' });
    const empty = await loginRequest({ username: '', password: '' });
    expect(wrongUser.status).toBe(401);
    expect(wrongPass.status).toBe(401);
    expect(empty.status).toBe(401);
    const bodyA = await wrongUser.json();
    const bodyB = await wrongPass.json();
    const bodyC = await empty.json();
    expect(bodyA).toEqual({ error: '用户名或密码错误' });
    expect(bodyB).toEqual(bodyA);
    expect(bodyC).toEqual(bodyA);
    expect(wrongUser.headers.get('set-cookie')).toBeNull();
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await loginRequest('not-json');
    expect(res.status).toBe(400);
  });

  it('returns 500 when credentials are not configured', async () => {
    const res = await app.request(
      'http://localhost/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: 'x' }),
      },
      { BUCKET: {} } as unknown as Env,
    );
    expect(res.status).toBe(500);
  });
});

describe('session verification', () => {
  it('verifies a freshly signed session and rejects tampering or expiry', async () => {
    const config = readAuthConfig(BASE_ENV);
    expect(config).not.toBeNull();
    if (!config) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const good = await signSession(nowSec + 60, config);
    expect(await verifySession(good, config)).toBe(true);
    const mid = Math.floor(good.length / 2);
    const tampered = good.slice(0, mid) + (good[mid] === 'A' ? 'B' : 'A') + good.slice(mid + 1);
    expect(await verifySession(tampered, config)).toBe(false);
    const expired = await signSession(nowSec - 1, config);
    expect(await verifySession(expired, config)).toBe(false);
    expect(await verifySession('v1.abc.def', config)).toBe(false);
    expect(await verifySession('', config)).toBe(false);
  });

  it('rejects a cookie signed with a different SESSION_SECRET', async () => {
    const configA = readAuthConfig(BASE_ENV);
    const configB = readAuthConfig({ ...BASE_ENV, SESSION_SECRET: 'another-secret-value' } as unknown as Env);
    if (!configA || !configB) throw new Error('config missing');
    const token = await signSession(Math.floor(Date.now() / 1000) + 60, configA);
    expect(await verifySession(token, configA)).toBe(true);
    expect(await verifySession(token, configB)).toBe(false);
  });
});

describe('GET /api/auth/me', () => {
  it('returns authenticated:false without or with an invalid cookie', async () => {
    const none = await app.request('http://localhost/api/auth/me', {}, BASE_ENV);
    expect(none.status).toBe(200);
    await expect(none.json()).resolves.toMatchObject({ authenticated: false });

    const bogus = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `${COOKIE_NAME}=v1.9999999999.bogus` } },
      BASE_ENV,
    );
    expect(bogus.status).toBe(200);
    await expect(bogus.json()).resolves.toMatchObject({ authenticated: false });
  });

  it('returns the owner identity for a valid session cookie', async () => {
    const cookie = await loginCookie();
    const res = await app.request('http://localhost/api/auth/me', { headers: { Cookie: cookie } }, BASE_ENV);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      authenticated: true,
      username: 'owner',
      role: 'owner',
      features: { ai: false, aiVision: false },
    });
  });

  it('returns authenticated:false for an expired session cookie', async () => {
    const config = readAuthConfig(BASE_ENV);
    if (!config) throw new Error('config missing');
    const expired = await signSession(Math.floor(Date.now() / 1000) - 10, config);
    const res = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `${COOKIE_NAME}=${expired}` } },
      BASE_ENV,
    );
    await expect(res.json()).resolves.toMatchObject({ authenticated: false });
  });

  it('renews session cookie via sliding window when less than half TTL remains', async () => {
    const config = readAuthConfig(BASE_ENV);
    if (!config) throw new Error('config missing');
    const nowSec = Math.floor(Date.now() / 1000);
    // Remaining < 3.5 days (e.g. 1 day left) -> should issue a fresh Set-Cookie on /api/auth/me and /api/tree
    const agingToken = await signSession(nowSec + 60 * 60 * 24, config);
    const resMe = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `${COOKIE_NAME}=${agingToken}` } },
      BASE_ENV,
    );
    expect(resMe.status).toBe(200);
    const renewedCookie = resMe.headers.get('set-cookie') ?? '';
    expect(renewedCookie).toContain(`${COOKIE_NAME}=v1.`);
    expect(renewedCookie).toContain('Max-Age=604800');

    // Fresh token (6 days left) -> should NOT needlessly re-issue Set-Cookie
    const freshToken = await signSession(nowSec + 60 * 60 * 24 * 6, config);
    const resFresh = await app.request(
      'http://localhost/api/auth/me',
      { headers: { Cookie: `${COOKIE_NAME}=${freshToken}` } },
      BASE_ENV,
    );
    expect(resFresh.status).toBe(200);
    expect(resFresh.headers.get('set-cookie')).toBeNull();
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the session cookie', async () => {
    const res = await app.request('http://localhost/api/auth/logout', { method: 'POST' }, BASE_ENV);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('any_reader_session=');
    expect(cookie).toContain('Max-Age=0');
    expect(cookie).toContain('HttpOnly');
  });
});
