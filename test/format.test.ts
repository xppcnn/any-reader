import { describe, expect, it } from 'vitest';
import { estimateReadingMinutes, formatFileSize } from '../src/client/format';

describe('estimateReadingMinutes', () => {
  it('returns at least one minute for empty or short documents', () => {
    expect(estimateReadingMinutes('')).toBe(1);
    expect(estimateReadingMinutes('短句')).toBe(1);
  });

  it('uses ~400 CJK chars or ~220 latin words per minute', () => {
    expect(estimateReadingMinutes('中'.repeat(800))).toBe(2);
    expect(estimateReadingMinutes('word '.repeat(440))).toBe(2);
    expect(estimateReadingMinutes('中'.repeat(200) + 'word '.repeat(110))).toBe(1);
  });

  it('ignores frontmatter and fenced code blocks', () => {
    const source = ['---', 'title: x', '---', '```', '中'.repeat(4000), '```', '中'.repeat(400)].join('\n');
    expect(estimateReadingMinutes(source)).toBe(1);
  });
});

describe('formatFileSize', () => {
  it('formats bytes, kilobytes and megabytes', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1023)).toBe('1023 B');
    expect(formatFileSize(1024)).toBe('1.0 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(1048576)).toBe('1.0 MB');
    expect(formatFileSize(2516582)).toBe('2.4 MB');
  });
});
