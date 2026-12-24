import { describe, expect, it, vi } from 'vitest';
import { bookCrumb, buildShelfBooks, countDirectDocs, formatFolderCountLabel, resolveFirstDoc, selectRecentDocs, stripExtension } from '../src/client/bookshelf';
import type { ProgressEntry, TreeResponse } from '../src/shared/types';

const tree = (prefix: string, folders: string[], files: Array<[string, number?]>): TreeResponse => ({
  prefix,
  folders: folders.map((name) => ({ name, path: `${prefix}${name}/` })),
  files: files.map(([name, size]) => ({ name, path: `${prefix}${name}`, size: size ?? 10 })),
  truncated: false,
});

describe('stripExtension', () => {
  it('removes the last extension only when there is a name before it', () => {
    expect(stripExtension('README.md')).toBe('README');
    expect(stripExtension('01｜范式之变.md')).toBe('01｜范式之变');
    expect(stripExtension('a.b.md')).toBe('a.b');
    expect(stripExtension('.hidden')).toBe('.hidden');
    expect(stripExtension('README')).toBe('README');
  });
});

describe('buildShelfBooks', () => {
  it('lists folders first then root files, each as a book', () => {
    const books = buildShelfBooks(
      tree('', ['Agent设计模式之美', 'rust'], [['README.md', 962], ['notes.txt', 12]]),
    );
    expect(books).toEqual([
      { kind: 'folder', name: 'Agent设计模式之美', path: 'Agent设计模式之美/', title: 'Agent设计模式之美' },
      { kind: 'folder', name: 'rust', path: 'rust/', title: 'rust' },
      { kind: 'file', name: 'README.md', path: 'README.md', title: 'README', size: 962 },
      { kind: 'file', name: 'notes.txt', path: 'notes.txt', title: 'notes', size: 12 },
    ]);
  });

  it('returns an empty shelf for an empty bucket', () => {
    expect(buildShelfBooks(tree('', [], []))).toEqual([]);
  });
});

describe('countDirectDocs', () => {
  it('counts direct files only', () => {
    expect(countDirectDocs(tree('book/', ['sub'], [['01.md'], ['02.md']]))).toBe(2);
  });

  it('formats folder summary labels cleanly for nested subfolder books', () => {
    expect(formatFolderCountLabel({ files: 0, folders: 3 })).toBe('3 个子目录');
    expect(formatFolderCountLabel({ files: 2, folders: 3 })).toBe('2 篇文档 · 3 个子目录');
    expect(formatFolderCountLabel({ files: 5, folders: 0 })).toBe('5 篇文档');
    expect(formatFolderCountLabel({ files: 0, folders: 0 })).toBe('0 篇文档');
  });
});

describe('resolveFirstDoc', () => {
  it('returns the first direct file of the folder', async () => {
    const fetchTree = vi.fn(async (prefix: string) =>
      prefix === 'book/' ? tree('book/', ['sub'], [['01.md'], ['02.md']]) : tree(prefix, [], []),
    );
    await expect(resolveFirstDoc('book/', fetchTree)).resolves.toBe('book/01.md');
    expect(fetchTree).toHaveBeenCalledTimes(1);
  });

  it('descends into subfolders in natural order when a folder has no direct files', async () => {
    const fetchTree = vi.fn(async (prefix: string) => {
      if (prefix === 'book/') return tree('book/', ['part1', 'part2'], []);
      if (prefix === 'book/part1/') return tree('book/part1/', ['intro'], []);
      if (prefix === 'book/part1/intro/') return tree('book/part1/intro/', [], [['00.md'], ['01.md']]);
      return tree(prefix, [], []);
    });
    await expect(resolveFirstDoc('book/', fetchTree)).resolves.toBe('book/part1/intro/00.md');
  });

  it('returns null when nothing readable exists', async () => {
    const fetchTree = vi.fn(async (prefix: string) => tree(prefix, [], []));
    await expect(resolveFirstDoc('empty/', fetchTree)).resolves.toBeNull();
  });
});

describe('bookCrumb', () => {
  it('splits a nested doc into book name and file name', () => {
    expect(bookCrumb('Agent设计模式之美/01｜范式之变.md')).toEqual({
      bookName: 'Agent设计模式之美',
      fileName: '01｜范式之变.md',
    });
    expect(bookCrumb('README.md')).toEqual({ bookName: null, fileName: 'README.md' });
    expect(bookCrumb(null)).toEqual({ bookName: null, fileName: '' });
  });
});

describe('selectRecentDocs', () => {
  const mk = (path: string, updatedAt: number, index = 2, fraction = 0.2): ProgressEntry => ({
    path,
    kind: 'markdown',
    anchor: 'block-2',
    index,
    fraction,
    total: 10,
    updatedAt,
    device: 'Test',
  });

  it('returns up to limit started docs sorted by updatedAt desc while ignoring unstarted or hidden paths', () => {
    const entries = [
      mk('book/old.md', 100),
      mk('book/unstarted.md', 900, 0, 0.01),
      mk('book/.assets/hidden.md', 950),
      mk('book/newest.md', 800),
      mk('README.md', 700),
      mk('rust/ch2.md', 600),
    ];
    expect(selectRecentDocs(entries, 3).map((e) => e.path)).toEqual(['book/newest.md', 'README.md', 'rust/ch2.md']);
  });
});
