// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderAnswerHtml } from '../src/client/ai/answer-markdown';
import { collectSiblingContext, contextForFreeAsk, contextFromTextSelection, prepareFullDocumentText, sectionTitleFor } from '../src/client/ai/context';
import { shouldDismissSheet } from '../src/client/components/AskPanel';

describe('renderAnswerHtml', () => {
  it('renders paragraphs, lists, code fences, bold and inline code safely', () => {
    const html = renderAnswerHtml('第一段 **重点** 和 `code`\n\n- 条目一\n- 条目二\n\n```js\nconst a = 1 < 2;\n```\n\n[链接](https://example.com)');
    expect(html).toContain('<p>第一段 <strong>重点</strong> 和 <code>code</code></p>');
    expect(html).toContain('<ul><li>条目一</li><li>条目二</li></ul>');
    expect(html).toContain('<pre><code>const a = 1 &lt; 2;</code></pre>');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">链接</a>');
    expect(renderAnswerHtml('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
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
