import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectFiles,
  globToRegExp,
  normalizePrefix,
  parseUploadArgs,
  planUpload,
} from '../scripts/upload-to-r2.mjs';

const tempDirs: string[] = [];

function makeTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'upload-r2-'));
  tempDirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('globToRegExp', () => {
  it('matches *.md only at the top level', () => {
    const re = globToRegExp('*.md');
    expect(re.test('a.md')).toBe(true);
    expect(re.test('dir/a.md')).toBe(false);
    expect(re.test('a.mdx')).toBe(false);
  });

  it('handles ** across segments', () => {
    expect(globToRegExp('images/**').test('images/a.jpg')).toBe(true);
    expect(globToRegExp('images/**').test('images/980729/b.jpg')).toBe(true);
    expect(globToRegExp('images/**').test('images')).toBe(false);
    expect(globToRegExp('**/*.md').test('a.md')).toBe(true);
    expect(globToRegExp('**/*.md').test('a/b/c.md')).toBe(true);
  });

  it('escapes regex metacharacters and supports ?', () => {
    const re = globToRegExp('图 (100%)?.md');
    expect(re.test('图 (100%)1.md')).toBe(true);
    expect(re.test('图 (100%)x.md')).toBe(true);
    expect(re.test('图 (100%)12.md')).toBe(false);
    expect(globToRegExp('a+b[1].md').test('a+b[1].md')).toBe(true);
  });
});

describe('normalizePrefix', () => {
  it('trims slashes, whitespace and collapses duplicate slashes', () => {
    expect(normalizePrefix('')).toBe('');
    expect(normalizePrefix(' / ')).toBe('');
    expect(normalizePrefix('/Agent设计模式之美/')).toBe('Agent设计模式之美');
    expect(normalizePrefix('a//b/')).toBe('a/b');
  });

  it('rejects parent references, backslashes and control characters', () => {
    expect(() => normalizePrefix('a/../b')).toThrow();
    expect(() => normalizePrefix('a\\b')).toThrow();
    expect(() => normalizePrefix('a\nb')).toThrow();
  });
});

describe('parseUploadArgs', () => {
  it('applies defaults for a source directory', () => {
    const opts = parseUploadArgs(['./notes']);
    expect(opts).toMatchObject({
      sourceDir: './notes',
      prefix: '',
      bucket: 'any-reader-files',
      remote: true,
      include: ['**'],
      exclude: [],
      hidden: false,
      concurrency: 6,
      retries: 1,
      dryRun: false,
      verify: false,
    });
  });

  it('parses repeatable globs and scalar flags', () => {
    const opts = parseUploadArgs([
      'notes',
      '--prefix', 'Agent设计模式之美/',
      '--bucket', 'my-bucket',
      '--local',
      '--include', '*.md',
      '--include', 'images/**',
      '--exclude', '**/*.tmp',
      '--hidden',
      '--concurrency', '8',
      '--retries', '0',
      '--dry-run',
      '--verify',
    ]);
    expect(opts).toMatchObject({
      prefix: 'Agent设计模式之美',
      bucket: 'my-bucket',
      remote: false,
      include: ['*.md', 'images/**'],
      exclude: ['**/*.tmp'],
      hidden: true,
      concurrency: 8,
      retries: 0,
      dryRun: true,
      verify: true,
    });
  });

  it('rejects missing source, unknown flags and bad numbers', () => {
    expect(() => parseUploadArgs([])).toThrow();
    expect(() => parseUploadArgs(['notes', '--nope'])).toThrow();
    expect(() => parseUploadArgs(['notes', '--concurrency', '0'])).toThrow();
    expect(() => parseUploadArgs(['notes', '--concurrency', 'abc'])).toThrow();
    expect(() => parseUploadArgs(['notes', '--prefix'])).toThrow();
  });
});

describe('collectFiles', () => {
  const tree = {
    '01.md': '# one',
    'images/a.jpg': 'a',
    'images/980729/b.png': 'b',
    'images/.DS_Store': 'junk',
    '.hidden/secret.md': '# secret',
    'notes.txt': 'txt',
  };

  it('walks recursively, skipping hidden entries by default, in sorted order', () => {
    const root = makeTree(tree);
    expect(collectFiles(root, { include: ['**'], exclude: [], hidden: false })).toEqual([
      '01.md',
      'images/980729/b.png',
      'images/a.jpg',
      'notes.txt',
    ]);
  });

  it('includes hidden entries when asked', () => {
    const root = makeTree(tree);
    expect(collectFiles(root, { include: ['**'], exclude: [], hidden: true })).toContain('.hidden/secret.md');
    expect(collectFiles(root, { include: ['**'], exclude: [], hidden: true })).toContain('images/.DS_Store');
  });

  it('applies include and exclude globs against relative POSIX paths', () => {
    const root = makeTree(tree);
    expect(
      collectFiles(root, { include: ['*.md', 'images/**'], exclude: ['images/**'], hidden: false }),
    ).toEqual(['01.md']);
    expect(collectFiles(root, { include: ['*.md', 'images/**'], exclude: [], hidden: false })).toEqual([
      '01.md',
      'images/980729/b.png',
      'images/a.jpg',
    ]);
  });
});

describe('planUpload', () => {
  it('maps files to bucket-prefixed keys and keeps unicode paths', () => {
    const root = makeTree({ '01｜范式 md.md': 'x', 'images/图 1 (100%).jpg': 'y' });
    const plan = planUpload({
      sourceDir: root,
      files: ['01｜范式 md.md', 'images/图 1 (100%).jpg'],
      prefix: 'Agent设计模式之美',
      bucket: 'any-reader-files',
    });
    expect(plan).toEqual([
      {
        rel: '01｜范式 md.md',
        abs: join(root, '01｜范式 md.md'),
        key: 'Agent设计模式之美/01｜范式 md.md',
        objectPath: 'any-reader-files/Agent设计模式之美/01｜范式 md.md',
      },
      {
        rel: 'images/图 1 (100%).jpg',
        abs: join(root, 'images/图 1 (100%).jpg'),
        key: 'Agent设计模式之美/images/图 1 (100%).jpg',
        objectPath: 'any-reader-files/Agent设计模式之美/images/图 1 (100%).jpg',
      },
    ]);
  });

  it('omits the prefix separator at the bucket root', () => {
    const root = makeTree({ 'a.md': 'x' });
    const [item] = planUpload({ sourceDir: root, files: ['a.md'], prefix: '', bucket: 'b' });
    expect(item).toMatchObject({ key: 'a.md', objectPath: 'b/a.md' });
  });
});
