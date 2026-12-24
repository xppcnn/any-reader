// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/client/viewers/md-renderer';

function dom(html: string): HTMLElement {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div;
}

describe('renderMarkdown math', () => {
  it('renders inline and block KaTeX formulas including LaTeX delimiters', () => {
    const source = '正文 $Q = \\lfloor N/2 \\rfloor + 1$ 与 \\(a^2+b^2=c^2\\) 结束。\n\n$$\n\\frac{a}{b}\n$$\n\n\\[\n\\sum_{i=1}^{n} i\n\\]\n';
    const result = renderMarkdown(source, { docPath: 'docs/math.md' });
    expect(dom(result.html).querySelectorAll('.katex').length).toBe(4);
    expect(dom(result.html).querySelectorAll('.katex-display').length).toBe(2);
    expect(result.html).not.toContain('$$');
  });

  it('renders read-only disabled checkboxes for task lists', () => {
    const result = renderMarkdown('- [x] 已完成\n- [ ] 待办\n', { docPath: 'docs/tasks.md' });
    const inputs = [...dom(result.html).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(inputs).toHaveLength(2);
    expect(inputs.every((input) => input.disabled)).toBe(true);
  });

  it('does not treat currency amounts as math', () => {
    const result = renderMarkdown('Price $10 and $20 only, or $5-$6 today.', { docPath: 'docs/money.md' });
    expect(result.html).not.toContain('class="katex"');
    expect(result.html).toContain('$10');
    expect(result.html).toContain('$20');
  });
});

describe('renderMarkdown CJK emphasis', () => {
  it('renders emphasis next to CJK punctuation without spaces', () => {
    const single = renderMarkdown('图标*（尤其是实心图标）*通常相当“重”。', { docPath: 'docs/cjk.md' });
    expect(single.html).toContain('<em>（尤其是实心图标）</em>');
    expect(single.html).not.toContain('*');
    const strong = renderMarkdown('图标**（尤其是实心图标）**通常相当“重”。', { docPath: 'docs/cjk.md' });
    expect(strong.html).toContain('<strong>（尤其是实心图标）</strong>');
    expect(strong.html).not.toContain('*');
  });

  it('renders strikethrough next to CJK punctuation without spaces', () => {
    const result = renderMarkdown('图标~~（尤其是实心图标）~~通常', { docPath: 'docs/cjk.md' });
    expect(result.html).toContain('<s>（尤其是实心图标）</s>');
    expect(result.html).not.toContain('~~');
  });

  it('renders emphasis around CJK punctuation followed by Latin text', () => {
    const result = renderMarkdown('图标*（重点）*abc', { docPath: 'docs/cjk.md' });
    expect(result.html).toContain('<em>（重点）</em>');
  });

  it('recognizes iteration marks and bopomofo as CJK characters', () => {
    const iteration = renderMarkdown('々*（重点）*々', { docPath: 'docs/cjk.md' });
    expect(iteration.html).toContain('<em>（重点）</em>');
    const bopomofo = renderMarkdown('ㄅ*（重点）*ㄅ', { docPath: 'docs/cjk.md' });
    expect(bopomofo.html).toContain('<em>（重点）</em>');
  });

  it('handles nested emphasis around CJK punctuation', () => {
    const result = renderMarkdown('中文**粗*（斜）*粗**中文', { docPath: 'docs/cjk.md' });
    expect(result.html).toContain('<strong>粗<em>（斜）</em>粗</strong>');
  });

  it('closes bold ending with fullwidth period when followed by CJK text', () => {
    const source =
      'handle 的意思是：**我知道它存在，也知道怎么取，但我现在不把它展开。**这样做的好处是，context 窗口变成了一个类似虚拟内存的系统。';
    const result = renderMarkdown(source, { docPath: 'docs/cjk.md' });
    expect(result.html).toContain('<strong>我知道它存在，也知道怎么取，但我现在不把它展开。</strong>这样做');
    expect(result.html).not.toContain('**');
  });

  it('keeps non-flanking asterisks literal', () => {
    const result = renderMarkdown('2 * 3 = 6', { docPath: 'docs/math.md' });
    expect(result.html).toContain('2 * 3 = 6');
  });
});

describe('renderMarkdown code and mermaid', () => {
  it('turns mermaid fences into escaped placeholders and flags hasMermaid', () => {
    const result = renderMarkdown('```mermaid\nflowchart LR\n  A --> B & "<script>"\n```\n', {
      docPath: 'docs/diagram.md',
    });
    expect(result.hasMermaid).toBe(true);
    const block = dom(result.html).querySelector('.mermaid-block');
    expect(block).not.toBeNull();
    expect(decodeURIComponent(block?.getAttribute('data-mermaid-source') ?? '')).toBe(
      'flowchart LR\n  A --> B & "<script>"\n',
    );
    expect(result.html).not.toContain('<script>');
  });

  it('highlights fenced code with a code block container', () => {    const result = renderMarkdown('```js\nconst x = 1;\n```\n', { docPath: 'docs/code.md' });
    expect(result.hasMermaid).toBe(false);
    const container = dom(result.html);
    expect(container.querySelector('.codeblock pre code')).not.toBeNull();
    expect(container.querySelector('.codeblock .hljs')).not.toBeNull();
    expect(container.querySelector('[data-copy-code]')).not.toBeNull();
  });

  it('leaves plain fenced code escaped when language is unknown', () => {
    const result = renderMarkdown('```\n<b>x</b>\n```\n', { docPath: 'docs/code.md' });
    expect(dom(result.html).textContent).toContain('<b>x</b>');
    expect(result.html).not.toContain('<b>x</b>');
  });

  it('does not rewrite bare-space link text inside inline code or fenced code', () => {
    const inline = renderMarkdown('`![x](./a b.png)` and [ok](./c.md)', { docPath: 'docs/code.md' });
    expect(inline.html).toContain('![x](./a b.png)');
    expect(inline.html).toContain('data-internal-md="docs/c.md"');
    const fenced = renderMarkdown('```\n![x](./a b.png)\n```\n', { docPath: 'docs/code.md' });
    expect(fenced.html).toContain('![x](./a b.png)');
  });
});

describe('renderMarkdown relative path rewriting', () => {
  const docPath = 'docs/rust/ch1.md';

  it('rewrites markdown and raw HTML images, including unicode, spaces and percent signs', () => {
    const source = [
      '![图](../img/图 1 (100%).png)',
      '',
      '<img src="../img/raw image.png" alt="raw">',
      '',
      '![外部](https://example.com/x.png)',
      '',
      '![内联](data:image/png;base64,AAAA)',
      '',
      '![越出](../../../escape.png)',
    ].join('\n');
    const result = renderMarkdown(source, { docPath });
    const imgs = [...dom(result.html).querySelectorAll('img')];
    expect(imgs).toHaveLength(5);
    expect(imgs[0]?.getAttribute('src')).toBe('/api/file?path=docs%2Fimg%2F%E5%9B%BE%201%20(100%25).png');
    expect(imgs[0]?.getAttribute('loading')).toBe('lazy');
    expect(imgs[0]?.getAttribute('decoding')).toBe('async');
    expect(imgs[1]?.getAttribute('src')).toBe('/api/file?path=docs%2Fimg%2Fraw%20image.png');
    expect(imgs[1]?.getAttribute('loading')).toBe('lazy');
    expect(imgs[2]?.getAttribute('src')).toBe('https://example.com/x.png');
    expect(imgs[3]?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(imgs[4]?.getAttribute('src')).toBe('../../../escape.png');
  });

  it('marks reader-supported relative links as internal with hash, keeps unsupported downloads on /api/file and hardens external links', () => {
    const source = [
      '[下一章](./ch2.md#第二节)',
      '',
      '[参考 PDF](../files/a.pdf)',
      '',
      '[压缩包](../files/archive.zip)',
      '',
      '<a href="./ch3.md">raw link</a>',
      '',
      '[外链](https://example.com/a)',
      '',
      '[页内](#section)',
      '',
      '[邮件](mailto:a@b.c)',
    ].join('\n');
    const result = renderMarkdown(source, { docPath });
    const links = [...dom(result.html).querySelectorAll('a')];

    expect(links[0]?.getAttribute('href')).toBe('/?file=docs%2Frust%2Fch2.md#第二节');
    expect(links[0]?.getAttribute('data-internal-md')).toBe('docs/rust/ch2.md');
    expect(links[0]?.getAttribute('data-internal-hash')).toBe('第二节');

    expect(links[1]?.getAttribute('href')).toBe('/?file=docs%2Ffiles%2Fa.pdf');
    expect(links[1]?.getAttribute('data-internal-md')).toBe('docs/files/a.pdf');

    expect(links[2]?.getAttribute('href')).toBe('/api/file?path=docs%2Ffiles%2Farchive.zip');
    expect(links[2]?.getAttribute('data-internal-md')).toBeNull();

    expect(links[3]?.getAttribute('data-internal-md')).toBe('docs/rust/ch3.md');
    expect(links[3]?.getAttribute('href')).toBe('/?file=docs%2Frust%2Fch3.md');

    const external = links[4];
    expect(external?.getAttribute('href')).toBe('https://example.com/a');
    expect(external?.getAttribute('target')).toBe('_blank');
    expect(external?.getAttribute('rel')).toBe('noopener noreferrer');

    expect(links[5]?.getAttribute('href')).toBe('#section');
    expect(links[5]?.getAttribute('target')).toBeNull();

    expect(links[6]?.getAttribute('href')).toBe('mailto:a@b.c');
  });
});

describe('renderMarkdown sanitisation', () => {
  it('strips scripts, event handlers and javascript: links while keeping KaTeX and data attributes', () => {
    const source = [
      '<script>window.pwned = 1</script>',
      '',
      '<img src="x" onerror="alert(1)">',
      '',
      '<a href="javascript:alert(1)">bad</a>',
      '',
      '<iframe src="https://evil.example"></iframe>',
      '',
      '行内 $a^2$ 与 [内部](./b.md)',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
    ].join('\n');
    const result = renderMarkdown(source, { docPath: 'docs/xss.md' });
    expect(result.html).not.toContain('<script');
    expect(result.html).not.toContain('onerror');
    expect(result.html).not.toContain('javascript:');
    expect(result.html).not.toContain('<iframe');
    expect(result.html).toContain('class="katex"');
    const container = dom(result.html);
    expect(container.querySelector('a[data-internal-md="docs/b.md"]')).not.toBeNull();
    expect(decodeURIComponent(container.querySelector('.mermaid-block')?.getAttribute('data-mermaid-source') ?? '')).toContain(
      'graph TD',
    );
  });
});

describe('renderMarkdown frontmatter and toc', () => {
  it('returns frontmatter separately and builds a unique toc for h1-h3 only', () => {
    const source = [
      '---',
      'title: 元信息标题',
      'tags: [a, b]',
      '---',
      '# 一级标题',
      '',
      '## 第二节 Section',
      '',
      '### 子节',
      '',
      '#### 太深',
      '',
      '## 第二节 Section',
    ].join('\n');
    const result = renderMarkdown(source, { docPath: 'docs/toc.md' });
    expect(result.frontmatter?.title).toBe('元信息标题');
    expect(result.html).not.toContain('元信息标题');
    expect(result.toc.map((item) => item.level)).toEqual([1, 2, 3, 2]);
    expect(result.toc.map((item) => item.text)).toEqual(['一级标题', '第二节 Section', '子节', '第二节 Section']);
    expect(result.toc[0]?.id).toBe('一级标题');
    expect(result.toc[1]?.id).toBe('第二节-section');
    expect(result.toc[3]?.id).not.toBe(result.toc[1]?.id);
    expect(result.toc[3]?.id.startsWith('第二节-section')).toBe(true);
    expect(dom(result.html).querySelector('h4')?.id).toBeFalsy();
    const headings = [...dom(result.html).querySelectorAll('h1,h2,h3')].map((h) => h.id);
    expect(headings).toEqual(result.toc.map((item) => item.id));
  });
});
