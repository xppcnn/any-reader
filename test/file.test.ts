import { describe, expect, it } from 'vitest';
import { app } from '../src/worker/index';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';

function seed(): FakeR2Bucket {
  const bucket = new FakeR2Bucket();
  bucket.put('docs/hello.md', 'hello world', { etag: '"abc123"' });
  bucket.put('range.txt', '0123456789');
  bucket.put('img/diagram.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  bucket.put('img/pic.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  bucket.put('data.json', '{"ok":true}');
  bucket.put('blob.unknown', 'binary');
  bucket.put('中文 目录/图 1 (100%).txt', '你好');
  return bucket;
}

async function setup() {
  const env = makeEnv(seed());
  const cookie = await loginCookie(env);
  return { env, cookie };
}

describe('GET /api/file', () => {
  it('rejects unauthenticated requests', async () => {
    const env = makeEnv(seed());
    const res = await app.request('http://localhost/api/file?path=docs/hello.md', {}, env);
    expect(res.status).toBe(401);
  });

  it('streams a full file with cache, etag and security headers', async () => {
    const { env, cookie } = await setup();
    const res = await requestWithCookie(env, cookie, '/api/file?path=docs/hello.md');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hello world');
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('etag')).toBe('"abc123"');
    expect(res.headers.get('cache-control')).toBe('private, max-age=60');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-length')).toBe('11');
    expect(res.headers.get('content-range')).toBeNull();
  });

  it('serves unicode, space and percent-containing file names', async () => {
    const { env, cookie } = await setup();
    const res = await requestWithCookie(
      env,
      cookie,
      `/api/file?path=${encodeURIComponent('中文 目录/图 1 (100%).txt')}`,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('你好');
  });

  it('handles byte range variants with 206 and Content-Range', async () => {
    const { env, cookie } = await setup();
    const cases: Array<{ range: string; body: string; contentRange: string; length: string }> = [
      { range: 'bytes=0-4', body: '01234', contentRange: 'bytes 0-4/10', length: '5' },
      { range: 'bytes=6-', body: '6789', contentRange: 'bytes 6-9/10', length: '4' },
      { range: 'bytes=-4', body: '6789', contentRange: 'bytes 6-9/10', length: '4' },
      { range: 'bytes=8-999', body: '89', contentRange: 'bytes 8-9/10', length: '2' },
      { range: 'bytes=5-5', body: '5', contentRange: 'bytes 5-5/10', length: '1' },
      { range: 'bytes=-999', body: '0123456789', contentRange: 'bytes 0-9/10', length: '10' },
    ];
    for (const item of cases) {
      const res = await requestWithCookie(env, cookie, '/api/file?path=range.txt', {
        headers: { Range: item.range },
      });
      expect(res.status, item.range).toBe(206);
      expect(await res.text(), item.range).toBe(item.body);
      expect(res.headers.get('content-range'), item.range).toBe(item.contentRange);
      expect(res.headers.get('content-length'), item.range).toBe(item.length);
      expect(res.headers.get('accept-ranges'), item.range).toBe('bytes');
      expect(res.headers.get('etag'), item.range).toBeTruthy();
    }
  });

  it('returns 416 for invalid or unsatisfiable ranges with Content-Range: bytes */size', async () => {
    const { env, cookie } = await setup();
    for (const range of ['bytes=10-', 'bytes=5-2', 'bytes=-0', 'items=0-4', 'bytes=0-1,3-4', 'bytes=abc-def']) {
      const res = await requestWithCookie(env, cookie, '/api/file?path=range.txt', {
        headers: { Range: range },
      });
      expect(res.status, range).toBe(416);
      expect(res.headers.get('content-range'), range).toBe('bytes */10');
    }
  });

  it('returns 404 for a missing file', async () => {
    const { env, cookie } = await setup();
    const res = await requestWithCookie(env, cookie, '/api/file?path=missing.md');
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({ error: expect.any(String) });
  });

  it('returns 400 for missing or invalid paths', async () => {
    const { env, cookie } = await setup();
    for (const query of ['', '?path=', '?path=../secret', '?path=a//b', '?path=/abs.md', '?path=..%2Fsecret', '?path=a%5Cb']) {
      const res = await requestWithCookie(env, cookie, `/api/file${query}`);
      expect(res.status, query).toBe(400);
    }
  });

  it('adds a CSP sandbox header only for SVG files', async () => {
    const { env, cookie } = await setup();
    const svg = await requestWithCookie(env, cookie, '/api/file?path=img/diagram.svg');
    expect(svg.status).toBe(200);
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(svg.headers.get('content-security-policy')).toBe('sandbox');

    const png = await requestWithCookie(env, cookie, '/api/file?path=img/pic.png');
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(png.headers.get('content-security-policy')).toBeNull();
  });

  it('sandboxes HTML and XML files so they cannot script the app origin', async () => {
    const bucket = seed();
    bucket.put('page.html', '<script>alert(1)</script>');
    bucket.put('page.htm', '<script>alert(1)</script>');
    bucket.put('feed.xml', '<root/>');
    const env = makeEnv(bucket);
    const cookie = await loginCookie(env);
    const cases: Array<[string, string]> = [
      ['page.html', 'text/html; charset=utf-8'],
      ['page.htm', 'text/html; charset=utf-8'],
      ['feed.xml', 'application/xml; charset=utf-8'],
    ];
    for (const [path, contentType] of cases) {
      const res = await requestWithCookie(env, cookie, `/api/file?path=${encodeURIComponent(path)}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toBe(contentType);
      expect(res.headers.get('content-security-policy'), path).toBe('sandbox');
    }
    const md = await requestWithCookie(env, cookie, '/api/file?path=docs/hello.md');
    expect(md.headers.get('content-security-policy')).toBeNull();
  });

  it('falls back to octet-stream for unknown extensions and infers json', async () => {
    const { env, cookie } = await setup();
    const unknown = await requestWithCookie(env, cookie, '/api/file?path=blob.unknown');
    expect(unknown.headers.get('content-type')).toBe('application/octet-stream');
    const json = await requestWithCookie(env, cookie, '/api/file?path=data.json');
    expect(json.headers.get('content-type')).toBe('application/json; charset=utf-8');
  });
});
