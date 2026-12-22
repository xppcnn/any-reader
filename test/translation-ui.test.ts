// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../src/client/components/TopBar';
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
});
