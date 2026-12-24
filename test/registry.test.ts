import { describe, expect, it } from 'vitest';
import { isPdfPath, viewerKindFor } from '../src/client/viewers/registry';
import { highlightCode, languageForPath } from '../src/client/viewers/highlight';

describe('viewerKindFor', () => {
  it('maps markdown extensions', () => {
    expect(viewerKindFor('notes.md')).toBe('markdown');
    expect(viewerKindFor('dir/README.MD')).toBe('markdown');
    expect(viewerKindFor('a.markdown')).toBe('markdown');
    expect(viewerKindFor('x.mdx')).toBe('markdown');
  });

  it('maps plain text and code extensions', () => {
    for (const path of [
      'a.txt',
      'config.json',
      'x.yaml',
      'x.yml',
      'x.toml',
      'x.xml',
      'data.csv',
      'index.ts',
      'run.sh',
      'main.py',
      'notes.log',
    ]) {
      expect(viewerKindFor(path), path).toBe('text');
    }
  });

  it('routes pdf and images to their viewers and keeps other binary types unsupported', () => {
    expect(viewerKindFor('paper.pdf')).toBe('pdf');
    for (const path of ['img/a.png', 'photo.JPG', 'diagram.svg', 'pic.webp']) {
      expect(viewerKindFor(path), path).toBe('image');
    }
    for (const path of ['book.epub', 'archive.zip', 'README']) {
      expect(viewerKindFor(path), path).toBe('unsupported');
    }
    expect(isPdfPath('paper.pdf')).toBe(true);
    expect(isPdfPath('paper.PDF')).toBe(true);
    expect(isPdfPath('a.md')).toBe(false);
  });
});

describe('languageForPath and highlightCode', () => {
  it('maps code extensions to highlight.js language names', () => {
    expect(languageForPath('main.go')).toBe('go');
    expect(languageForPath('a.tsx')).toBe('typescript');
    expect(languageForPath('a.jsx')).toBe('javascript');
    expect(languageForPath('deploy.sh')).toBe('bash');
    expect(languageForPath('config.yml')).toBe('yaml');
    expect(languageForPath('script.rb')).toBeUndefined();
    expect(languageForPath('a.unknown')).toBeUndefined();
    expect(languageForPath('Makefile')).toBeUndefined();
  });

  it('highlights known languages and escapes code', () => {
    const html = highlightCode('const x = 1;', 'javascript');
    expect(html).not.toBeNull();
    expect(html).toContain('hljs-keyword');
    expect(highlightCode('x', 'nonexistent')).toBeNull();
    const escaped = highlightCode('const s = "<script>";', 'javascript');
    expect(escaped).not.toContain('<script>');
  });
});
