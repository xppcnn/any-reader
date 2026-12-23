// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClipRecord } from '../src/shared/clips';
import { ClipPanel } from '../src/client/components/ClipPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('ClipPanel clipboard paste & archive-images UI', () => {
  it('pastes WeChat share text from clipboard into URL input and triggers POST /api/clips/:id/archive-images', async () => {
    const clip: ClipRecord = {
      id: 'clip-abc-12345678',
      sourceUrl: 'https://mp.weixin.qq.com/s/demo123',
      title: '深入理解边缘计算',
      status: 'ready',
      filePath: '剪藏/2026-12-22-深入理解边缘计算-12345678.md',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      error: '',
      warnings: [],
      images: [
        { source: 'https://mmbiz.qpic.cn/mmbiz_png/1/0', ref: 'clip-img-1', status: 'linked', key: '', error: '' },
        { source: 'https://mmbiz.qpic.cn/mmbiz_png/2/0', ref: 'clip-img-2', status: 'linked', key: '', error: '' },
      ],
      archivedAt: null,
    };

    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const u = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url: u, method });
        if (u === '/api/clips' && method === 'GET') {
          return new Response(JSON.stringify({ clips: [clip] }), { status: 200 });
        }
        if (u === `/api/clips/${clip.id}/archive-images` && method === 'POST') {
          return new Response(JSON.stringify({ clip: { ...clip, status: 'queued' } }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        readText: vi.fn(async () => '分享文章「Cloudflare Workers」https://mp.weixin.qq.com/s/demo123?chksm=abc&scene=1'),
        writeText: vi.fn(async () => undefined),
      },
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(ClipPanel, {
          urls: [],
          onOpenFile: vi.fn(),
          onClose: vi.fn(),
          onUnauthorized: vi.fn(),
        }),
      );
    });

    expect(host.querySelector('.clip-source-tag')?.textContent).toBe('公众号');

    // Click clipboard paste button
    const pasteBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('粘贴剪贴板'),
    )!;
    await act(async () => {
      pasteBtn.click();
    });
    const input = host.querySelector<HTMLInputElement>('#clip-url-input')!;
    expect(input.value).toBe('https://mp.weixin.qq.com/s/demo123');
    // Keep iOS/Android password managers from treating the URL box as a credential field.
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('url');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.closest('form')?.getAttribute('autocomplete')).toBe('off');

    // Click manual archive-images button
    const archiveBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('转存配图到 R2 (2)'),
    )!;
    expect(archiveBtn).toBeTruthy();
    await act(async () => {
      archiveBtn.click();
    });

    expect(calls).toContainEqual({ url: `/api/clips/${clip.id}/archive-images`, method: 'POST' });
  });
});
