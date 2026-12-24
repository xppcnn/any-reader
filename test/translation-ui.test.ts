// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../src/client/components/TopBar';
import { TocPanel } from '../src/client/components/TocPanel';
import { TranslationBar } from '../src/client/components/TranslationBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function mount(node: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  document.body.innerHTML = '';
});

describe('TranslationBar & TopBar translate controls', () => {
  it('renders 3-state mode toggle, live progress status, and wires mode/retranslate/close callbacks', () => {
    const onChangeMode = vi.fn();
    const onRetranslate = vi.fn();
    const onClose = vi.fn();
    const host = mount(
      createElement(TranslationBar, {
        mode: 'bilingual',
        stats: { total: 10, done: 4, loading: 2, failed: 0, busy: true, cacheLoaded: true, error: null },
        onChangeMode,
        onRetranslate,
        onClose,
      }),
    );

    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.tr-bar-seg button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['原文', '双语', '仅译文']);
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.tr-bar-status')?.textContent).toBe('翻译中 4/10');

    const retranslateBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重新翻译本篇"]')!;
    expect(retranslateBtn.disabled).toBe(true);

    act(() => {
      buttons[2]!.click();
      buttons[0]!.click();
      host.querySelector<HTMLButtonElement>('button[aria-label="关闭中英对照"]')!.click();
    });
    expect(onChangeMode).toHaveBeenNthCalledWith(1, 'translated');
    expect(onChangeMode).toHaveBeenNthCalledWith(2, 'original');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows translate button in reader TopBar only when enabled and reflects translateOpen state', () => {
    const onToggleTranslate = vi.fn();
    const host = mount(
      createElement(TopBar, {
        mode: 'reader',
        docPath: 'clips/blog.md',
        fontSize: 'md',
        tocOpen: false,
        onToggleSidebar: vi.fn(),
        onChangeFontSize: vi.fn(),
        onToggleToc: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenShelf: vi.fn(),
        onOpenBook: vi.fn(),
        translateOpen: true,
        onToggleTranslate,
      }),
    );

    const btn = host.querySelector<HTMLButtonElement>('button[aria-label="中英对照翻译"]');
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('aria-pressed')).toBe('true');
    act(() => btn!.click());
    expect(onToggleTranslate).toHaveBeenCalledTimes(1);

    act(() => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    const hiddenHost = mount(
      createElement(TopBar, {
        mode: 'reader',
        docPath: 'books/paper.pdf',
        fontSize: 'md',
        tocOpen: false,
        onToggleSidebar: vi.fn(),
        onChangeFontSize: vi.fn(),
        onToggleToc: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenShelf: vi.fn(),
        onOpenBook: vi.fn(),
      }),
    );
    expect(hiddenHost.querySelector('button[aria-label="中英对照翻译"]')).toBeNull();
  });

  it('surfaces stats.error in TranslationBar even when failed count is 0 (e.g. retranslate DELETE failure)', () => {
    const host = mount(
      createElement(TranslationBar, {
        mode: 'bilingual',
        stats: { total: 4, done: 4, loading: 0, failed: 0, busy: false, cacheLoaded: true, error: '清空缓存失败' },
        onChangeMode: vi.fn(),
        onRetranslate: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    const status = host.querySelector('.tr-bar-status');
    expect(status?.textContent).toBe('清空缓存失败');
    expect(status?.classList.contains('is-warn')).toBe(true);
  });

  it('renders background translation start/cancel controls, disables retranslate while active, and shows failed status', () => {
    const onStartBackground = vi.fn();
    const onCancelBackground = vi.fn();

    // Idle with remaining segments -> shows 后台全篇 button
    const idleHost = mount(
      createElement(TranslationBar, {
        mode: 'bilingual',
        stats: { total: 10, done: 3, loading: 0, failed: 0, busy: false, cacheLoaded: true, error: null },
        onChangeMode: vi.fn(),
        onRetranslate: vi.fn(),
        onStartBackground,
        onCancelBackground,
        onClose: vi.fn(),
      }),
    );
    const startBtn = idleHost.querySelector<HTMLButtonElement>('button[aria-label="后台翻全篇"]');
    expect(startBtn).not.toBeNull();
    expect(startBtn?.textContent).toContain('后台全篇');
    act(() => startBtn!.click());
    expect(onStartBackground).toHaveBeenCalledTimes(1);

    // Active running job -> shows 取消后台, progress text, and disables 重新翻译
    act(() => {
      root!.render(
        createElement(TranslationBar, {
          mode: 'bilingual',
          stats: {
            total: 10,
            done: 4,
            loading: 0,
            failed: 0,
            busy: false,
            cacheLoaded: true,
            error: null,
            backgroundJob: {
              id: 'job-1',
              docPath: 'a.md',
              targetLang: 'zh',
              status: 'running',
              totalCount: 7,
              doneCount: 1,
              failedCount: 0,
              error: '',
              createdAt: 1,
              updatedAt: 2,
            },
          },
          onChangeMode: vi.fn(),
          onRetranslate: vi.fn(),
          onStartBackground,
          onCancelBackground,
          onClose: vi.fn(),
        }),
      );
    });
    expect(idleHost.querySelector('.tr-bar-status')?.textContent).toBe('后台翻译中 4/10');
    expect(idleHost.querySelector<HTMLButtonElement>('button[aria-label="重新翻译本篇"]')?.disabled).toBe(true);
    const cancelBtn = idleHost.querySelector<HTMLButtonElement>('button[aria-label="取消后台翻译"]');
    expect(cancelBtn).not.toBeNull();
    act(() => cancelBtn!.click());
    expect(onCancelBackground).toHaveBeenCalledTimes(1);

    // Failed job with remaining segments -> shows warn status and restores 后台全篇 button
    act(() => {
      root!.render(
        createElement(TranslationBar, {
          mode: 'bilingual',
          stats: {
            total: 10,
            done: 4,
            loading: 0,
            failed: 0,
            busy: false,
            cacheLoaded: true,
            error: null,
            backgroundJob: {
              id: 'job-1',
              docPath: 'a.md',
              targetLang: 'zh',
              status: 'failed',
              totalCount: 7,
              doneCount: 1,
              failedCount: 0,
              error: 'AI 翻译请求过于频繁，请稍后重试',
              createdAt: 1,
              updatedAt: 2,
            },
          },
          onChangeMode: vi.fn(),
          onRetranslate: vi.fn(),
          onStartBackground,
          onCancelBackground,
          onClose: vi.fn(),
        }),
      );
    });
    const warnStatus = idleHost.querySelector('.tr-bar-status');
    expect(warnStatus?.textContent).toContain('后台中断');
    expect(warnStatus?.classList.contains('is-warn')).toBe(true);
    expect(idleHost.querySelector('button[aria-label="后台翻全篇"]')).not.toBeNull();

    // 100% done -> hides 后台全篇 button even if a historical failed job existed
    act(() => {
      root!.render(
        createElement(TranslationBar, {
          mode: 'bilingual',
          stats: {
            total: 10,
            done: 10,
            loading: 0,
            failed: 0,
            busy: false,
            cacheLoaded: true,
            error: null,
            backgroundJob: {
              id: 'job-1',
              docPath: 'a.md',
              targetLang: 'zh',
              status: 'failed',
              totalCount: 7,
              doneCount: 1,
              failedCount: 0,
              error: 'old error',
              createdAt: 1,
              updatedAt: 2,
            },
          },
          onChangeMode: vi.fn(),
          onRetranslate: vi.fn(),
          onStartBackground,
          onCancelBackground,
          onClose: vi.fn(),
        }),
      );
    });
    expect(idleHost.querySelector('.tr-bar-status')?.textContent).toBe('已译 10 段');
    expect(idleHost.querySelector('button[aria-label="后台翻全篇"]')).toBeNull();
  });

  it('tracks active heading and scrolls visible translation sibling in translated-only mode', () => {
    const scroller = document.createElement('div');
    scroller.className = 'article-scroll';
    scroller.innerHTML = `
      <div class="md-content">
        <h2 id="intro" data-tr-orig-hidden="1">Intro</h2>
        <div class="md-tr" data-bilingual-tr="1">引言</div>
        <h2 id="arch" data-tr-orig-hidden="1">Architecture</h2>
        <div class="md-tr" data-bilingual-tr="1">架构</div>
        <h2 id="summary" data-tr-orig-hidden="1">Summary</h2>
        <div class="md-tr" data-bilingual-tr="1">总结</div>
      </div>
    `;
    document.body.appendChild(scroller);
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) });

    // Hidden original headings report top=0 (display:none), while translated siblings have real positions.
    const headings = Array.from(scroller.querySelectorAll<HTMLElement>('h2'));
    const trNodes = Array.from(scroller.querySelectorAll<HTMLElement>('[data-bilingual-tr]'));
    for (const h of headings) {
      h.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
      h.scrollIntoView = vi.fn();
    }
    const tops = [-240, 40, 420];
    trNodes.forEach((tr, idx) => {
      const top = tops[idx]!;
      tr.getBoundingClientRect = () => ({ top, bottom: top + 36, left: 0, right: 700, width: 700, height: 36, x: 0, y: top, toJSON: () => ({}) });
      tr.scrollIntoView = vi.fn();
    });

    const host = mount(
      createElement(TocPanel, {
        toc: [
          { id: 'intro', text: 'Intro', level: 2 },
          { id: 'arch', text: 'Architecture', level: 2 },
          { id: 'summary', text: 'Summary', level: 2 },
        ],
      }),
    );

    const activeLink = host.querySelector<HTMLAnchorElement>('.toc-list a.active');
    expect(activeLink?.getAttribute('href')).toBe('#arch');

    const summaryLink = host.querySelector<HTMLAnchorElement>('.toc-list a[href="#summary"]')!;
    act(() => summaryLink.click());
    expect(trNodes[2]!.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(headings[2]!.scrollIntoView).not.toHaveBeenCalled();
  });

  it('shows active indicator on TopBar translate button even when bar is collapsed (translateActive=true, translateOpen=false)', () => {
    const host = mount(
      createElement(TopBar, {
        mode: 'reader',
        docPath: 'clips/blog.md',
        fontSize: 'md',
        tocOpen: false,
        onToggleSidebar: vi.fn(),
        onChangeFontSize: vi.fn(),
        onToggleToc: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenShelf: vi.fn(),
        onOpenBook: vi.fn(),
        translateOpen: false,
        translateActive: true,
        onToggleTranslate: vi.fn(),
      }),
    );

    const btn = host.querySelector<HTMLButtonElement>('button[aria-label="中英对照翻译"]')!;
    expect(btn.classList.contains('is-tr-active')).toBe(true);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('requires two-step confirmation for retranslate, offers 重试失败 when failed > 0, and labels >300-segment jobs clearly', () => {
    const onRetranslate = vi.fn();
    const onRetryFailed = vi.fn();
    const host = mount(
      createElement(TranslationBar, {
        mode: 'bilingual',
        stats: { total: 420, done: 10, loading: 0, failed: 3, busy: false, cacheLoaded: true, error: null },
        onChangeMode: vi.fn(),
        onRetranslate,
        onRetryFailed,
        onStartBackground: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    expect(host.querySelector('button[aria-label="后台翻全篇"]')?.textContent).toContain('300');

    const retryBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重试失败段落"]');
    expect(retryBtn).not.toBeNull();
    act(() => retryBtn!.click());
    expect(onRetryFailed).toHaveBeenCalledTimes(1);

    // First click arms confirmation; second click executes retranslate
    const retranslateBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重新翻译本篇"]')!;
    act(() => retranslateBtn.click());
    expect(onRetranslate).not.toHaveBeenCalled();
    const confirmBtn = host.querySelector<HTMLButtonElement>('button[aria-label="确认重新翻译本篇"]');
    expect(confirmBtn).not.toBeNull();
    act(() => confirmBtn!.click());
    expect(onRetranslate).toHaveBeenCalledTimes(1);
  });
});
