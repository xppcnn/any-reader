import { describe, expect, it } from 'vitest';
import { app } from '../src/worker/index';

const makeEnv = () =>
  ({
    AUTH_USERNAME: 'owner',
    AUTH_PASSWORD: 'test-password',
  }) as unknown as Env;

describe('smoke', () => {
  it('GET /api/auth/me returns 200 with authenticated:false when no cookie', async () => {
    const res = await app.request('/api/auth/me', {}, makeEnv());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ authenticated: false });
  });
});
