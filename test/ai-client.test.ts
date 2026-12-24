// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderAnswerHtml } from '../src/client/ai/answer-markdown';
import { collectSiblingContext, contextForFreeAsk, contextFromTextSelection, prepareFullDocumentText, sectionTitleFor } from '../src/client/ai/context';
import { AskPanel, shouldDismissSheet } from '../src/client/components/AskPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mountedRoot: Root | null = null;

afterEach(() => {
  if (mountedRoot) {
    act(() => mountedRoot!.unmount());
    mountedRoot = null;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('renderAnswerHtml', () => {
  it('renders headings, tables, blockquotes, lists, CJK emphasis, highlighted code, math, and safe links', () => {
    const sample = [
      '## 核心结论',
      '',
      '第一段 **重点。**继续与 *斜体*、~~删除~~ 以及 `a**b**`',
      '',
      '> 一句引用说明',
      '',
      '1. 第一步',
      '2. 第二步',
      '   - 子条目',
      '',
      '| 方案 | 成本 |',
      '| --- | --- |',
      '| Queue | 免费 |',
      '',
      '---',
      '',
      '行内公式 $E=mc^2$ 与 LaTeX 写法 \\(a^2+b^2=c^2\\)',
      '',
      '\\[',
      '\\sum_{i=1}^{n} i',
      '\\]',
      '',
      '```js',
      'const a = 1 < 2;',
      '```',
      '',
      '[安全链接](https://example.com) 与 [危险链接](javascript:alert(1))',
    ].join('\n');

    const html = renderAnswerHtml(sample);
    expect(html).toContain('<h2>核心结论</h2>');
    expect(html).toContain('<strong>重点。</strong>继续');
    expect(html).toContain('<em>斜体</em>');
    expect(html).toContain('<s>删除</s>');
    expect(html).toContain('<code>a**b**</code>');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<div class="ask-table-wrap"><table>');
    expect(html).toContain('<th>方案</th>');
    expect(html).toContain('<hr>');
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="math-block"');
    expect(html).toContain('class="hljs language-js"');
    expect(html).toContain('data-copy-ai-code');
    expect(html).toContain('&lt;');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">安全链接</a>');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('[危险链接](javascript:alert(1))');
    expect(renderAnswerHtml('<script>alert(1)</script>').trim()).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });
});

describe('ask context helpers', () => {
  it('collects surrounding blocks and nearest heading title', () => {
    document.body.innerHTML = `
      <div class="md-content">
        <h1>Reflection 模式</h1>
        <p data-block-id="block-1">第一段</p>
        <p data-block-id="block-2">第二段内容</p>
        <h2>执行循环</h2>
        <p data-block-id="block-4">第三段</p>
      </div>`;
    const block = document.querySelector('[data-block-id="block-2"]')!;
    expect(sectionTitleFor(block)).toBe('Reflection 模式');
    const third = document.querySelector('[data-block-id="block-4"]')!;
    expect(sectionTitleFor(third)).toBe('执行循环');
    const context = collectSiblingContext(block);
    expect(context).toContain('第一段');
    expect(context).toContain('第二段内容');
    expect(context).toContain('第三段');
  });

  it('builds a text ask target from a markdown selection payload', () => {
    document.body.innerHTML = `
      <div class="md-content">
        <h2>执行循环</h2>
        <p data-block-id="block-0">Agent 先产出草稿，再由同一个模型扮演评审者。</p>
      </div>`;
    const target = contextFromTextSelection(
      {
        targetType: 'text',
        blockAnchor: 'block-0',
        startOffset: 4,
        endOffset: 12,
        quote: '先产出草稿',
        prefix: 'Agent ',
        suffix: '，再由',
      },
      'book/a.md',
      'markdown',
    );
    expect(target).toMatchObject({
      targetType: 'text',
      blockAnchor: 'block-0',
      sectionTitle: '执行循环',
      quote: '先产出草稿',
      previewKind: 'text',
    });
    expect(target.surroundingText).toContain('扮演评审者');
  });

  it('builds a context-free ask target with optional capped full-document text for summary', () => {
    const short = prepareFullDocumentText('  # 标题\n正文  ', 100);
    expect(short).toEqual({ text: '# 标题\n正文', truncated: false });

    const long = prepareFullDocumentText('字'.repeat(300), 100);
    expect(long.text.length).toBe(100);
    expect(long.truncated).toBe(true);

    const target = contextForFreeAsk('Agent/04-loop.md', '全文内容');
    expect(target).toMatchObject({
      targetType: 'free',
      quote: '',
      surroundingText: '',
      sectionTitle: '04-loop.md',
      previewKind: 'free',
      documentText: '全文内容',
      documentTruncated: false,
    });

    const pdfTarget = contextForFreeAsk('book/paper.pdf', null);
    expect(pdfTarget.documentText).toBeUndefined();
  });

  it('requires a deliberate pull distance or downward flick to dismiss the mobile AI sheet', () => {
    expect(shouldDismissSheet(20, 0.1)).toBe(false);
    expect(shouldDismissSheet(89, 0.2)).toBe(false);
    expect(shouldDismissSheet(90, 0.05)).toBe(true);
    expect(shouldDismissSheet(45, 0.6)).toBe(true);
    expect(shouldDismissSheet(30, 0.9)).toBe(false);
    expect(shouldDismissSheet(-10, 1)).toBe(false);
  });
});

function sseResponse(chunks: string[]): Response {
  const body = chunks.map((delta) => `data: ${JSON.stringify({ delta })}\n\n`).join('') + 'data: {"done":true}\n\n';
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('AskPanel multi-turn & streaming UX', () => {
  it('preserves full-document context on follow-up turns after 总结全文 and caps long history items', async () => {
    const payloads: Array<{ targetType: string; surroundingText?: string; history?: Array<{ role: string; content: string }> }> = [];
    const longAnswer = '详'.repeat(6500);
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as {
        targetType: string;
        surroundingText?: string;
        history?: Array<{ role: string; content: string }>;
      };
      payloads.push(parsed);
      return sseResponse([payloads.length === 1 ? longAnswer : '第二轮补充回答']);
    });
    vi.stubGlobal('fetch', fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    mountedRoot = createRoot(host);
    await act(async () => {
      mountedRoot!.render(
        createElement(AskPanel, {
          target: contextForFreeAsk('book/guide.md', '全文核心正文内容 XYZ'),
          docPath: 'book/guide.md',
          onClose: vi.fn(),
          onToast: vi.fn(),
          onAutoSave: vi.fn(),
          onSaveToExcerpt: vi.fn(),
        }),
      );
    });

    const summaryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('总结全文'))!;
    await act(async () => {
      summaryBtn.click();
    });
    expect(payloads).toHaveLength(1);
    expect(payloads[0]?.targetType).toBe('document');
    expect(payloads[0]?.surroundingText).toContain('全文核心正文内容 XYZ');

    // Follow-up turn 2
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="提问输入框"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, '再展开讲讲第二点');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendBtn = host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!;
    await act(async () => {
      sendBtn.click();
    });

    expect(payloads).toHaveLength(2);
    expect(payloads[1]?.targetType).toBe('document');
    expect(payloads[1]?.surroundingText).toContain('全文核心正文内容 XYZ');
    expect(payloads[1]?.history?.[1]?.content.length).toBeLessThanOrEqual(6000);
  });

  it('renders error at the bottom with a 1-click Retry button that does not duplicate the user bubble', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: '上游超时' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return sseResponse(['重试成功回答']);
    });
    vi.stubGlobal('fetch', fetchMock);

    const host = document.createElement('div');
    document.body.appendChild(host);
    mountedRoot = createRoot(host);
    await act(async () => {
      mountedRoot!.render(
        createElement(AskPanel, {
          target: contextForFreeAsk('book/guide.md', '正文'),
          docPath: 'book/guide.md',
          onClose: vi.fn(),
          onToast: vi.fn(),
          onAutoSave: vi.fn(),
          onSaveToExcerpt: vi.fn(),
        }),
      );
    });

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="提问输入框"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(textarea, '解释幂等性');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="发送"]')!.click();
    });

    const body = host.querySelector<HTMLElement>('.ask-body')!;
    const children = Array.from(body.children);
    const errorEl = body.querySelector('.ask-error');
    expect(errorEl).not.toBeNull();
    expect(children[children.length - 1]).toBe(errorEl);

    const retryBtn = Array.from(errorEl!.querySelectorAll('button')).find((b) => b.textContent?.includes('重试'));
    expect(retryBtn).not.toBeNull();

    await act(async () => {
      retryBtn!.click();
    });

    expect(host.querySelectorAll('.ask-msg-user')).toHaveLength(1);
    expect(host.textContent).toContain('重试成功回答');
    expect(host.querySelector('.ask-error')).toBeNull();
  });

  it('supports saving document summaries to excerpts, shows truncation hint, and lets History search & resume turns', async () => {
    const onSaveToExcerpt = vi.fn(async () => {});
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).startsWith('/api/qa')) {
        return new Response(
          JSON.stringify({
            entries: [
              {
                id: 'qa-1',
                docPath: 'book/long.md',
                targetType: 'text',
                blockAnchor: 'block-1',
                startOffset: 0,
                endOffset: 5,
                quote: '关键原文片段',
                assetKey: '',
                question: '什么是 Raft？',
                answer: '一种共识算法。',
                createdAt: Date.now(),
              },
              {
                id: 'qa-2',
                docPath: 'book/long.md',
                targetType: 'text',
                blockAnchor: 'block-2',
                startOffset: 0,
                endOffset: 5,
                quote: '另一段',
                assetKey: '',
                question: '什么是 Paxos？',
                answer: '另一种共识算法。',
                createdAt: Date.now(),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return sseResponse(['这是全文总结内容']);
    });
    vi.stubGlobal('fetch', fetchMock);

    const longTarget = contextForFreeAsk('book/long.md', '长'.repeat(25000));
    const host = document.createElement('div');
    document.body.appendChild(host);
    mountedRoot = createRoot(host);
    await act(async () => {
      mountedRoot!.render(
        createElement(AskPanel, {
          target: longTarget,
          docPath: 'book/long.md',
          onClose: vi.fn(),
          onToast: vi.fn(),
          onAutoSave: vi.fn(),
          onSaveToExcerpt,
        }),
      );
    });

    // Truncation notice is visible for >24k docs
    expect(host.textContent).toContain('2.4 万字');

    // Run full-doc summary -> Save to excerpt button appears & transitions to 已存摘录
    const summaryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('总结全文'))!;
    await act(async () => {
      summaryBtn.click();
    });
    const saveBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('存到摘录'));
    expect(saveBtn).not.toBeNull();
    await act(async () => {
      saveBtn!.click();
    });
    expect(onSaveToExcerpt).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('已存摘录');

    // Open history -> search filters items -> quote is shown -> 继续追问 resumes in chat
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="本文问答历史"]')!.click();
    });
    expect(host.textContent).toContain('关键原文片段');
    const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="搜索问答历史"]')!;
    expect(searchInput).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(searchInput, 'Raft');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.ask-history-item')).toHaveLength(1);

    const resumeBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('继续追问'))!;
    expect(resumeBtn).not.toBeNull();
    await act(async () => {
      resumeBtn.click();
    });
    expect(host.querySelector('.ask-history')).toBeNull();
    expect(host.textContent).toContain('什么是 Raft？');
    expect(host.textContent).toContain('一种共识算法。');
  });
});
