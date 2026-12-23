// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractArticle, fetchArticle } from '../src/worker/clips/extract';
import { PermanentClipError } from '../src/worker/clips/policy';
import { fetchXClip, parseXUrl } from '../src/worker/clips/x';

afterEach(() => {
  vi.unstubAllGlobals();
});

const WECHAT_HTML = `<!doctype html><html><head>
  <title>微信公众平台</title>
  <meta property="og:title" content="深入理解 Cloudflare 边缘架构" />
</head><body>
  <div class="rich_media_area_primary">
    <h1 id="activity-name">  深入理解 Cloudflare 边缘架构  </h1>
    <a id="js_name">架构随笔</a>
    <div id="js_content" style="visibility: hidden; opacity: 0;">
      <p>这是一篇通过 SSR 返回的公众号长文，包含完整的正文内容和原图说明，用于测试微信正文提取效果。</p>
      <p>第二段介绍无 Referer 图片直出与按需转存到 R2 的设计细节，避免浪费存储空间和子请求额度。</p>
      <p><img data-src="http://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png" alt="架构图" /></p>
    </div>
    <div id="js_tags">底部噪声与推荐阅读</div>
  </div>
</body></html>`;

describe('WeChat Official Account extraction', () => {
  it('unlocks hidden #js_content, extracts title/author, and upgrades http mmbiz images to https linked refs', async () => {
    const res = await extractArticle(WECHAT_HTML, 'https://mp.weixin.qq.com/s/test123');
    expect(res.title).toBe('深入理解 Cloudflare 边缘架构');
    expect(res.markdown).toContain('架构随笔');
    expect(res.markdown).toContain('无 Referer 图片直出');
    expect(res.markdown).not.toContain('底部噪声与推荐阅读');
    expect(res.images).toHaveLength(1);
    expect(res.images[0]).toMatchObject({
      source: 'https://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png',
      status: 'linked',
    });
  });

  it('throws PermanentClipError on WeChat verification or deleted pages', async () => {
    await expect(
      extractArticle('<html><head><title>微信公众平台</title></head><body><div>当前环境异常，完成验证后即可继续访问 wappoc_appmsgcaptcha</div></body></html>', 'https://mp.weixin.qq.com/s/captcha'),
    ).rejects.toThrow(PermanentClipError);

    await expect(
      extractArticle('<html><head><title>该内容已被发布者删除</title></head><body>该内容已被发布者删除</body></html>', 'https://mp.weixin.qq.com/s/deleted'),
    ).rejects.toThrow(PermanentClipError);
  });

  it('does not false-positive on valid WeChat articles mentioning block phrases or containing script templates', async () => {
    const htmlWithMention = `<!doctype html><html><head><title>排查微信环境异常问题</title>
      <script>var msg = "wappoc_appmsgcaptcha 该内容已被发布者删除";</script></head><body>
      <h1 id="activity-name">排查微信环境异常问题</h1><a id="js_name">工程笔记</a>
      <div id="js_content" style="visibility:hidden;"><p>${'本文分析爬虫遇到环境异常或该公众号已迁移提示时的工程排查思路与解决方案。'.repeat(4)}</p></div>
      </body></html>`;
    const res = await extractArticle(htmlWithMention, 'https://mp.weixin.qq.com/s/valid-mention');
    expect(res.title).toBe('排查微信环境异常问题');
    expect(res.markdown).toContain('工程排查思路');
  });
});

describe('WeChat page size limit', () => {
  it('extracts multi-MB WeChat pages by stripping inline scripts before parsing, keeping the 3 MB cap elsewhere', async () => {
    const inlineScript = `<script>var a="${'x'.repeat(4 * 1024 * 1024)}";</script>`;
    const page = `<!doctype html><html><head><title>微信公众平台</title>${inlineScript}</head><body>
      <h1 id="activity-name">短推文</h1><a id="js_name">测试号</a>
      <div id="js_content"><p>${'这是一篇正文很短但页面内联脚本超过四个兆的公众号文章，用于验证不会误报页面超过大小限制。'.repeat(3)}</p></div>
    </body></html>`;
    expect(Buffer.byteLength(page)).toBeGreaterThan(3 * 1024 * 1024);
    const mockFetch = (body: string) =>
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.includes('cloudflare-dns.com')) {
          return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] }), { status: 200 });
        }
        return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      });

    vi.stubGlobal('fetch', mockFetch(page));
    const res = await fetchArticle('https://mp.weixin.qq.com/s/big-script-short-post', '*');
    expect(res.title).toBe('短推文');
    expect(res.markdown).toContain('正文很短');

    const hugeOther = `<!doctype html><html><head><title>Big</title></head><body><article>${'x'.repeat(3 * 1024 * 1024 + 10)}</article></body></html>`;
    vi.stubGlobal('fetch', mockFetch(hugeOther));
    await expect(fetchArticle('https://indie.example/huge', '*')).rejects.toThrow('页面超过大小限制');
  });
});

describe('X (x.com / twitter.com) extraction', () => {
  it('parses standard status, /i/status, and article URLs', () => {
    expect(parseXUrl('https://x.com/dan_abramov/status/1234567890')).toEqual({ screenName: 'dan_abramov', statusId: '1234567890' });
    expect(parseXUrl('https://x.com/i/web/status/987654321')).toEqual({ screenName: 'i', statusId: '987654321' });
    expect(parseXUrl('https://x.com/cloudflare/article/555666')).toEqual({ screenName: 'cloudflare', statusId: '555666' });
    expect(parseXUrl('https://x.com/home')).toBeNull();
  });

  it('renders FxTwitter Note Tweet with photos, quote, and upward self-thread in chronological order', async () => {
    const tweets: Record<string, unknown> = {
      '3': {
        code: 200,
        tweet: {
          id: '3',
          text: '3/3 Final takeaway on Workers isolates.',
          author: { name: 'Jane Dev', screen_name: 'janedev' },
          created_timestamp: 1700000300,
          replying_to: 'janedev',
          replying_to_status: '2',
          media: { photos: [{ url: 'https://pbs.twimg.com/media/final.jpg', altText: 'chart' }] },
          quote: {
            id: '99',
            text: 'Quoted insight from someone else.',
            author: { name: 'Bob', screen_name: 'bob' },
          },
        },
      },
      '2': {
        code: 200,
        tweet: {
          id: '2',
          text: '2/3 Second post in the self-thread.',
          author: { name: 'Jane Dev', screen_name: 'janedev' },
          created_timestamp: 1700000200,
          replying_to: 'janedev',
          replying_to_status: '1',
        },
      },
      '1': {
        code: 200,
        tweet: {
          id: '1',
          text: '1/3 Opening post of the thread.',
          author: { name: 'Jane Dev', screen_name: 'janedev' },
          created_timestamp: 1700000100,
          replying_to: 'otheruser',
          replying_to_status: '0', // different author -> stop walking!
        },
      },
    };

    const fetchMock = vi.fn(async (input: string | URL) => {
      const m = /status\/(\d+)$/.exec(String(input));
      const payload = m ? tweets[m[1]!] : null;
      return payload ? new Response(JSON.stringify(payload), { status: 200 }) : new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const clip = await fetchXClip('https://x.com/janedev/status/3');
    expect(fetchMock).toHaveBeenCalledTimes(3); // did NOT fetch tweet '0' from otheruser
    expect(clip.title).toContain('@janedev');
    expect(clip.markdown.indexOf('1/3 Opening')).toBeLessThan(clip.markdown.indexOf('2/3 Second'));
    expect(clip.markdown.indexOf('2/3 Second')).toBeLessThan(clip.markdown.indexOf('3/3 Final'));
    expect(clip.markdown).toContain('Quoted insight from someone else.');
    expect(clip.images).toHaveLength(1);
    expect(clip.images[0]).toMatchObject({ source: 'https://pbs.twimg.com/media/final.jpg', status: 'linked' });
  });

  it('extracts X Article structured blocks and falls back to VxTwitter when FxTwitter returns 503', async () => {
    // 1) X Article via FxTwitter
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            code: 200,
            tweet: {
              id: '500',
              text: '',
              author: { name: 'Edge Team', screen_name: 'edgeteam' },
              created_timestamp: 1700000500,
              article: {
                title: 'Deep Dive into V8 Isolates',
                cover_media: { media_info: { original_img_url: 'https://pbs.twimg.com/media/cover.png' } },
                content: {
                  blocks: [
                    { type: 'header-two', text: 'Architecture' },
                    { type: 'unstyled', text: 'Isolates run lightweight sandboxes without OS containers.' },
                    { type: 'blockquote', text: 'Keep startup under 5ms.' },
                    { type: 'unordered-list-item', text: 'Fast cold starts' },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    );
    const articleClip = await fetchXClip('https://x.com/edgeteam/status/500');
    expect(articleClip.title).toBe('Deep Dive into V8 Isolates');
    expect(articleClip.markdown).toContain('## Architecture');
    expect(articleClip.markdown).toContain('> Keep startup under 5ms.');
    expect(articleClip.markdown).toContain('- Fast cold starts');
    expect(articleClip.images[0]?.source).toBe('https://pbs.twimg.com/media/cover.png');

    // 2) Fallback to VxTwitter when FxTwitter fails with 503
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        seen.push(u);
        if (u.includes('api.fxtwitter.com')) return new Response('down', { status: 503 });
        return new Response(
          JSON.stringify({
            tweetID: '777',
            user_name: 'Fallback User',
            user_screen_name: 'fbuser',
            date_epoch: 1700000777,
            text: 'Recovered cleanly via VxTwitter fallback API.',
            mediaURLs: ['https://pbs.twimg.com/media/vx.jpg'],
          }),
          { status: 200 },
        );
      }),
    );
    const fbClip = await fetchXClip('https://x.com/fbuser/status/777');
    expect(seen.some((u) => u.includes('api.vxtwitter.com'))).toBe(true);
    expect(fbClip.markdown).toContain('Recovered cleanly via VxTwitter fallback API.');
    expect(fbClip.images[0]?.source).toBe('https://pbs.twimg.com/media/vx.jpg');

    // 3) 404 private/missing tweet -> PermanentClipError
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 404, message: 'NOT_FOUND' }), { status: 404 })));
    await expect(fetchXClip('https://x.com/nobody/status/999')).rejects.toThrow(PermanentClipError);

    // 4) Proxy-level WAF 403 HTML from FxTwitter falls back to VxTwitter instead of failing permanently,
    // and array-shaped entityMap + empty-block article fallback to tweet.text work cleanly.
    const wafSeen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        wafSeen.push(u);
        if (u.includes('api.fxtwitter.com')) return new Response('<html>Cloudflare 403</html>', { status: 403 });
        return new Response(
          JSON.stringify({
            tweetID: '888',
            user_name: 'Alice',
            user_screen_name: 'alice',
            text: 'Fallback body text when VxTwitter article has only a title.',
            article: { title: 'Short Article Title' },
          }),
          { status: 200 },
        );
      }),
    );
    const wafClip = await fetchXClip('https://x.com/alice/status/888');
    expect(wafSeen.some((u) => u.includes('api.vxtwitter.com'))).toBe(true);
    expect(wafClip.markdown).toContain('Fallback body text when VxTwitter article has only a title.');

    // 5) Array-shaped entityMap with singular mediaId
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            code: 200,
            tweet: {
              id: '501',
              author: { name: 'Edge', screen_name: 'edge' },
              article: {
                title: 'Array EntityMap Article',
                media_entities: { m9: { media_info: { original_img_url: 'https://pbs.twimg.com/media/arr.png' } } },
                content: {
                  blocks: [
                    { type: 'unstyled', text: 'Intro text.' },
                    { type: 'atomic', text: ' ', entityRanges: [{ key: 7, offset: 0, length: 1 }] },
                  ],
                  entityMap: [{ key: '7', value: { type: 'MEDIA', data: { mediaId: 'm9' } } }],
                },
              },
            },
          }),
          { status: 200 },
        ),
      ),
    );
    const arrClip = await fetchXClip('https://x.com/edge/status/501');
    expect(arrClip.images.map((i) => i.source)).toContain('https://pbs.twimg.com/media/arr.png');
  });

  it('respects explicit CLIP_ALLOWED_HOSTS gating for x.com without needing proxy hostnames listed', async () => {
    await expect(fetchArticle('https://x.com/jack/status/20', 'claude.dev')).rejects.toThrow(PermanentClipError);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            code: 200,
            tweet: { id: '20', text: 'just setting up my twttr', author: { name: 'jack', screen_name: 'jack' }, created_timestamp: 1142974214 },
          }),
          { status: 200 },
        ),
      ),
    );
    const allowed = await fetchArticle('https://x.com/jack/status/20', 'x.com');
    expect(allowed.markdown).toContain('just setting up my twttr');
  });
});

describe('enhanced general blog extraction', () => {
  it('resolves relative & picture images and uses browser User-Agent + DoH check in public mode', async () => {
    const seenHeaders: Array<Headers> = [];
    const blogHtml = `<!doctype html><html><head><title>Indie Blog Post</title></head><body><article>
      <h1>Indie Blog Post</h1>
      <p>${'Detailed engineering notes on distributed caching and edge runtimes. '.repeat(4)}</p>
      <picture><source srcset="/assets/hero.webp 2x, /assets/hero-1x.webp 1x" /><img src="/assets/fallback.png" alt="hero" /></picture>
    </article></body></html>`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.includes('cloudflare-dns.com')) {
          return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] }), { status: 200 });
        }
        seenHeaders.push(new Headers(init?.headers));
        return new Response(blogHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }),
    );

    const res = await fetchArticle('https://indie.example/posts/edge', '*');
    expect(seenHeaders[0]?.get('user-agent')).toContain('Mozilla/5.0');
    expect(res.images.length).toBeGreaterThanOrEqual(1);
    expect(res.images[0]!.source).toMatch(/^https:\/\/indie\.example\/assets\//);
    expect(res.images[0]!.status).toBe('linked');
  });
});
