import { describe, expect, it } from 'vitest';
import {
  buildClipsViewUrl,
  buildReaderUrl,
  parseClipNavState,
  parseReaderLocation,
} from '../src/client/url';

describe('parseReaderLocation', () => {
  it('reads a valid file parameter and hash', () => {
    expect(parseReaderLocation('?file=docs%2Frust%2Fch1.md', '#第二节')).toEqual({
      file: 'docs/rust/ch1.md',
      hash: '第二节',
    });
  });

  it('returns null file for missing, empty or invalid paths', () => {
    expect(parseReaderLocation('', '')).toEqual({ file: null, hash: null });
    expect(parseReaderLocation('?file=', '')).toEqual({ file: null, hash: null });
    expect(parseReaderLocation('?file=../secret.md', '')).toEqual({ file: null, hash: null });
    expect(parseReaderLocation('?file=%2Fabs.md', '')).toEqual({ file: null, hash: null });
  });

  it('ignores a bare hash prefix and trims whitespace', () => {
    expect(parseReaderLocation('?file=%20docs%2Fa.md%20', '#')).toEqual({ file: 'docs/a.md', hash: null });
    expect(parseReaderLocation('?file=a.md', '#sec')).toEqual({ file: 'a.md', hash: 'sec' });
  });
});

describe('buildReaderUrl', () => {
  it('encodes the file path and optional hash', () => {
    expect(buildReaderUrl('docs/rust/ch1.md')).toBe('/?file=docs%2Frust%2Fch1.md');
    expect(buildReaderUrl('docs/rust/ch1.md', '第二节')).toBe('/?file=docs%2Frust%2Fch1.md#第二节');
    expect(buildReaderUrl('中文 目录/图 1.md', 'sec')).toBe(
      '/?file=%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95%2F%E5%9B%BE%201.md#sec',
    );
  });

  it('round-trips through parseReaderLocation', () => {
    const url = buildReaderUrl('docs/图 1 (100%).md', '章节');
    const [path, hash] = url.split('#');
    expect(parseReaderLocation(`?${path?.slice(2)}`, `#${hash ?? ''}`)).toEqual({
      file: 'docs/图 1 (100%).md',
      hash: '章节',
    });
  });

  it('builds and parses clip library view URLs and reader clipTag context (including CI/CD slashes)', () => {
    const libUrl = buildClipsViewUrl({ tags: ['AI', 'CI/CD'] });
    expect(libUrl).toBe('/?view=clips&tag=AI&tag=CI%2FCD');
    expect(parseClipNavState(libUrl.slice(1))).toEqual({
      shelfView: 'clips',
      libraryTags: ['AI', 'CI/CD'],
      libraryUntagged: false,
      readerClipTag: null,
      readerClipUntagged: false,
      readerClipArchived: false,
    });

    const untaggedUrl = buildClipsViewUrl({ untagged: true });
    expect(parseClipNavState(untaggedUrl.slice(1))).toMatchObject({
      shelfView: 'clips',
      libraryTags: [],
      libraryUntagged: true,
    });

    const readerUrl = buildReaderUrl('剪藏/a.md', undefined, { tag: 'CI/CD', archived: true });
    expect(readerUrl).toBe('/?file=%E5%89%AA%E8%97%8F%2Fa.md&clipTag=CI%2FCD&clipArchived=1');
    expect(parseClipNavState(readerUrl.slice(1))).toMatchObject({
      readerClipTag: 'CI/CD',
      readerClipUntagged: false,
      readerClipArchived: true,
    });
  });
});
