// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Annotation } from '../src/shared/types';
import { applyAnnotationHighlights } from '../src/client/annotations/highlight';
import { readSelection } from '../src/client/annotations/selection';
import { measureScroller, restoreScroller, tagBlocks } from '../src/client/progress';
import {
  clearTranslationDom,
  extractTranslatableSegments,
  renderSegmentTranslation,
  setTranslationDisplayMode,
} from '../src/client/translation/segments';

function buildFixture(): HTMLElement {
  document.body.innerHTML = `
    <div class="article-scroll">
      <article class="doc md-viewer">
        <div class="md-content">
          <h1 id="intro">Understanding Workers</h1>
          <p>Cloudflare Workers execute <code>fetch()</code> handlers with <span class="katex">O(1)</span> cold start.</p>
          <p>这是一段纯中文说明，不应该被翻译。</p>
          <p><img src="/api/file?path=a.png" alt="diagram" /></p>
          <div class="codeblock"><pre><code>const x = "English comment inside code";</code></pre></div>
          <div class="mermaid-block" data-mermaid-source="graph%20LR"></div>
          <div class="math-block"><span class="katex">E = mc^2</span></div>
          <blockquote><p>Design for failure from day one.</p></blockquote>
          <ul>
            <li>Tight list item using <code>R2</code> storage.<ul><li>Nested bullet explaining <code>D1</code> cache.</li></ul></li>
          </ul>
          <table>
            <thead><tr><th>Concept</th><th>Summary</th></tr></thead>
            <tbody><tr><td>Isolate</td><td>Lightweight V8 execution context.</td></tr></tbody>
          </table>
        </div>
      </article>
    </div>
  `;
  return document.querySelector<HTMLElement>('.md-content')!;
}

describe('DOM segment extraction and safe translation rendering', () => {
  it('extracts only eligible English prose segments with code/math placeholders and skips code/math/Chinese/images', () => {
    const content = buildFixture();
    const segments = extractTranslatableSegments(content);
    const texts = segments.map((s) => s.sourceText);

    expect(texts).toContain('Understanding Workers');
    expect(texts).toContain('Cloudflare Workers execute {{C0}} handlers with {{M0}} cold start.');
    expect(texts).toContain('Design for failure from day one.');
    expect(texts).toContain('Tight list item using {{C0}} storage.');
    expect(texts).toContain('Nested bullet explaining {{C0}} cache.');
    expect(texts).toContain('Lightweight V8 execution context.');

    expect(texts.some((t) => t.includes('纯中文'))).toBe(false);
    expect(texts.some((t) => t.includes('English comment inside code'))).toBe(false);
    expect(texts.some((t) => t.includes('E = mc^2'))).toBe(false);
  });

  it('restores inline code/math safely and treats HTML/script in model output as literal text', () => {
    const content = buildFixture();
    const segments = extractTranslatableSegments(content);
    const para = segments.find((s) => s.sourceText.includes('{{C0}} handlers with {{M0}}'))!;

    renderSegmentTranslation(
      para,
      { status: 'done', translated: 'Workers 使用 {{C0}} 和 {{M0}} 处理请求。<script>alert(1)</script><img src=x onerror=alert(1)>' },
      'bilingual',
    );

    const tr = para.hostEl;
    expect(tr.querySelector('script')).toBeNull();
    expect(tr.querySelector('img')).toBeNull();
    expect(tr.querySelector('code')?.textContent).toBe('fetch()');
    expect(tr.querySelector('.katex')?.textContent).toBe('O(1)');
    expect(tr.textContent).toContain('<script>alert(1)</script>');
  });

  it('preserves tagBlocks IDs, annotation highlights, and selection offsets across bilingual & translated modes', () => {
    const content = buildFixture();
    tagBlocks(content);
    const initialBlockIds = Array.from(content.children)
      .filter((el) => el.hasAttribute('data-block-id'))
      .map((el) => el.getAttribute('data-block-id'));

    const ulBlock = content.querySelector<HTMLElement>('ul[data-block-id]')!;
    const beforeNestedOffset = (ulBlock.textContent ?? '').indexOf('Nested');
    const segments = extractTranslatableSegments(content);
    for (const seg of segments) {
      renderSegmentTranslation(seg, { status: 'done', translated: `中文译文：${seg.sourceText}` }, 'bilingual');
    }
    setTranslationDisplayMode(content, segments, 'bilingual');

    // Re-running tagBlocks must produce the exact same block IDs in the exact same order.
    tagBlocks(content);
    const afterBlockIds = Array.from(content.querySelectorAll(':scope > [data-block-id]')).map((el) =>
      el.getAttribute('data-block-id'),
    );
    expect(afterBlockIds).toEqual(initialBlockIds);

    // Highlight annotation inside the tight <ul> block must match the exact original offset despite nested .md-tr nodes.
    const tightText = 'Tight list item using R2 storage.';
    const startOffset = tightText.indexOf('R2 storage');
    const annotation: Annotation = {
      id: 'ann-1',
      docPath: 'clips/a.md',
      docKind: 'markdown',
      targetType: 'text',
      blockAnchor: ulBlock.getAttribute('data-block-id')!,
      startOffset,
      endOffset: startOffset + 'R2 storage'.length,
      quote: 'R2 storage',
      prefix: 'using ',
      suffix: '.',
      assetKey: '',
      color: 'yellow',
      note: '',
      qa: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const res = applyAnnotationHighlights(ulBlock, [annotation]);
    expect(res.unresolved).toHaveLength(0);
    const highlighted = Array.from(ulBlock.querySelectorAll('mark.reader-highlight'))
      .map((m) => m.textContent)
      .join('');
    expect(highlighted).toBe('R2 storage');

    // Selecting inside a .md-tr translation block returns canCollect=false (for Copy / Ask AI) with paired original context.
    const trNode = content.querySelector<HTMLElement>('[data-bilingual-tr]')!;
    const trText = trNode.firstChild!;
    const sel = window.getSelection()!;
    const trRange = document.createRange();
    trRange.setStart(trText, 0);
    trRange.setEnd(trText, 4);
    sel.removeAllRanges();
    sel.addRange(trRange);
    const trInfo = readSelection('markdown');
    expect(trInfo).not.toBeNull();
    expect(trInfo?.canCollect).toBe(false);
    expect(trInfo?.payload.quote).toBe('中文译文');
    expect(trInfo?.payload.surroundingText).toContain('Understanding Workers');

    // Selecting text inside the NESTED <li> (which comes AFTER the first <li>'s .md-tr node)
    // must still produce the exact same offset as before translation was mounted.
    const nestedOrigSpan = ulBlock.querySelectorAll<HTMLElement>('.md-tr-orig')[1]!;
    const nestedTextNode = nestedOrigSpan.firstChild!;
    const goodRange = document.createRange();
    goodRange.setStart(nestedTextNode, 0);
    goodRange.setEnd(nestedTextNode, 6); // "Nested"
    sel.removeAllRanges();
    sel.addRange(goodRange);
    const info = readSelection('markdown');
    expect(info?.payload.quote).toBe('Nested');
    expect(info?.payload.startOffset).toBe(beforeNestedOffset);
    expect(info?.payload.endOffset).toBe(beforeNestedOffset + 6);

    // Cleanup removes all injected .md-tr nodes cleanly.
    clearTranslationDom(content);
    expect(content.querySelectorAll('[data-bilingual-tr]')).toHaveLength(0);
  });

  it('falls back to visible sibling translation block when measuring progress in translated-only mode', () => {
    const content = buildFixture();
    const scroller = document.querySelector<HTMLElement>('.article-scroll')!;
    tagBlocks(content);
    const segments = extractTranslatableSegments(content);
    const pSeg = segments.find((s) => s.kind === 'paragraph')!;
    renderSegmentTranslation(pSeg, { status: 'done', translated: '这是一段中文译文。' }, 'translated');
    setTranslationDisplayMode(content, segments, 'translated');

    // Simulate display:none on hidden original block (height 0) while sibling .md-tr has real geometry.
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 800, width: 800, height: 800, x: 0, y: 0, toJSON() {} });
    Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true });
    const children = Array.from(content.children) as HTMLElement[];
    children.forEach((child, idx) => {
      const y = 300 + idx * 80;
      child.getBoundingClientRect = () => ({ top: y, bottom: y + 60, left: 0, right: 600, width: 600, height: 60, x: 0, y, toJSON() {} });
    });
    const h1 = content.querySelector<HTMLElement>('h1')!;
    h1.getBoundingClientRect = () => ({ top: -100, bottom: -60, left: 0, right: 600, width: 600, height: 40, x: 0, y: -100, toJSON() {} });
    pSeg.sourceEl.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} });
    pSeg.hostEl.getBoundingClientRect = () => ({ top: 60, bottom: 160, left: 0, right: 600, width: 600, height: 100, x: 0, y: 60, toJSON() {} });

    const m = measureScroller(scroller, 'markdown');
    expect(m.anchor).toBe(pSeg.sourceEl.getAttribute('data-block-id'));
    expect(m.fraction).toBe(0.2);

    // restoreScroller in translated-only mode should also target the visible sibling translation block.
    scroller.scrollTop = 0;
    const restored = restoreScroller(scroller, 'markdown', {
      path: 'clips/a.md',
      kind: 'markdown',
      anchor: pSeg.sourceEl.getAttribute('data-block-id')!,
      index: 1,
      fraction: 0.5,
      total: 10,
      updatedAt: 1,
      device: 'test',
    });
    expect(restored).toBe(true);
    // block.top=60, lineOffset=80, fraction=0.5*100=50 => targetScroll = 0 + (60 - 80) + 50 = 30
    expect(scroller.scrollTop).toBe(30);
  });

  it('keeps task-list checkboxes visible in translated mode and strips annotation marks cloned inside code placeholders', () => {
    document.body.innerHTML = `
      <div class="md-content">
        <ul class="contains-task-list">
          <li class="task-list-item"><input class="task-list-item-checkbox" type="checkbox" checked disabled> Enable <code><mark class="reader-highlight" data-text-mark="annotation" data-annotation-id="ann-9">Workers</mark></code> caching.</li>
        </ul>
        <ol><li><p>Loose ordered item in English.</p></li></ol>
      </div>
    `;
    const content = document.querySelector<HTMLElement>('.md-content')!;
    const segments = extractTranslatableSegments(content);
    expect(segments).toHaveLength(2);

    const taskSeg = segments[0]!;
    renderSegmentTranslation(taskSeg, { status: 'done', translated: '启用 {{C0}} 缓存。' }, 'translated');
    setTranslationDisplayMode(content, segments, 'translated');

    const checkbox = content.querySelector<HTMLInputElement>('input.task-list-item-checkbox')!;
    expect(checkbox.closest('.md-tr-orig')).toBeNull();
    expect(checkbox.closest('[data-tr-orig-hidden="1"]')).toBeNull();

    // Cloned <code> inside .md-tr must NOT contain duplicated [data-annotation-id] marks.
    expect(taskSeg.hostEl.querySelector('[data-annotation-id]')).toBeNull();
    expect(taskSeg.hostEl.querySelector('code')?.textContent).toBe('Workers');
  });
});
