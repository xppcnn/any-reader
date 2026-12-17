import { describe, expect, it } from 'vitest';
import { parseFrontmatter } from '../src/client/viewers/frontmatter';

describe('parseFrontmatter', () => {
  it('extracts title, date, inline tags and description from a leading block', () => {
    const source = [
      '---',
      'title: "Raft 笔记"',
      'date: 2026-03-14',
      'tags: [分布式, "Raft"]',
      'description: 共识算法摘要',
      '---',
      '# 正文',
      '',
      'hello',
    ].join('\n');
    const result = parseFrontmatter(source);
    expect(result.frontmatter).toMatchObject({
      title: 'Raft 笔记',
      date: '2026-03-14',
      tags: ['分布式', 'Raft'],
      description: '共识算法摘要',
    });
    expect(result.body).toBe('# 正文\n\nhello');
  });

  it('parses block lists, extra keys, comments and single quotes', () => {
    const source = ['---', '# comment', "title: 'Hello'", 'tags:', '  - rust', '  - "笔记"', 'author: me', '---', 'body'].join(
      '\n',
    );
    const result = parseFrontmatter(source);
    expect(result.frontmatter?.title).toBe('Hello');
    expect(result.frontmatter?.tags).toEqual(['rust', '笔记']);
    expect(result.frontmatter?.extra).toEqual({ author: 'me' });
    expect(result.body).toBe('body');
  });

  it('handles CRLF, BOM and an empty frontmatter block', () => {
    const crlf = parseFrontmatter('\uFEFF---\r\ntitle: CRLF\r\n---\r\nbody line');
    expect(crlf.frontmatter?.title).toBe('CRLF');
    expect(crlf.body).toBe('body line');

    const empty = parseFrontmatter('---\n---\nbody');
    expect(empty.frontmatter).not.toBeNull();
    expect(empty.frontmatter?.tags).toEqual([]);
    expect(empty.body).toBe('body');
  });

  it('ignores a horizontal rule later in the document', () => {
    const source = '# 标题\n\n---\n\ntitle: not frontmatter\n---\n';
    const result = parseFrontmatter(source);
    expect(result.frontmatter).toBeNull();
    expect(result.body).toBe(source);
  });

  it('leaves content untouched when the closing delimiter is missing', () => {
    const source = '---\ntitle: Broken\n# still body';
    const result = parseFrontmatter(source);
    expect(result.frontmatter).toBeNull();
    expect(result.body).toBe(source);
  });

  it('normalises a scalar tag to an array', () => {
    const result = parseFrontmatter('---\ntags: solo\n---\nbody');
    expect(result.frontmatter?.tags).toEqual(['solo']);
  });

  it('does not swallow document content between two --- lines when it is not YAML-ish metadata', () => {
    const prose = ['---', '这是一段普通正文。', '---', '继续'].join('\n');
    expect(parseFrontmatter(prose).frontmatter).toBeNull();
    expect(parseFrontmatter(prose).body).toBe(prose);

    const headingOnly = ['---', '# 只有标题', '---', '正文'].join('\n');
    expect(parseFrontmatter(headingOnly).frontmatter).toBeNull();
    expect(parseFrontmatter(headingOnly).body).toBe(headingOnly);

    const listOnly = ['---', '- item', '---', '正文'].join('\n');
    expect(parseFrontmatter(listOnly).frontmatter).toBeNull();
    expect(parseFrontmatter(listOnly).body).toBe(listOnly);
  });
});
