import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_BODY_CHARS, resolveChatEndpoint, validateAskInput } from '../src/worker/ai';
import { FakeD1 } from './helpers/fake-d1';
import { FakeR2Bucket } from './helpers/fake-r2';
import { loginCookie, makeEnv, requestWithCookie } from './helpers/test-env';

const AI_ENV = {
  AI_BASE_URL: 'https://opencode.ai/inference/openai/v1/chat/completions',
  AI_MODEL: 'deepseek-v4.1-flash',
  AI_API_KEY: 'sk-test',
};

function askEnv(bucket?: FakeR2Bucket): Env {
  return { ...makeEnv(bucket, new FakeD1()), ...AI_ENV } as unknown as Env;
}

const SSE_BODY = [
  'data: {"choices":[{"delta":{"content":"你好"}}]}',
  '',
  'data: {"choices":[{"delta":{"content":"，世界"}}]}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n');

function mockUpstream(body = SSE_BODY, status = 200, contentType = 'text/event-stream') {
  const fn = vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': contentType } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveChatEndpoint', () => {
  it('accepts both a base URL and a full chat completions URL', () => {
    expect(resolveChatEndpoint('https://opencode.ai/inference/openai/v1/chat/completions')).toBe(
      'https://opencode.ai/inference/openai/v1/chat/completions',
    );
    expect(resolveChatEndpoint('https://opencode.ai/inference/openai/v1/')).toBe(
      'https://opencode.ai/inference/openai/v1/chat/completions',
    );
  });
});

describe('validateAskInput', () => {
  const base = { docPath: 'book/a.md', targetType: 'text', quote: '原文', question: '解释一下' };
  it('requires context/image by target type and caps history', () => {
    expect(validateAskInput(base).ok).toBe(true);
    expect(validateAskInput({ ...base, targetType: 'image' })).toEqual({ ok: false, error: '缺少图片' });
    expect(validateAskInput({ ...base, targetType: 'pdf_page' })).toEqual({ ok: false, error: '缺少 PDF 页图' });
    expect(validateAskInput({ ...base, targetType: 'mermaid' })).toEqual({ ok: false, error: '缺少 Mermaid 源码' });
    expect(validateAskInput({ ...base, quote: '', surroundingText: '' }).ok).toBe(false);
    expect(validateAskInput({ ...base, question: '  ' }).ok).toBe(false);
    expect(validateAskInput({ ...base, history: new Array(13).fill({ role: 'user', content: 'x' }) }).ok).toBe(false);
    expect(validateAskInput({ ...base, targetType: 'image', imageDataUrl: 'data:text/html;base64,PGgxPg==' }).ok).toBe(false);
    expect(validateAskInput({ ...base, targetType: 'image', imageDataUrl: 'data:image/png;base64,AAAA' }).ok).toBe(true);
    expect(validateAskInput({ ...base, docPath: '../x' }).ok).toBe(false);
  });
});

describe('POST /api/ai/ask', () => {
  it('requires auth, valid payload and configured AI', async () => {
    const body = { docPath: 'book/a.md', targetType: 'text', quote: '原文', question: '解释一下' };
    expect((await requestWithCookie(makeEnv(), '', '/api/ai/ask', { method: 'POST', body: JSON.stringify(body) })).status).toBe(401);

    const bucket = new FakeR2Bucket();
    const authed = askEnv(bucket);
    const cookie = await loginCookie(authed);
    const bad = await requestWithCookie(authed, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, docPath: '../x' }),
    });
    expect(bad.status).toBe(400);

    const unconfigured = makeEnv();
    const cookie2 = await loginCookie(unconfigured);
    const noAi = await requestWithCookie(unconfigured, cookie2, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(noAi.status).toBe(503);

    const tooBig = await requestWithCookie(authed, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(MAX_BODY_CHARS + 1),
    });
    expect(tooBig.status).toBe(413);
  });

  it('streams normalized SSE for a text question and sends context + history', async () => {
    const fn = mockUpstream();
    const env = askEnv();
    const cookie = await loginCookie(env);
    const res = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'book/a.md',
        targetType: 'text',
        quote: '把一次生成变成循环',
        surroundingText: '上下文段落',
        sectionTitle: 'Reflection 模式',
        question: '解释这段',
        history: [
          { role: 'user', content: '上一问' },
          { role: 'assistant', content: '上一答' },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    expect(text).toContain('data: {"delta":"你好"}');
    expect(text).toContain('data: {"delta":"，世界"}');
    expect(text).toContain('data: {"done":true}');

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(AI_ENV.AI_BASE_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    const payload = JSON.parse(String(init.body)) as { model: string; stream: boolean; messages: Array<{ role: string; content: unknown }> };
    expect(payload.model).toBe('deepseek-v4.1-flash');
    expect(payload.stream).toBe(true);
    expect(payload.messages[0]?.role).toBe('system');
    expect(String(payload.messages[0]?.content)).toContain('Reflection 模式');
    expect(String(payload.messages[0]?.content)).toContain('把一次生成变成循环');
    expect(payload.messages[1]).toEqual({ role: 'user', content: '上一问' });
    expect(payload.messages[2]).toEqual({ role: 'assistant', content: '上一答' });
    expect(payload.messages[3]).toEqual({ role: 'user', content: '解释这段' });
  });

  it('reads local R2 images into a data URI and rejects unsupported/oversized images', async () => {
    const fn = mockUpstream();
    const bucket = new FakeR2Bucket();
    bucket.put('book/images/loop.png', new Uint8Array([137, 80, 78, 71]));
    const env = askEnv(bucket);
    const cookie = await loginCookie(env);
    const res = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        docPath: 'book/a.md',
        targetType: 'image',
        imageKey: 'book/images/loop.png',
        quote: '示意图',
        surroundingText: '上下文',
        question: '讲讲这张图',
      }),
    });
    expect(res.status).toBe(200);
    await res.text();
    const payload = JSON.parse(String((fn.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    const user = payload.messages[payload.messages.length - 1];
    expect(Array.isArray(user?.content)).toBe(true);
    const parts = user?.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts[0]).toEqual({ type: 'text', text: '讲讲这张图' });
    expect(parts[1]?.image_url?.url).toBe('data:image/png;base64,iVBORw==');
    expect(bucket.getCalls).toBeGreaterThan(0);

    const svg = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'book/a.md', targetType: 'image', imageKey: 'book/images/x.svg', question: 'x' }),
    });
    expect(svg.status).toBe(415);

    const missing = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'book/a.md', targetType: 'image', imageKey: 'book/images/none.png', question: 'x' }),
    });
    expect(missing.status).toBe(404);

    bucket.put('book/images/big.png', new Uint8Array(4 * 1024 * 1024 + 1));
    const big = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docPath: 'book/a.md', targetType: 'image', imageKey: 'book/images/big.png', question: 'x' }),
    });
    expect(big.status).toBe(413);
  });

  it('handles upstream failures and non-stream JSON responses', async () => {
    const env = askEnv();
    const cookie = await loginCookie(env);
    const body = JSON.stringify({ docPath: 'book/a.md', targetType: 'text', quote: '原文', question: '问' });

    mockUpstream('{"error":"bad key"}', 401, 'application/json');
    const unauthorized = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    expect(unauthorized.status).toBe(502);
    await expect(unauthorized.json()).resolves.toEqual({ error: 'AI 服务鉴权失败，请检查 Worker Secret AI_API_KEY' });

    mockUpstream('{"choices":[{"message":{"content":"单次回复"}}]}', 200, 'application/json');
    const jsonReply = await requestWithCookie(env, cookie, '/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    expect(jsonReply.status).toBe(200);
    const text = await jsonReply.text();
    expect(text).toContain('data: {"delta":"单次回复"}');
    expect(text).toContain('data: {"done":true}');
  });

  it('exposes AI capability flags on /api/auth/me only when configured', async () => {
    const configured = askEnv();
    const cookie = await loginCookie(configured);
    const res = await requestWithCookie(configured, cookie, '/api/auth/me');
    await expect(res.json()).resolves.toMatchObject({ authenticated: true, features: { ai: true, aiVision: true } });

    const plain = makeEnv();
    const cookie2 = await loginCookie(plain);
    const res2 = await requestWithCookie(plain, cookie2, '/api/auth/me');
    await expect(res2.json()).resolves.toMatchObject({ authenticated: true, features: { ai: false, aiVision: false } });
  });
});
