// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { applyImageDefinitions, detectClipSourceKind, extractFirstUrlFromText, extractSharedUrls, imageWarning, normalizeClipTag, normalizeClipTagList, normalizeClipUrl, prepareImageRefs, safeClipTitle } from '../src/shared/clips';
import { extractArticle } from '../src/worker/clips/extract';
import { saveClipImages } from '../src/worker/clips/images';
import { allowedHosts, assertPublicHostname, checkedTarget, isPrivateOrReservedIp, parseClipPolicy, PermanentClipError } from '../src/worker/clips/policy';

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
  it('preserves balanced trailing parentheses in Wikipedia-style URLs while stripping unmatched outer parens', () => {
    const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)';
    expect(extractFirstUrlFromText(`参考 ${wiki}。`)).toBe(wiki);
    expect(extractFirstUrlFromText(`(见 ${wiki})`)).toBe(wiki);
    expect(extractSharedUrls(new URLSearchParams({ text: `(${wiki})` }))).toEqual([wiki]);
    expect(extractFirstUrlFromText('(https://example.com/a)')).toBe('https://example.com/a');
  });
  it('normalizes WeChat and X URLs cleanly and detects source kinds', () => {
    expect(
      normalizeClipUrl('https://mp.weixin.qq.com/s?__biz=MzA1&mid=100&idx=1&sn=abc&chksm=xyz&mpshare=1&scene=1&srcid=01&poc_token=tok#rd'),
    ).toBe('https://mp.weixin.qq.com/s?__biz=MzA1&idx=1&mid=100&sn=abc');
    expect(normalizeClipUrl('https://mobile.twitter.com/Jack/status/20?s=20&t=abc&ref_src=twsrc'))
      .toBe('https://x.com/Jack/status/20');
    expect(normalizeClipUrl('https://www.x.com/cloudflare/article/123456789?s=46'))
      .toBe('https://x.com/cloudflare/article/123456789');
    expect(detectClipSourceKind('https://x.com/jack/status/20')).toBe('x');
    expect(detectClipSourceKind('https://mp.weixin.qq.com/s/abcdef')).toBe('wechat');
    expect(detectClipSourceKind('https://overreacted.io/a')).toBe('web');
  });
  it('keeps linked image URLs directly by default, upgrades http mmbiz, and supports pending/saved transitions', () => {
    const prep = prepareImageRefs(
      '正文 ![logo](https://cdn.example/a.png) 和 ![wx](http://mmbiz.qpic.cn/mmbiz_png/abc/0) 和 ![rel](/img/b.png)\n\n结尾',
      'https://blog.example/post/1',
    );
    expect(prep.images).toHaveLength(3);
    expect(prep.images.map((i) => i.status)).toEqual(['linked', 'linked', 'linked']);
    expect(prep.images[1]!.source).toBe('https://mmbiz.qpic.cn/mmbiz_png/abc/0');
    expect(prep.images[2]!.source).toBe('https://blog.example/img/b.png');
    expect(prep.markdown).toContain('[clip-img-1]: <https://cdn.example/a.png>');
    expect(prep.markdown).not.toContain('查看原图');
    expect(imageWarning(prep.images)).toBe('');

    // When manually archiving, pending/failed images still avoid pinging external hosts until saved
    const pending = prep.images.map((img) => ({ ...img, status: 'pending' as const }));
    const pendingMd = applyImageDefinitions(prep.markdown, pending);
    expect(pendingMd).toContain('[clip-img-1]: <data:image/gif;base64,');
    expect(pendingMd).toContain('[查看原图](<https://cdn.example/a.png>)');

    const saved = prep.images.map((img, i) => ({ ...img, status: 'saved' as const, key: `剪藏/.assets/id/00${i + 1}.png` }));
    const rewritten = applyImageDefinitions(pendingMd, saved);
    expect(rewritten.split('[clip-img-1]:')[0]).toBe(prep.markdown.split('[clip-img-1]:')[0]);
    expect(rewritten).toContain('[clip-img-1]: <.assets/id/001.png>');
    expect(rewritten).not.toContain('查看原图');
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

  it('normalizes clip tags, preserves tech slashes, reuses existing casing, and caps at 5', () => {
    expect(normalizeClipTag('  ##AI  ')).toBe('AI');
    expect(normalizeClipTag('CI/CD')).toBe('CI/CD');
    expect(normalizeClipTag('  系统   架构  ')).toBe('系统 架构');
    expect(normalizeClipTag('')).toBeNull();
    expect(normalizeClipTag('###')).toBeNull();
    expect(normalizeClipTag('a\nb')).toBeNull();
    expect(normalizeClipTag('a'.repeat(25))).toBeNull();

    expect(
      normalizeClipTagList(['  ai ', '前端', '#AI', 'CI/CD', '产品', '架构', '第六个被截断'], ['AI', '后端']),
    ).toEqual(['AI', '前端', 'CI/CD', '产品', '架构']);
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
  it('supports 3-mode policy (deny / public / allowlist) and rejects private/reserved IPs via DoH', async () => {
    expect(parseClipPolicy('')).toEqual({ mode: 'deny', hosts: new Set() });
    expect(parseClipPolicy('*')).toEqual({ mode: 'public', hosts: new Set() });
    expect(parseClipPolicy('go.dev, x.com')).toEqual({ mode: 'allowlist', hosts: new Set(['go.dev', 'x.com']) });

    const pub = parseClipPolicy('*');
    expect(checkedTarget('https://overreacted.io/post', undefined, pub).hostname).toBe('overreacted.io');
    expect(() => checkedTarget('https://printer.local/a', undefined, pub)).toThrow(PermanentClipError);
    expect(() => checkedTarget('https://internal.corp.internal/a', undefined, pub)).toThrow(PermanentClipError);

    for (const bad of ['0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.5', '224.0.0.1', '::1', '::', 'fc00::1', 'fe80::1', 'fec0::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:0:127.0.0.1', '64:ff9b:1::127.0.0.1', '2002:7f00:1::', '2001::1', '2001:db8::1']) {
      expect(isPrivateOrReservedIp(bad), bad).toBe(true);
    }
    for (const ok of ['1.1.1.1', '8.8.8.8', '104.18.28.7', '2606:4700::1111']) {
      expect(isPrivateOrReservedIp(ok), ok).toBe(false);
    }

    // DoH primary succeeds & caches per hostname
    const cache = new Map<string, boolean>();
    let calls = 0;
    const publicFetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '104.18.28.7' }] }));
    };
    await assertPublicHostname('blog.example', cache, publicFetch as typeof fetch);
    await assertPublicHostname('blog.example', cache, publicFetch as typeof fetch);
    expect(calls).toBe(2); // A + AAAA once, then cached

    // If A succeeds but AAAA fails on both resolvers, MUST fail closed (never cache or allow!)
    const partialCache = new Map<string, boolean>();
    const partialDohFail = async (input: string | URL) => {
      if (String(input).includes('type=A&') || String(input).endsWith('type=A')) {
        return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '104.18.28.7' }] }));
      }
      return new Response('', { status: 503 });
    };
    await expect(assertPublicHostname('half-fail.example', partialCache, partialDohFail as typeof fetch)).rejects.toThrow('解析');
    expect(partialCache.has('half-fail.example')).toBe(false);

    // DoH falls back to dns.google when cloudflare-dns.com fails
    const seenUrls: string[] = [];
    const fallbackFetch = async (input: string | URL) => {
      const u = String(input);
      seenUrls.push(u);
      if (u.includes('cloudflare-dns.com')) return new Response('', { status: 503 });
      return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] }));
    };
    await assertPublicHostname('fallback.example', new Map(), fallbackFetch as typeof fetch);
    expect(seenUrls.some((u) => u.includes('dns.google'))).toBe(true);

    // Private IP returned by DoH -> PermanentClipError
    const privFetch = async () => new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '127.0.0.1' }] }));
    await expect(assertPublicHostname('rebind.example', new Map(), privFetch as typeof fetch)).rejects.toThrow(PermanentClipError);

    // Both DoH resolvers fail -> fail-closed
    const failFetch = async () => new Response('', { status: 500 });
    await expect(assertPublicHostname('down.example', new Map(), failFetch as typeof fetch)).rejects.toThrow('解析');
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
