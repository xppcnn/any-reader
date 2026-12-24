// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findSiblingDocs, parentPrefixOf } from '../src/client/navigation';
import { ChapterNav } from '../src/client/components/ChapterNav';
import { ImageActions } from '../src/client/components/ImageActions';
import { PdfNavPanel } from '../src/client/components/PdfNavPanel';
import { SettingsPanel } from '../src/client/components/SettingsPanel';
import { TopBar } from '../src/client/components/TopBar';
import { resolvePdfOutline } from '../src/client/pdf/outline';
import { ImageViewer } from '../src/client/viewers/ImageViewer';
import { MdViewer } from '../src/client/viewers/MdViewer';
import { PlainTextViewer } from '../src/client/viewers/PlainTextViewer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('Chapter prev/next navigation', () => {
  it('computes parentPrefixOf and finds prev/next readable siblings while skipping companion images', () => {
    expect(parentPrefixOf('README.md')).toBe('');
    expect(parentPrefixOf('rust/ch2.md')).toBe('rust/');
    expect(parentPrefixOf('book/part1/02.md')).toBe('book/part1/');

    const files = [
      { name: 'ch1.md', path: 'rust/ch1.md' },
      { name: 'diagram.png', path: 'rust/diagram.png' },
      { name: 'ch2.md', path: 'rust/ch2.md' },
      { name: 'ownership.svg', path: 'rust/ownership.svg' },
      { name: 'ch3.pdf', path: 'rust/ch3.pdf' },
    ];
    expect(findSiblingDocs('rust/ch2.md', files)).toEqual({
      prev: { name: 'ch1.md', path: 'rust/ch1.md' },
      next: { name: 'ch3.pdf', path: 'rust/ch3.pdf' },
    });
    expect(findSiblingDocs('rust/ch1.md', files).prev).toBeNull();
    expect(findSiblingDocs('rust/ch3.pdf', files).next).toBeNull();
    // Image files step between sibling images
    expect(findSiblingDocs('rust/diagram.png', files)).toEqual({
      prev: null,
      next: { name: 'ownership.svg', path: 'rust/ownership.svg' },
    });
  });

  it('renders ChapterNav buttons and triggers onSelect', () => {
    const onSelect = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(ChapterNav, {
          prev: { name: '01-引言.md', path: 'book/01-引言.md' },
          next: { name: '03-架构.md', path: 'book/03-架构.md' },
          onSelect,
        }),
      );
    });

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent).toContain('上一篇');
    expect(buttons[0]?.textContent).toContain('01-引言');
    expect(buttons[1]?.textContent).toContain('下一篇');
    expect(buttons[1]?.textContent).toContain('03-架构');

    act(() => {
      buttons[0]!.click();
      buttons[1]!.click();
    });
    expect(onSelect).toHaveBeenNthCalledWith(1, 'book/01-引言.md');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'book/03-架构.md');
  });
});

describe('PDF outline resolution and PdfNavPanel', () => {
  it('resolves nested PDF outlines from named and ref destinations into 1-based page numbers', async () => {
    const fakePdf = {
      getOutline: vi.fn(async () => [
        {
          title: 'Chapter 1',
          dest: 'ch1-dest',
          items: [
            { title: '1.1 Intro', dest: [{ num: 2, gen: 0 }, { name: 'XYZ' }], items: [] },
            { title: 'Broken Link', dest: 'missing', items: [] },
          ],
        },
        { title: 'Chapter 2', dest: [{ num: 10, gen: 0 }], items: [] },
      ]),
      getDestination: vi.fn(async (name: string) => (name === 'ch1-dest' ? [{ num: 1, gen: 0 }] : null)),
      getPageIndex: vi.fn(async (ref: unknown) => {
        const num = (ref as { num?: number } | null)?.num;
        if (num === 1) return 0;
        if (num === 2) return 2;
        if (num === 10) return 9;
        throw new Error('not found');
      }),
    };

    const outline = await resolvePdfOutline(fakePdf);
    expect(outline).toEqual([
      { id: 'outline-0', title: 'Chapter 1', page: 1, level: 0 },
      { id: 'outline-1', title: '1.1 Intro', page: 3, level: 1 },
      { id: 'outline-2', title: 'Chapter 2', page: 10, level: 0 },
    ]);
  });

  it('shows outline/page tabs in PdfNavPanel, highlights active section, and jumps on click', () => {
    const onSelect = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(PdfNavPanel, {
          total: 12,
          current: 4,
          outline: [
            { id: 'o0', title: '第一章', page: 1, level: 0 },
            { id: 'o1', title: '1.1 架构', page: 3, level: 1 },
            { id: 'o2', title: '第二章', page: 8, level: 0 },
          ],
          onSelect,
        }),
      );
    });

    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent)).toEqual(['目录', '页码']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');

    // Page 4 sits under 1.1 架构 (page 3)
    const activeOutline = host.querySelector<HTMLButtonElement>('.pdf-outline-list button.active');
    expect(activeOutline?.textContent).toContain('1.1 架构');

    const ch2Btn = Array.from(host.querySelectorAll<HTMLButtonElement>('.pdf-outline-list button')).find((b) =>
      b.textContent?.includes('第二章'),
    )!;
    act(() => ch2Btn.click());
    expect(onSelect).toHaveBeenCalledWith(8);

    // Switch to 页码 tab
    act(() => tabs[1]!.click());
    expect(host.querySelectorAll('.pdf-nav-list button')).toHaveLength(12);
  });
});

describe('ImageActions lightbox UX', () => {
  it('opens lightbox on single click, supports +/-/0 zoom and Escape close, and includes collect action', () => {
    const onCollect = vi.fn();
    const article = document.createElement('div');
    article.className = 'md-content';
    article.innerHTML = '<p data-block-id="block-1"><img src="/api/file?path=book/a.png" data-r2-key="book/a.png" alt="架构图" /></p>';
    document.body.appendChild(article);

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(ImageActions, {
          annotations: [],
          onCollect,
          aiEnabled: true,
          onAsk: vi.fn(),
          onToast: vi.fn(),
          onError: vi.fn(),
        }),
      );
    });

    const img = article.querySelector('img')!;
    act(() => {
      img.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const dialog = host.querySelector('[role="dialog"][aria-label="看大图"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('.image-lightbox-zoom')?.textContent).toBe('100%');
    expect(dialog?.querySelector('button[aria-label="收藏此图"]')).not.toBeNull();

    // Keyboard zoom in (+) and reset (0)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    });
    expect(dialog?.querySelector('.image-lightbox-zoom')?.textContent).toBe('125%');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }));
    });
    expect(dialog?.querySelector('.image-lightbox-zoom')?.textContent).toBe('100%');

    // Escape closes lightbox
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('[role="dialog"][aria-label="看大图"]')).toBeNull();
  });
});

describe('PlainTextViewer & ImageViewer', () => {
  it('defaults .txt to word-wrap, toggles line numbers without altering code textContent, and provides download/copy', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(createElement(PlainTextViewer, { docPath: 'notes/story.txt', content: '第一行\n第二行\n第三行' }));
    });

    const pre = host.querySelector<HTMLPreElement>('pre.plain-code')!;
    expect(pre.classList.contains('is-wrap')).toBe(true);
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('/api/file?path=notes%2Fstory.txt');
    expect(host.querySelector('button[aria-label="复制全文"]')).not.toBeNull();

    // Switch off wrap and enable line numbers -> gutter renders 3 numbers, pre.textContent stays exact
    const wrapBtn = host.querySelector<HTMLButtonElement>('button[aria-label="自动换行"]')!;
    act(() => wrapBtn.click());
    expect(pre.classList.contains('is-wrap')).toBe(false);

    const lineBtn = host.querySelector<HTMLButtonElement>('button[aria-label="显示行号"]')!;
    act(() => lineBtn.click());
    expect(host.querySelectorAll('.plain-gutter li')).toHaveLength(3);
    expect(pre.textContent).toBe('第一行\n第二行\n第三行');
  });

  it('renders standalone ImageViewer with zoom and download controls', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(createElement(ImageViewer, { docPath: 'assets/图 1.png' }));
    });

    const img = host.querySelector<HTMLImageElement>('img');
    expect(img?.getAttribute('src')).toBe('/api/file?path=assets%2F%E5%9B%BE%201.png');
    expect(host.querySelector('.image-viewer-zoom')?.textContent).toBe('100%');
    act(() => {
      host.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!.click();
    });
    expect(host.querySelector('.image-viewer-zoom')?.textContent).toBe('125%');
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('/api/file?path=assets%2F%E5%9B%BE%201.png');
  });
});

describe('MdViewer metadata and copyCode reliability', () => {
  it('shows reading time even without frontmatter and renders frontmatter.title when body lacks h1', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(MdViewer, {
          docPath: 'notes/plain.md',
          content: '这是一段没有 frontmatter 的普通正文内容。',
          theme: 'light',
          onOpenDoc: vi.fn(),
        }),
      );
    });
    expect(host.querySelector('.doc-meta')?.textContent).toContain('分钟');

    act(() => {
      root!.render(
        createElement(MdViewer, {
          docPath: 'notes/fm.md',
          content: '---\ntitle: 独立标题\n---\n\n正文没有一级标题。',
          theme: 'light',
          onOpenDoc: vi.fn(),
        }),
      );
    });
    expect(host.querySelector('h1.doc-fm-title')?.textContent).toBe('独立标题');
  });
});

describe('TopBar & SettingsPanel polish', () => {
  it('hides TOC button when showTocButton is false and provides a mobile back-to-shelf button', () => {
    const onOpenShelf = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(TopBar, {
          mode: 'reader',
          docPath: 'notes/code.ts',
          fontSize: 'md',
          tocOpen: false,
          showTocButton: false,
          onToggleSidebar: vi.fn(),
          onChangeFontSize: vi.fn(),
          onToggleToc: vi.fn(),
          onOpenSettings: vi.fn(),
          onOpenShelf,
          onOpenBook: vi.fn(),
        }),
      );
    });

    expect(host.querySelector('button[aria-label="切换大纲"]')).toBeNull();
    const backBtn = host.querySelector<HTMLButtonElement>('button[aria-label="返回书架"]');
    expect(backBtn).not.toBeNull();
    act(() => backBtn!.click());
    expect(onOpenShelf).toHaveBeenCalledTimes(1);
  });

  it('supports system theme, xl font size, reading width options, and close button in SettingsPanel', () => {
    const onChangeTheme = vi.fn();
    const onChangeFontSize = vi.fn();
    const onChangeReadingWidth = vi.fn();
    const onClose = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        createElement(SettingsPanel, {
          open: true,
          theme: 'system',
          fontSize: 'xl',
          readingWidth: 'wide',
          username: 'owner',
          onChangeTheme,
          onChangeFontSize,
          onChangeReadingWidth,
          onLogout: vi.fn(),
          onClose,
        }),
      );
    });

    const systemBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '跟随系统');
    const xlBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '特大');
    const narrowBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '紧凑');
    const closeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="关闭设置"]');

    expect(systemBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(xlBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(narrowBtn).not.toBeNull();
    expect(closeBtn).not.toBeNull();

    act(() => {
      narrowBtn!.click();
      closeBtn!.click();
    });
    expect(onChangeReadingWidth).toHaveBeenCalledWith('narrow');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
