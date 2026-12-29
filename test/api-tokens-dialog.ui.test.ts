// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiTokenInfo } from '../src/shared/auth';
import { ApiTokensDialog } from '../src/client/components/ApiTokensDialog';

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

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('ApiTokensDialog UI', () => {
  it('lists active tokens, creates a PAT with one-time copyable secret, and revokes with inline confirmation', async () => {
    const existing: ApiTokenInfo = {
      id: 'tok-existing-1',
      name: 'Mac NSH 客户端',
      kind: 'device',
      tokenPrefix: 'ar_dev_Ab3xY9zK',
      scope: 'full',
      expiresAt: Date.now() + 30 * 86_400_000,
      lastUsedAt: Date.now() - 60_000,
      createdAt: Date.now() - 3_600_000,
      revokedAt: null,
    };
    const createdPlaintext = `ar_pat_${'K'.repeat(43)}`;
    const createdInfo: ApiTokenInfo = {
      id: 'tok-created-2',
      name: 'iPhone 快捷指令',
      kind: 'pat',
      tokenPrefix: createdPlaintext.slice(0, 15),
      scope: 'clip',
      expiresAt: Date.now() + 90 * 86_400_000,
      lastUsedAt: null,
      createdAt: Date.now(),
      revokedAt: null,
    };

    const requests: Array<{ url: string; method: string; body?: string }> = [];
    let currentTokens: ApiTokenInfo[] = [existing];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? init.body : undefined;
        requests.push({ url, method, body });

        if (url === '/api/auth/tokens' && method === 'GET') {
          return new Response(JSON.stringify({ tokens: currentTokens }), { status: 200 });
        }
        if (url === '/api/auth/tokens' && method === 'POST') {
          currentTokens = [createdInfo, ...currentTokens];
          return new Response(JSON.stringify({ token: createdPlaintext, tokenInfo: createdInfo }), { status: 201 });
        }
        if (url === `/api/auth/tokens/${existing.id}` && method === 'DELETE') {
          currentTokens = currentTokens.filter((t) => t.id !== existing.id);
          return new Response(JSON.stringify({ ok: true, id: existing.id, revokedAt: Date.now() }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(ApiTokensDialog, { open: true, onClose: () => {} }));
    });

    expect(host.textContent).toContain('Mac NSH 客户端');
    expect(host.textContent).toContain('ar_dev_Ab3xY9zK');
    expect(host.textContent).toContain('设备');

    // Fill token name and submit creation (default scope = clip, default ttl = 90 days)
    const nameInput = host.querySelector<HTMLInputElement>('input[aria-label="令牌名称"]');
    expect(nameInput).not.toBeNull();
    await act(async () => {
      setInputValue(nameInput!, 'iPhone 快捷指令');
    });

    const createBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((btn) =>
      btn.textContent?.includes('生成令牌'),
    );
    expect(createBtn).not.toBeNull();
    await act(async () => {
      createBtn!.click();
    });

    const postReq = requests.find((r) => r.method === 'POST' && r.url === '/api/auth/tokens');
    expect(postReq).toBeDefined();
    expect(JSON.parse(postReq!.body ?? '{}')).toEqual({
      name: 'iPhone 快捷指令',
      scope: 'clip',
      expiresInDays: 90,
    });

    // One-time secret banner shows full plaintext and copies it on click.
    expect(host.textContent).toContain(createdPlaintext);
    const copyBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((btn) =>
      btn.textContent?.includes('复制令牌'),
    );
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn!.click();
    });
    expect(writeText).toHaveBeenCalledWith(createdPlaintext);

    // Revoke existing device token requires two-step inline confirmation.
    const existingRow = Array.from(host.querySelectorAll('li')).find((li) => li.textContent?.includes('Mac NSH 客户端'));
    expect(existingRow).not.toBeNull();
    const revokeBtn = Array.from(existingRow!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('吊销'),
    );
    await act(async () => {
      revokeBtn!.click();
    });
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false);

    const confirmBtn = Array.from(existingRow!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('确认吊销'),
    );
    expect(confirmBtn).not.toBeNull();
    await act(async () => {
      confirmBtn!.click();
    });

    expect(requests.some((r) => r.method === 'DELETE' && r.url === `/api/auth/tokens/${existing.id}`)).toBe(true);
    expect(host.textContent).not.toContain('Mac NSH 客户端');
    expect(host.textContent).toContain('iPhone 快捷指令');

    // Closing and reopening clears the one-time plaintext banner.
    await act(async () => {
      root!.render(createElement(ApiTokensDialog, { open: false, onClose: () => {} }));
    });
    await act(async () => {
      root!.render(createElement(ApiTokensDialog, { open: true, onClose: () => {} }));
    });
    expect(host.textContent).not.toContain(createdPlaintext);
  });

  it('invokes onUnauthorized when listing tokens returns 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: '未登录或会话已过期' }), { status: 401 })),
    );
    const onUnauthorized = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(createElement(ApiTokensDialog, { open: true, onClose: () => {}, onUnauthorized }));
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
