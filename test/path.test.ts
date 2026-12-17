import { describe, expect, it } from 'vitest';
import {
  fileApiUrl,
  isExternalUrl,
  isPathAllowed,
  isValidKey,
  isValidPrefix,
  naturalCompare,
  resolveRelativeKey,
  safeDecode,
} from '../src/shared/path';

describe('isValidKey', () => {
  it('accepts ordinary and unicode keys with spaces and percent signs', () => {
    expect(isValidKey('docs/rust/ch1.md')).toBe(true);
    expect(isValidKey('中文 目录/文件 (100%).md')).toBe(true);
    expect(isValidKey('assets/图 1.png')).toBe(true);
  });

  it('rejects traversal, empty segments, leading/trailing slashes and forbidden chars', () => {
    for (const bad of [
      '',
      '/a.md',
      'a/',
      'a//b.md',
      './a.md',
      'a/../b.md',
      '../a.md',
      '..',
      '.',
      'a\\b.md',
      'a\0b.md',
      'a\nb.md',
      'a\u001fb.md',
      'a\u007fb.md',
    ]) {
      expect(isValidKey(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('isValidPrefix', () => {
  it('accepts root and trailing-slash prefixes', () => {
    expect(isValidPrefix('')).toBe(true);
    expect(isValidPrefix('docs/')).toBe(true);
    expect(isValidPrefix('docs/rust/')).toBe(true);
    expect(isValidPrefix('中文 目录/')).toBe(true);
  });

  it('rejects prefixes without trailing slash or with traversal', () => {
    for (const bad of ['docs', 'docs/rust', '/docs/', 'docs//', '../', 'docs/../', 'docs\\rust/', 'docs/./', 'a//b/']) {
      expect(isValidPrefix(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('isPathAllowed', () => {
  it('owner allows any valid key and rejects invalid paths', () => {
    expect(isPathAllowed('a/b.md', { role: 'owner' })).toBe(true);
    expect(isPathAllowed('../a/b.md', { role: 'owner' })).toBe(false);
  });

  it('file share allows exact key only', () => {
    const scope = { role: 'share', targetPrefix: 'docs/rust/ch1.md', targetType: 'file' } as const;
    expect(isPathAllowed('docs/rust/ch1.md', scope)).toBe(true);
    expect(isPathAllowed('docs/rust/ch2.md', scope)).toBe(false);
    expect(isPathAllowed('docs/rust/ch1.md/extra', scope)).toBe(false);
  });

  it('directory share requires trailing slash and blocks sibling-prefix bypass', () => {
    const scope = { role: 'share', targetPrefix: 'docs/rust/', targetType: 'directory' } as const;
    expect(isPathAllowed('docs/rust/a.md', scope)).toBe(true);
    expect(isPathAllowed('docs/rust/sub/b.md', scope)).toBe(true);
    expect(isPathAllowed('docs/rust-private/a.md', scope)).toBe(false);
    expect(isPathAllowed('docs/rust/', scope)).toBe(false);
    expect(isPathAllowed('docs/rust/a.md', { role: 'share', targetPrefix: 'docs/rust', targetType: 'directory' })).toBe(
      false,
    );
    expect(isPathAllowed('a.md', { role: 'share', targetPrefix: '', targetType: 'directory' })).toBe(false);
  });
});

describe('naturalCompare', () => {
  it('orders numeric suffixes naturally', () => {
    expect(['ch10.md', 'ch2.md', 'ch1.md'].sort(naturalCompare)).toEqual(['ch1.md', 'ch2.md', 'ch10.md']);
    expect(['a10b', 'a2b', 'a1b'].sort(naturalCompare)).toEqual(['a1b', 'a2b', 'a10b']);
    expect(['img10.png', 'img1.png', 'img2.png'].sort(naturalCompare)).toEqual(['img1.png', 'img2.png', 'img10.png']);
  });

  it('handles version-like names, zero padding and equality', () => {
    expect(naturalCompare('v1.2', 'v1.10')).toBeLessThan(0);
    expect(['file01', 'file1'].sort(naturalCompare)).toEqual(['file1', 'file01']);
    expect(naturalCompare('a', 'a')).toBe(0);
    expect(naturalCompare('1', 'a')).toBeLessThan(0);
  });

  it('is case-insensitive first, then deterministic', () => {
    expect(naturalCompare('Beta', 'alpha')).toBeGreaterThan(0);
    expect(naturalCompare('alpha', 'Alpha')).toBeGreaterThan(0);
  });
});

describe('safeDecode', () => {
  it('decodes valid escapes once and keeps literal percent text', () => {
    expect(safeDecode('%E5%9B%BE%201.png')).toBe('图 1.png');
    expect(safeDecode('100%.png')).toBe('100%.png');
    expect(safeDecode('%E0%A4%A')).toBe('%E0%A4%A');
  });
});

describe('isExternalUrl', () => {
  it('recognises external schemes and protocol-relative urls', () => {
    for (const url of ['http://x/a', 'HTTPS://x/a', 'mailto:a@b.c', 'data:image/png;base64,AA', '//cdn.x/a.js', 'tel:123']) {
      expect(isExternalUrl(url), url).toBe(true);
    }
    for (const url of ['./a.md', '../img/a.png', 'a/b', '#hash', '/abs.png']) {
      expect(isExternalUrl(url), url).toBe(false);
    }
  });
});

describe('resolveRelativeKey', () => {
  it('resolves ./ and ../ against the current document', () => {
    expect(resolveRelativeKey('docs/rust/ch1.md', '../img/a.png')).toEqual({ key: 'docs/img/a.png' });
    expect(resolveRelativeKey('docs/ch1.md', './img/a.png')).toEqual({ key: 'docs/img/a.png' });
    expect(resolveRelativeKey('docs/rust/ch1.md', 'sibling.md')).toEqual({ key: 'docs/rust/sibling.md' });
    expect(resolveRelativeKey('docs/ch1.md', '/assets/x.svg')).toEqual({ key: 'assets/x.svg' });
  });

  it('handles unicode, spaces and single-pass percent decoding', () => {
    expect(resolveRelativeKey('docs/ch1.md', 'img/图 1 (100%).png')).toEqual({ key: 'docs/img/图 1 (100%).png' });
    expect(resolveRelativeKey('docs/ch1.md', 'img/%E5%9B%BE%201.png')).toEqual({ key: 'docs/img/图 1.png' });
    expect(resolveRelativeKey('docs/ch1.md', '100%.png')).toEqual({ key: 'docs/100%.png' });
    expect(resolveRelativeKey('docs/ch1.md', 'a%2520b.png')).toEqual({ key: 'docs/a%20b.png' });
  });

  it('splits hash only for markdown links', () => {
    expect(resolveRelativeKey('docs/ch1.md', './ch2.md#第二节', { allowHash: true })).toEqual({
      key: 'docs/ch2.md',
      hash: '第二节',
    });
    expect(resolveRelativeKey('docs/ch1.md', 'img/a#1.png')).toEqual({ key: 'docs/img/a#1.png' });
  });

  it('returns null when escaping the bucket root, external urls or invalid inputs', () => {
    expect(resolveRelativeKey('docs/rust/ch1.md', '../../../x.png')).toBeNull();
    expect(resolveRelativeKey('docs/rust/ch1.md', '../../x.png')).toEqual({ key: 'x.png' });
    expect(resolveRelativeKey('docs/ch1.md', '../../x.png')).toBeNull();
    expect(resolveRelativeKey('docs/ch1.md', 'https://x/a.png')).toBeNull();
    expect(resolveRelativeKey('docs/ch1.md', 'data:image/png;base64,AA')).toBeNull();
    expect(resolveRelativeKey('docs/ch1.md', '//cdn.x/a.png')).toBeNull();
    expect(resolveRelativeKey('docs/ch1.md', 'a\\b.md')).toBeNull();
    expect(resolveRelativeKey('docs/ch1.md', '#only-hash', { allowHash: true })).toBeNull();
    expect(resolveRelativeKey('../escape.md', 'a.png')).toBeNull();
  });

  it('drops query strings and trims whitespace', () => {
    expect(resolveRelativeKey('docs/ch1.md', '  img/a.png?v=1  ')).toEqual({ key: 'docs/img/a.png' });
  });
});

describe('fileApiUrl', () => {
  it('encodes the key into the query parameter', () => {
    expect(fileApiUrl('docs/img/图 1.png')).toBe('/api/file?path=docs%2Fimg%2F%E5%9B%BE%201.png');
    expect(fileApiUrl('a/b%c.md')).toBe('/api/file?path=a%2Fb%25c.md');
  });
});
