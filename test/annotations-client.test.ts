// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTextAnchor, lineAnchor, resolveTextAnchor } from '../src/client/annotations/anchor';
import { applyAnnotationHighlights } from '../src/client/annotations/highlight';
import { boundaryOffset, readSelection } from '../src/client/annotations/selection';
import { AnnotationBubble, computeBubblePosition } from '../src/client/components/AnnotationBubble';
import { AnnotationsPanel } from '../src/client/components/AnnotationsPanel';
import { MdViewer } from '../src/client/viewers/MdViewer';
import { applySearchHighlights } from '../src/client/pdf/search';
import { applyTextMarks, clearTextMarks } from '../src/client/text-marks';
import type { Annotation } from '../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function selectText(startNode: Text, startOffset: number, endNode: Text, endOffset: number): void {
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = window.getSelection();
  if (!selection) throw new Error('no selection');
  selection.removeAllRanges();
  selection.addRange(range);
}

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }
  return nodes;
}

function makeAnnotation(partial: Partial<Annotation> & Pick<Annotation, 'id' | 'quote'>): Annotation {
  return {
    docPath: 'doc.md',
    docKind: 'markdown',
    targetType: 'text',
    blockAnchor: 'block-0',
    startOffset: 0,
    endOffset: 0,
    prefix: '',
    suffix: '',
    assetKey: '',
    color: 'yellow',
    note: '',
    qa: [],
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = '';
});

describe('text anchors', () => {
  it('builds quote with 32-char context and rejects invalid ranges', () => {
    const full = `${'a'.repeat(40)}QUOTED${'b'.repeat(40)}`;
    const anchor = buildTextAnchor(full, 40, 46);
    expect(anchor).toEqual({
      startOffset: 40,
      endOffset: 46,
      quote: 'QUOTED',
      prefix: 'a'.repeat(32),
      suffix: 'b'.repeat(32),
    });
    expect(buildTextAnchor(full, 6, 6)).toBeNull();
    expect(buildTextAnchor(full, -1, 3)).toBeNull();
    expect(buildTextAnchor('   ', 0, 3)).toBeNull();
  });

  it('resolves exact offsets, moved offsets through context, and nearest duplicate', () => {
    const full = 'one two one two one';
    expect(resolveTextAnchor(full, { startOffset: 4, endOffset: 7, quote: 'two', prefix: '', suffix: '' })).toEqual({
      start: 4,
      end: 7,
    });
    // Text shifted by an inserted prefix: context match moves the highlight.
    const shifted = 'XYZ one two one two one';
    expect(
      resolveTextAnchor(shifted, {
        startOffset: 4,
        endOffset: 7,
        quote: 'two',
        prefix: 'one ',
        suffix: ' one',
      }),
    ).toEqual({ start: 8, end: 11 });
    // Duplicate quote without context: pick the occurrence nearest the stored offset.
    expect(resolveTextAnchor(full, { startOffset: 12, endOffset: 15, quote: 'two', prefix: '', suffix: '' })).toEqual({
      start: 12,
      end: 15,
    });
    expect(resolveTextAnchor(full, { startOffset: 0, endOffset: 3, quote: 'zzz', prefix: '', suffix: '' })).toBeNull();
  });

  it('computes 1-based line anchors', () => {
    expect(lineAnchor('a\nb\nc', 0)).toBe('line-1');
    expect(lineAnchor('a\nb\nc', 2)).toBe('line-2');
    expect(lineAnchor('a\nb\nc', 4)).toBe('line-3');
  });
});

describe('text marks engine', () => {
  it('keeps search and annotation mark namespaces independent', () => {
    const layer = document.createElement('div');
    layer.innerHTML = '<span>Any Reader </span><span>PDF - Page 1 of 4</span>';

    applySearchHighlights(layer, [{ start: 4, end: 10, current: false, matchIndex: 0 }]);
    applyTextMarks(
      layer,
      [{ start: 8, end: 14, className: 'reader-highlight', attrs: { 'data-annotation-id': 'a1' } }],
      'annotation',
    );
    expect(layer.textContent).toBe('Any Reader PDF - Page 1 of 4');
    expect(Array.from(layer.querySelectorAll('mark.pdf-search-hit')).map((m) => m.textContent).join('')).toBe('Reader');
    expect(
      Array.from(layer.querySelectorAll('mark.reader-highlight')).map((m) => m.textContent).join(''),
    ).toBe('er PDF');
    expect(layer.querySelector('mark.reader-highlight')?.getAttribute('data-annotation-id')).toBe('a1');

    // Re-applying annotations leaves the search mark in place.
    applyTextMarks(
      layer,
      [{ start: 0, end: 3, className: 'reader-highlight', attrs: { 'data-annotation-id': 'a2' } }],
      'annotation',
    );
    expect(Array.from(layer.querySelectorAll('mark.pdf-search-hit')).map((m) => m.textContent).join('')).toBe('Reader');
    expect(layer.querySelectorAll('mark.reader-highlight')).toHaveLength(1);
    expect(layer.querySelector('mark.reader-highlight')?.textContent).toBe('Any');

    // Clearing annotations preserves search marks.
    clearTextMarks(layer, 'annotation');
    expect(layer.querySelectorAll('mark.reader-highlight')).toHaveLength(0);
    expect(layer.querySelectorAll('mark.pdf-search-hit')).toHaveLength(1);
    expect(layer.textContent).toBe('Any Reader PDF - Page 1 of 4');
  });
});

describe('annotation highlight rendering', () => {
  it('renders resolved quotes and reports unresolved ones', () => {
    const block = document.createElement('p');
    block.textContent = '把一次生成变成生成评估改进的小循环，是提升可靠性的手段';
    const good = makeAnnotation({
      id: 'a1',
      quote: '生成评估改进',
      startOffset: 8,
      endOffset: 14,
      prefix: '',
      suffix: '',
      color: 'blue',
    });
    const missing = makeAnnotation({ id: 'a2', quote: '已删除的文字', startOffset: 0, endOffset: 5 });
    const result = applyAnnotationHighlights(block, [good, missing]);
    expect(result.resolved.map((a) => a.id)).toEqual(['a1']);
    expect(result.unresolved.map((a) => a.id)).toEqual(['a2']);
    const mark = block.querySelector<HTMLElement>('mark.reader-highlight');
    expect(mark?.textContent).toBe('生成评估改进');
    expect(mark?.dataset.annotationId).toBe('a1');
    expect(mark?.className).toContain('color-blue');
    expect(block.textContent).toBe('把一次生成变成生成评估改进的小循环，是提升可靠性的手段');
  });
});

describe('readSelection', () => {
  it('reads a markdown selection inside one block', () => {
    document.body.innerHTML = '<div class="md-content"><p data-block-id="block-2">和 code review 是同一个思路——先让作者自己检查一遍。</p></div>';
    const text = textNodes(document.querySelector('p')!)[0]!;
    selectText(text, 2, text, 13);
    const info = readSelection('markdown');
    expect(info).not.toBeNull();
    expect(info?.payload).toMatchObject({
      targetType: 'text',
      blockAnchor: 'block-2',
      startOffset: 2,
      endOffset: 13,
      quote: 'code review',
      prefix: '和 ',
    });
    expect(info?.payload.suffix.startsWith(' 是同一个')).toBe(true);
  });

  it('allows cross-block markdown selections for copy/AI with canCollect=false', () => {
    document.body.innerHTML =
      '<div class="md-content"><p data-block-id="block-0">第一段文字</p><p data-block-id="block-1">第二段文字</p></div>';
    const paragraphs = document.querySelectorAll('p');
    const first = textNodes(paragraphs[0]!)[0]!;
    const second = textNodes(paragraphs[1]!)[0]!;
    selectText(first, 2, second, 3);
    const info = readSelection('markdown');
    expect(info).not.toBeNull();
    expect(info?.canCollect).toBe(false);
    expect(info?.payload.quote).toContain('段文字');
    expect(info?.payload.quote).toContain('第二段');
  });

  it('reads PDF text layer selections with page anchors', () => {
    document.body.innerHTML =
      '<div data-pdf-page="3"><div class="textLayer"><span>Any Reader </span><span>PDF - Page 3 of 4</span></div></div>';
    const spans = textNodes(document.querySelector('.textLayer')!);
    selectText(spans[1]!, 6, spans[1]!, 10);
    const info = readSelection('pdf');
    expect(info?.payload).toMatchObject({
      blockAnchor: 'page-3',
      startOffset: 17,
      endOffset: 21,
      quote: 'Page',
    });
  });

  it('reads plain text selections with a line anchor', () => {
    document.body.innerHTML = '<div class="plain-code"><pre><code>line one\nline <span>two</span> here</code></pre></div>';
    const code = document.querySelector('code')!;
    const nodes = textNodes(code);
    const start = 'line one\nline '.length;
    selectText(nodes[0]!, start, nodes[1]!, 3);
    const info = readSelection('text');
    expect(info?.payload).toMatchObject({ blockAnchor: 'line-2', startOffset: 14, endOffset: 17, quote: 'two' });
    expect(boundaryOffset(code, nodes[0]!, start)).toBe(14);
  });

  it('rejects whitespace-only or too short selections', () => {
    document.body.innerHTML = '<div class="md-content"><p data-block-id="block-0">ab   cd</p></div>';
    const text = textNodes(document.querySelector('p')!)[0]!;
    selectText(text, 2, text, 5);
    expect(readSelection('markdown')).toBeNull();
  });
});

describe('markdown annotation attributes', () => {
  it('tags local images with data-r2-key and mermaid blocks with a stable hash', async () => {
    const { renderMarkdown, hashText } = await import('../src/client/viewers/md-renderer');
    const source = [
      '![示意图](images/loop.png)',
      '',
      '![外链](https://example.com/a.png)',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
    ].join('\n');
    const rendered = renderMarkdown(source, { docPath: 'book/ch1.md' });
    const host = document.createElement('div');
    host.innerHTML = rendered.html;
    expect(host.querySelector('img')?.getAttribute('data-r2-key')).toBe('book/images/loop.png');
    expect(host.querySelectorAll('img')[1]?.getAttribute('data-r2-key')).toBe('https://example.com/a.png');
    expect(host.querySelector('.mermaid-block')?.getAttribute('data-mermaid-hash')).toBe(
      hashText('flowchart LR\n  A --> B\n'),
    );
  });
});

describe('buildAnnotationsMarkdown', () => {
  it('groups by document and includes quotes, notes and Q&A', async () => {
    const { buildAnnotationsMarkdown } = await import('../src/client/annotations/export');
    const markdown = buildAnnotationsMarkdown([
      makeAnnotation({ id: 'a1', docPath: 'book/ch1.md', quote: '第一段引文', note: '我的笔记' }),
      makeAnnotation({
        id: 'a2',
        docPath: 'book/ch1.md',
        targetType: 'image',
        assetKey: 'book/images/loop.png',
        quote: '示意图',
        qa: [{ question: '讲讲这张图', answer: '一张循环图' }],
      }),
      makeAnnotation({ id: 'a3', docPath: 'book/ch2.md', quote: '第二篇引文', docKind: 'pdf' }),
    ]);
    expect(markdown).toContain('# Any Reader 摘录');
    expect(markdown).toContain('## book/ch1.md');
    expect(markdown).toContain('> 第一段引文');
    expect(markdown).toContain('笔记：我的笔记');
    expect(markdown).toContain('- 问：讲讲这张图');
    expect(markdown).toContain('  答：一张循环图');
    expect(markdown).toContain('## book/ch2.md');
    expect(markdown).toContain('### PDF 摘录');
  });
});

describe('annotationThumbnailSrc', () => {
  it('builds R2 file urls for image keys and passes external urls through', async () => {
    const { annotationThumbnailSrc } = await import('../src/client/annotations/thumbnail');
    expect(
      annotationThumbnailSrc(makeAnnotation({ id: 'i1', targetType: 'image', assetKey: 'book/images/图表 1.png', quote: '' })),
    ).toBe(`/api/file?path=${encodeURIComponent('book/images/图表 1.png')}`);
    expect(
      annotationThumbnailSrc(makeAnnotation({ id: 'i2', targetType: 'image', assetKey: 'https://example.com/a.png', quote: '' })),
    ).toBe('https://example.com/a.png');
    expect(
      annotationThumbnailSrc(makeAnnotation({ id: 'm1', targetType: 'mermaid', assetKey: 'abcdef', quote: 'Mermaid 图表' })),
    ).toBeNull();
    expect(annotationThumbnailSrc(makeAnnotation({ id: 't1', quote: 'text' }))).toBeNull();
    expect(annotationThumbnailSrc(makeAnnotation({ id: 'i3', targetType: 'image', assetKey: '', quote: '' }))).toBeNull();
  });
});

describe('3-color highlight controls', () => {
  it('lets AnnotationBubble switch highlight color for text annotations', () => {
    const onChangeColor = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(AnnotationBubble, {
          annotation: makeAnnotation({ id: 'a1', quote: '高亮文本', color: 'yellow' }),
          top: 100,
          left: 200,
          onSaveNote: vi.fn(),
          onChangeColor,
          onDelete: vi.fn(),
          onClose: vi.fn(),
        }),
      );
    });

    const yellowBtn = host.querySelector<HTMLButtonElement>('button[aria-label="黄色高亮"]');
    const greenBtn = host.querySelector<HTMLButtonElement>('button[aria-label="绿色高亮"]');
    const blueBtn = host.querySelector<HTMLButtonElement>('button[aria-label="蓝色高亮"]');
    expect(yellowBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(greenBtn).not.toBeNull();
    expect(blueBtn).not.toBeNull();

    act(() => {
      greenBtn!.click();
    });
    expect(onChangeColor).toHaveBeenCalledWith('green');

    act(() => root.unmount());
  });

  it('filters annotations by highlight color in AnnotationsPanel', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(AnnotationsPanel, {
          annotations: [
            makeAnnotation({ id: 'a1', quote: '黄色引文', color: 'yellow' }),
            makeAnnotation({ id: 'a2', quote: '绿色引文', color: 'green' }),
            makeAnnotation({ id: 'a3', quote: '蓝色引文', color: 'blue' }),
          ],
          onJump: vi.fn(),
          onUpdateNote: vi.fn(),
          onDelete: vi.fn(),
        }),
      );
    });

    expect(host.querySelectorAll('.annotation-card')).toHaveLength(3);
    const greenFilter = host.querySelector<HTMLButtonElement>('button[aria-label="仅看绿色高亮"]');
    expect(greenFilter).not.toBeNull();
    act(() => {
      greenFilter!.click();
    });
    const cards = host.querySelectorAll('.annotation-card');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.textContent).toContain('绿色引文');

    act(() => root.unmount());
  });
});

describe('Orphan highlight fallback and annotation management UX', () => {
  it('relocates an orphan highlight across blocks when paragraphs are inserted above it and marks data-has-annotation', () => {
    const unresolvedSpy = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const movedAnn = makeAnnotation({
      id: 'moved-1',
      blockAnchor: 'block-0',
      startOffset: 0,
      endOffset: 6,
      quote: '核心设计原则',
      prefix: '系统的',
      suffix: '非常简单',
    });

    act(() => {
      root.render(
        createElement(MdViewer, {
          docPath: 'book/ch1.md',
          content: '顶部新插入的一段前言。\n\n系统的核心设计原则非常简单。',
          theme: 'light',
          annotations: [movedAnn],
          onOpenDoc: vi.fn(),
          onUnresolved: unresolvedSpy,
        }),
      );
    });

    const mark = host.querySelector<HTMLElement>('mark.reader-highlight[data-annotation-id="moved-1"]');
    expect(mark?.textContent).toBe('核心设计原则');
    expect(mark?.closest('[data-block-id]')?.getAttribute('data-has-annotation')).toBe('1');
    const lastUnresolved = unresolvedSpy.mock.calls.at(-1)?.[0] as Set<string> | undefined;
    expect(lastUnresolved?.has('moved-1')).toBe(false);

    act(() => root.unmount());
  });

  it('renders saved Q&A in AnnotationsPanel, requires two-step delete confirm, and disables jump on unresolved cards', () => {
    const onDelete = vi.fn();
    const onJump = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        createElement(AnnotationsPanel, {
          annotations: [
            makeAnnotation({
              id: 'a1',
              quote: '已保存问答引文',
              qa: [{ question: '这是什么模式？', answer: '这是观察者模式。' }],
            }),
            makeAnnotation({ id: 'a2', quote: '已失配原文' }),
          ],
          unresolvedIds: new Set(['a2']),
          onJump,
          onUpdateNote: vi.fn(),
          onDelete,
        }),
      );
    });

    expect(host.textContent).toContain('这是什么模式？');
    expect(host.textContent).toContain('这是观察者模式。');
    expect(host.querySelector('button[aria-label="复制本文摘录"]')).not.toBeNull();

    // Two-step delete confirm on first card
    const delBtn = host.querySelector<HTMLButtonElement>('button[aria-label="删除摘录"]')!;
    act(() => delBtn.click());
    expect(onDelete).not.toHaveBeenCalled();
    const confirmBtn = host.querySelector<HTMLButtonElement>('button[aria-label="确认删除摘录"]')!;
    expect(confirmBtn).not.toBeNull();
    act(() => confirmBtn.click());
    expect(onDelete).toHaveBeenCalledWith('a1');

    // Unresolved card disables jump button
    const jumpBtns = Array.from(host.querySelectorAll<HTMLButtonElement>('.annotation-jump-btn'));
    expect(jumpBtns[1]?.disabled).toBe(true);

    act(() => root.unmount());
  });
});

describe('computeBubblePosition', () => {
  it('places below anchor when room permits, flips above near viewport bottom, and clamps tall highlights cleanly inside viewport', () => {
    // Enough space below -> stays below
    expect(
      computeBubblePosition({
        anchorBottom: 200,
        anchorTop: 170,
        anchorLeft: 500,
        bubbleWidth: 320,
        bubbleHeight: 280,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toEqual({ top: 208, left: 500 });

    // Near bottom (would overflow 560+8+280=848 > 800-12) -> flips ABOVE anchorTop (520 - 8 - 280 = 232)
    expect(
      computeBubblePosition({
        anchorBottom: 560,
        anchorTop: 520,
        anchorLeft: 500,
        bubbleWidth: 320,
        bubbleHeight: 280,
        viewportWidth: 1200,
        viewportHeight: 800,
      }),
    ).toEqual({ top: 232, left: 500 });

    // Very tall highlight filling middle (neither below nor above fits) -> clamps so bottom stays inside viewport!
    const clamped = computeBubblePosition({
      anchorBottom: 600,
      anchorTop: 180,
      anchorLeft: 40,
      bubbleWidth: 320,
      bubbleHeight: 300,
      viewportWidth: 1200,
      viewportHeight: 700,
    });
    expect(clamped.top + 300).toBeLessThanOrEqual(700 - 12);
    expect(clamped.top).toBeGreaterThanOrEqual(60);
    expect(clamped.left).toBe(172); // 12 edgeMargin + 160 halfWidth
  });
});
