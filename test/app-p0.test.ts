// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/client/App';
import { LoginView } from '../src/client/components/LoginView';
import { TopBar } from '../src/client/components/TopBar';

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
  document.body.innerHTML = '';
});

describe('Reader TopBar desktop entries', () => {
  it('renders AI 伴读 and 稍后阅读 buttons in reader mode when callbacks are provided', () => {
    const onOpenAsk = vi.fn();
    const onOpenClips = vi.fn();
    const host = mount(
      createElement(TopBar, {
        mode: 'reader',
        docPath: 'book/ch1.md',
        fontSize: 'md',
        tocOpen: false,
        onToggleSidebar: vi.fn(),
        onChangeFontSize: vi.fn(),
        onToggleToc: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenShelf: vi.fn(),
        onOpenBook: vi.fn(),
        askOpen: true,
        onOpenAsk,
        onOpenClips,
      }),
    );

    const askBtn = host.querySelector<HTMLButtonElement>('button[aria-label="AI 伴读"]');
    const clipsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="稍后阅读"]');
    expect(askBtn).not.toBeNull();
    expect(askBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(clipsBtn).not.toBeNull();

    act(() => {
      askBtn!.click();
      clipsBtn!.click();
    });
    expect(onOpenAsk).toHaveBeenCalledTimes(1);
    expect(onOpenClips).toHaveBeenCalledTimes(1);
  });
});

describe('App offline boot guard', () => {
  it('shows offline reconnect screen instead of LoginView when /api/auth/me fails offline, and recovers on online event', async () => {
    let online = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!online) throw new TypeError('Failed to fetch');
      if (url === '/api/auth/me') {
        return new Response(JSON.stringify({ authenticated: true, username: 'owner', features: { ai: true, aiVision: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/tree')) {
        return new Response(JSON.stringify({ prefix: '', folders: [], files: [], truncated: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/progress')) {
        return new Response(JSON.stringify({ entries: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(App));
    });

    expect(host.textContent).toContain('离线');
    expect(host.querySelector('input[type="password"]')).toBeNull();
    expect(host.querySelector('button')?.textContent).toContain('重新连接');

    // Network comes back -> window 'online' auto-recovers into authenticated bookshelf.
    online = true;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    expect(host.textContent).toContain('书架');
    expect(host.querySelector('input[type="password"]')).toBeNull();
  });
});

describe('LoginView polish', () => {
  it('trims leading/trailing whitespace on username and sets mobile-friendly attributes', async () => {
    const onLogin = vi.fn(async () => undefined);
    const host = mount(
      createElement(LoginView, {
        theme: 'light',
        onToggleTheme: vi.fn(),
        onLogin,
        modal: true,
        notice: '登录会话已过期',
      }),
    );

    expect(host.querySelector('.login-modal-backdrop')).not.toBeNull();
    expect(host.querySelector('.login-notice')?.textContent).toContain('登录会话已过期');
    const userInput = host.querySelector<HTMLInputElement>('#username')!;
    const passInput = host.querySelector<HTMLInputElement>('#password')!;
    expect(userInput.getAttribute('autocapitalize')).toBe('none');
    expect(userInput.getAttribute('autocorrect')).toBe('off');

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(userInput, '  owner  ');
      userInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(passInput, 'secret-pass');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onLogin).toHaveBeenCalledWith('owner', 'secret-pass');
  });
});
