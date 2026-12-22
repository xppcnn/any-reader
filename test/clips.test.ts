// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { applyImageDefinitions, extractSharedUrls, imageWarning, normalizeClipUrl, prepareImageRefs, safeClipTitle } from '../src/shared/clips';
import { extractArticle } from '../src/worker/clips/extract';
import { saveClipImages } from '../src/worker/clips/images';
import { allowedHosts, checkedTarget } from '../src/worker/clips/policy';

describe('clip URLs', () => {
  it('canonicalizes tracking parameters, hash and order but keeps meaningful queries', () => {
    expect(normalizeClipUrl('HTTPS://Example.com:443/post/?utm_source=x&b=2&a=1#part'))
      .toBe('https://example.com/post?a=1&b=2');
    expect(normalizeClipUrl('http://example.com/a?page=2')).toBe('http://example.com/a?page=2');
  });
  it('rejects non-web URLs and embedded credentials', () => {
    for (const value of ['javascript:alert(1)', 'file:///etc/passwd', 'https://user:pw@example.com', '']) {
      expect(normalizeClipUrl(value)).toBeNull();
    }
  });
  it('finds Android shared links in text and title, removing duplicates', () => {
    const params = new URLSearchParams({ text: '推荐 https://example.com/a?utm_source=x，另外 https://example.com/b', title: 'https://example.com/a' });
    expect(extractSharedUrls(params)).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(extractSharedUrls(new URLSearchParams('url=https%3A%2F%2Fexample.com%2Fa&text=https%3A%2F%2Fexample.com%2Fa'))).toEqual(['https://example.com/a']);
  });
  it('keeps image refs stable while definitions move to the tail', () => {
    const prep = prepareImageRefs('正文 ![logo](https://cdn.example/a.png) 和 ![重复](https://cdn.example/a.png)\n\n结尾', 'https://example.com/');
    expect(prep.images).toHaveLength(1);
    expect(prep.markdown).toContain('![logo][clip-img-1]');
    expect(prep.markdown).not.toContain('[clip-img-1]: <https://');
    expect(prep.markdown).toContain('[clip-img-1]: <data:image/gif;base64,');
    expect(prep.markdown).toContain('[查看原图](<https://cdn.example/a.png>)');
    const saved = [{ ...prep.images[0], status: 'saved' as const, key: '剪藏/.assets/id/001.png' }];
    const rewritten = applyImageDefinitions(prep.markdown, saved);
    expect(rewritten.split('[clip-img-1]:')[0]).toBe(prep.markdown.split('[clip-img-1]:')[0]);
    expect(rewritten).toContain('[clip-img-1]: <.assets/id/001.png>');
    expect(rewritten).not.toContain('查看原图');
    expect(rewritten).not.toContain('data:image');
    expect(imageWarning(saved)).toBe('');
  });
  it('stores an allowed PNG and rejects disallowed/HTML images', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const puts: string[] = [];
    const env = { BUCKET: { put: async (key: string) => { puts.push(key); } } } as unknown as Env;
    vi.stubGlobal('fetch', async (url: URL | string) => String(url).includes('good')
      ? new Response(png, { headers: { 'content-type': 'image/png' } })
      : new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    const images = [{ source: 'https://cdn.example/good', ref: 'clip-img-1', status: 'pending' as const, key: '', error: '' },
      { source: 'https://other.example/bad', ref: 'clip-img-2', status: 'pending' as const, key: '', error: '' },
      { source: 'https://cdn.example/html', ref: 'clip-img-3', status: 'pending' as const, key: '', error: '' }];
    const result = await saveClipImages(env, 'clip-1', images, 'cdn.example');
    expect(result.map((x) => x.status)).toEqual(['saved', 'failed', 'failed']);
    expect(puts).toEqual(['剪藏/.assets/clip-1/001.png']);
    vi.unstubAllGlobals();
  });
  it('produces safe, bounded file titles', () => {
    expect(safeClipTitle('../a/b:c*?')).toBe('.. a b c');
    expect(safeClipTitle('')).toBe('未命名剪藏');
    expect(safeClipTitle('a'.repeat(100))).toHaveLength(64);
  });
});

const article = '<!doctype html><html><head><title>Example article</title></head><body><nav>Site navigation noise</nav><article><h1>Example article</h1><p>' + 'This is a substantial paragraph about reading and writing on the web. '.repeat(5) + '</p><pre><code class="language-js">const answer = 42;</code></pre></article></body></html>';

describe('outbound allowlist policy', () => {
  const hosts = allowedHosts('go.dev, cdn.example, 127.0.0.1, localhost, *.example.org, foo..bar');
  it('accepts only valid exact hosts from configuration', () => {
    expect([...hosts]).toEqual(['go.dev', 'cdn.example']);
    expect(checkedTarget('https://go.dev/blog/a', undefined, hosts).hostname).toBe('go.dev');
  });
  it.each([
    'http://go.dev/a', 'https://go.dev:8443/a', 'https://user:pw@go.dev/a',
    'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a',
    'https://sub.go.dev/a', 'https://go.dev.evil.example/a', 'https://cdn.example./a',
  ])('refuses %s before fetch', (url) => {
    expect(() => checkedTarget(url, undefined, hosts)).toThrow();
  });
  it('checks relative redirects against the same exact-host policy', () => {
    expect(checkedTarget('/next', new URL('https://go.dev/a'), hosts).href).toBe('https://go.dev/next');
    expect(() => checkedTarget('https://sub.go.dev/x', new URL('https://go.dev/a'), hosts)).toThrow('允许列表');
  });
});

describe('article extraction', () => {
  it('extracts readable Markdown without browser globals', async () => {
    const result = await extractArticle(article, 'https://example.com/post');
    expect(result.title).toContain('Example article');
    expect(result.markdown).toContain('substantial paragraph');
    expect(result.markdown).toContain('const answer = 42');
  });
  it('rejects verification pages and strips active content', async () => {
    await expect(extractArticle('<title>Attention Required! | Cloudflare</title>', 'https://example.com')).rejects.toThrow('验证');
    const result = await extractArticle(article.replace('const answer = 42;', '<script>alert(1)</script>' + 'word '.repeat(20)), 'https://example.com');
    expect(result.markdown).not.toContain('<script');
    expect(result.markdown).not.toContain('alert(1)');
  });
  it('declares the PWA share target', () => {
    const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
    expect(manifest.share_target.method).toBe('GET');
    expect(manifest.share_target.params).toMatchObject({ url: 'url', text: 'text', title: 'title' });
  });
});
