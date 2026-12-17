import { app } from '../../src/worker/index';
import { FakeD1 } from './fake-d1';
import { FakeR2Bucket } from './fake-r2';

export const TEST_USERNAME = 'owner';
export const TEST_PASSWORD = 'test-password-123';

export function makeEnv(bucket?: FakeR2Bucket, db?: FakeD1): Env {
  return {
    AUTH_USERNAME: TEST_USERNAME,
    AUTH_PASSWORD: TEST_PASSWORD,
    BUCKET: (bucket ?? new FakeR2Bucket()) as unknown as R2Bucket,
    DB: (db ?? new FakeD1()) as unknown as D1Database,
  } as unknown as Env;
}

export async function loginCookie(env: Env): Promise<string> {
  const res = await app.request(
    'http://localhost/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: TEST_USERNAME, password: TEST_PASSWORD }),
    },
    env,
  );
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const header = res.headers.get('set-cookie') ?? '';
  const cookie = header.split(';')[0];
  if (!cookie) throw new Error('missing session cookie');
  return cookie;
}

export function requestWithCookie(env: Env, cookie: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Cookie', cookie);
  return Promise.resolve(app.request(`http://localhost${path}`, { ...init, headers }, env));
}
