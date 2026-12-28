// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClipRecord } from '../src/shared/clips';
import { Bookshelf } from '../src/client/components/Bookshelf';
import { ClipPanel } from '../src/client/components/ClipPanel';
import { ClipsLibraryView } from '../src/client/components/ClipsLibraryView';
import { SidebarTree } from '../src/client/components/SidebarTree';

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

describe('ClipsLibraryView tag filtering, inline tag editing, and AI auto-tagging', () => {
  it('filters by tag on server, adds a tag inline, triggers single AI auto-tag, and runs batch AI auto-tag', async () => {
    const clipA: ClipRecord = {
      id: 'clip-a-12345678',
      sourceUrl: 'https://blog.example/agent',
      title: 'Agent 记忆系统架构',
      status: 'ready',
      filePath: '剪藏/2026-12-28-Agent-12345678.md',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      error: '',
      warnings: [],
      images: [],
      archivedAt: null,
      tags: ['AI'],
    };
    const clipB: ClipRecord = {
      id: 'clip-b-87654321',
      sourceUrl: 'https://blog.example/rust',
      title: 'Rust 异步运行时',
      status: 'ready',
      filePath: '剪藏/2026-12-28-Rust-87654321.md',
      createdAt: Date.now() - 1000,
      updatedAt: Date.now() - 1000,
      error: '',
      warnings: [],
      images: [],
      archivedAt: null,
      tags: [],
    };

    const requests: Array<{ url: string; method: string; body?: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const u = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ url: u, method, body });

        if (u.startsWith('/api/clips') && method === 'GET') {
          const parsed = new URL(`http://localhost${u}`);
          const tagFilter = parsed.searchParams.getAll('tag');
          const untagged = parsed.searchParams.get('untagged') === '1';
          const list = untagged
            ? [clipB]
            : tagFilter.length > 0
              ? [clipA].filter((c) => tagFilter.every((t) => (c.tags ?? []).includes(t)))
              : [clipA, clipB];
          return new Response(
            JSON.stringify({
              clips: list,
              counts: { active: 2, archived: 0, untagged: 1, untaggedReady: 1 },
              tags: [{ name: 'AI', count: 1 }],
              hasMore: false,
            }),
            { status: 200 },
          );
        }
        if (u === `/api/clips/${clipA.id}/tags` && method === 'PUT') {
          clipA.tags = (body as { tags: string[] }).tags;
          return new Response(JSON.stringify({ clip: clipA }), { status: 200 });
        }
        if (u === `/api/clips/${clipB.id}/auto-tag` && method === 'POST') {
          clipB.tags = ['Rust'];
          return new Response(JSON.stringify({ clip: clipB, addedTags: ['Rust'] }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const onOpenFile = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(ClipsLibraryView, {
          aiEnabled: true,
          onOpenFile,
          onUnauthorized: vi.fn(),
        }),
      );
    });

    expect(host.querySelectorAll('.clip-card')).toHaveLength(2);
    expect(host.textContent).toContain('AI 补标未分类 (1)');

    // Click tag "AI" in left rail -> triggers server-side ?tag=AI request
    const aiRailBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.clips-tag-nav-item')).find((b) =>
      b.textContent?.includes('AI'),
    )!;
    await act(async () => {
      aiRailBtn.click();
    });
    expect(requests.some((r) => r.method === 'GET' && r.url.includes('tag=AI'))).toBe(true);
    expect(host.querySelectorAll('.clip-card')).toHaveLength(1);

    // Clicking title passes clipContext { tag: 'AI' } to onOpenFile
    const titleBtn = host.querySelector<HTMLButtonElement>('.clip-card-title.is-link')!;
    await act(async () => {
      titleBtn.click();
    });
    expect(onOpenFile).toHaveBeenCalledWith(clipA.filePath, expect.objectContaining({ tag: 'AI' }));

    // Add tag inline via "+ 标签" popover
    const addBtn = host.querySelector<HTMLButtonElement>('.clip-card .clip-tag-add-btn')!;
    await act(async () => {
      addBtn.click();
    });
    const tagInput = host.querySelector<HTMLInputElement>('.clip-tag-popover-input')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(tagInput, '架构');
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(requests).toContainEqual({
      url: `/api/clips/${clipA.id}/tags`,
      method: 'PUT',
      body: { tags: ['AI', '架构'] },
    });

    // Run batch AI auto-tag for untagged ready clips
    const batchBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('AI 补标未分类'),
    )!;
    await act(async () => {
      batchBtn.click();
    });
    expect(requests.some((r) => r.url === `/api/clips/${clipB.id}/auto-tag` && r.method === 'POST')).toBe(true);
  });
});

describe('SidebarTree clip tag collection mode', () => {
  it('renders readable clip titles filtered by clipTag and emits siblings for ChapterNav', async () => {
    const c1: ClipRecord = {
      id: 'c1-11111111',
      sourceUrl: 'https://blog.example/1',
      title: '第一篇 AI 剪藏',
      status: 'ready',
      filePath: '剪藏/2026-12-28-first-11111111.md',
      createdAt: 200,
      updatedAt: 200,
      error: '',
      warnings: [],
      images: [],
      archivedAt: null,
      tags: ['AI'],
    };
    const c2: ClipRecord = {
      id: 'c2-22222222',
      sourceUrl: 'https://blog.example/2',
      title: '第二篇 AI 剪藏',
      status: 'ready',
      filePath: '剪藏/2026-12-27-second-22222222.md',
      createdAt: 100,
      updatedAt: 100,
      error: '',
      warnings: [],
      images: [],
      archivedAt: null,
      tags: ['AI'],
    };

    const fetchedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        fetchedUrls.push(u);
        return new Response(
          JSON.stringify({
            clips: [c1, c2],
            tags: [{ name: 'AI', count: 2 }],
            hasMore: false,
          }),
          { status: 200 },
        );
      }),
    );

    const onClipSiblingsChange = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(SidebarTree, {
          activePath: c1.filePath,
          onSelectFile: vi.fn(),
          clipContext: { tag: 'AI' },
          onChangeClipContext: vi.fn(),
          onClipSiblingsChange,
        }),
      );
    });

    expect(fetchedUrls[0]).toContain('/api/clips?');
    expect(fetchedUrls[0]).toContain('tag=AI');
    expect(fetchedUrls[0]).toContain('hasFile=1');
    expect(host.textContent).toContain('第一篇 AI 剪藏');
    expect(host.textContent).toContain('第二篇 AI 剪藏');
    expect(onClipSiblingsChange).toHaveBeenCalledWith([
      { name: '第一篇 AI 剪藏', path: c1.filePath },
      { name: '第二篇 AI 剪藏', path: c2.filePath },
    ]);
  });
});

describe('Review regression checks: Bookshelf virtual clips card, popstate tag sync, and Escape scoping', () => {
  it('pins virtual 剪藏库 card on Bookshelf when D1 has clips even if R2 has no 剪藏/ folder, and matches search', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.startsWith('/api/tree')) {
          return new Response(
            JSON.stringify({
              prefix: '',
              folders: [{ name: 'Rust 指南', path: 'Rust 指南/' }],
              files: [],
              truncated: false,
            }),
            { status: 200 },
          );
        }
        if (u.startsWith('/api/progress')) {
          return new Response(JSON.stringify({ entries: [] }), { status: 200 });
        }
        if (u.startsWith('/api/clips')) {
          return new Response(
            JSON.stringify({
              clips: [],
              counts: { active: 3, archived: 0, untagged: 1, untaggedReady: 1 },
              tags: [{ name: 'AI', count: 2 }],
              hasMore: false,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const onOpenClipsLibrary = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(Bookshelf, {
          onOpenFile: vi.fn(),
          onOpenClipsLibrary,
          onUnauthorized: vi.fn(),
        }),
      );
    });

    const cards = Array.from(host.querySelectorAll<HTMLElement>('.book-card .book-name')).map((el) => el.textContent?.trim());
    expect(cards[0]).toBe('剪藏库');
    expect(host.querySelector('button[aria-label="删除 剪藏"]')).toBeNull();
    expect(host.querySelector('button[aria-label="删除 剪藏库"]')).toBeNull();

    // Searching "剪藏库" keeps the entry card visible
    const searchInput = host.querySelector<HTMLInputElement>('.shelf-search')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(searchInput, '剪藏库');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.book-card')).toHaveLength(1);
    expect(host.textContent).toContain('3 篇待读 · 1 个标签');
  });

  it('syncs ClipsLibraryView when initialTags prop changes and keeps Escape in tag popover from closing ClipPanel', async () => {
    const clip: ClipRecord = {
      id: 'clip-esc-12345678',
      sourceUrl: 'https://blog.example/esc',
      title: 'Esc 测试文章',
      status: 'ready',
      filePath: '剪藏/2026-12-28-esc-12345678.md',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      error: '',
      warnings: [],
      images: [],
      archivedAt: null,
      tags: ['AI'],
    };

    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        fetched.push(u);
        return new Response(
          JSON.stringify({
            clips: [clip],
            counts: { active: 1, archived: 0, untagged: 0, untaggedReady: 0 },
            tags: [{ name: 'AI', count: 1 }],
            hasMore: false,
          }),
          { status: 200 },
        );
      }),
    );

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        createElement(ClipsLibraryView, {
          initialTags: ['AI'],
          onOpenFile: vi.fn(),
          onUnauthorized: vi.fn(),
        }),
      );
    });
    expect(host.textContent).toContain('#AI');

    // Simulate browser Back/Forward changing initialTags prop to []
    await act(async () => {
      root!.render(
        createElement(ClipsLibraryView, {
          initialTags: [],
          onOpenFile: vi.fn(),
          onUnauthorized: vi.fn(),
        }),
      );
    });
    expect(host.querySelector('.clips-active-banner')).toBeNull();

    // Pressing Escape inside ClipTagEditor popover inside ClipPanel must NOT call onClose
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        createElement(ClipPanel, {
          urls: [],
          onOpenFile: vi.fn(),
          onClose,
          onUnauthorized: vi.fn(),
        }),
      );
    });
    const addBtn = host.querySelector<HTMLButtonElement>('.clip-card .clip-tag-add-btn')!;
    await act(async () => {
      addBtn.click();
    });
    const popInput = host.querySelector<HTMLInputElement>('.clip-tag-popover-input')!;
    expect(popInput).not.toBeNull();
    await act(async () => {
      popInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('.clip-tag-popover')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
