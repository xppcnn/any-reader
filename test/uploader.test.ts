import { describe, expect, it } from 'vitest';
import { MAX_BROWSER_UPLOAD_BYTES, pathForFile, planUploadTasks, sanitizeTargetPrefix } from '../src/client/uploader';

describe('sanitizeTargetPrefix', () => {
  it('normalizes folder names into trailing-slash prefixes and rejects unsafe segments', () => {
    expect(sanitizeTargetPrefix('')).toBe('');
    expect(sanitizeTargetPrefix('  /  ')).toBe('');
    expect(sanitizeTargetPrefix('我的书')).toBe('我的书/');
    expect(sanitizeTargetPrefix('/书籍/前端//')).toBe('书籍/前端/');
    expect(sanitizeTargetPrefix('../escape')).toBeNull();
    expect(sanitizeTargetPrefix('.hidden')).toBeNull();
  });
});

describe('pathForFile', () => {
  it('keeps the folder prefix from webkitRelativePath and normalizes slashes', () => {
    expect(pathForFile({ name: '01.md', webkitRelativePath: 'Agent设计模式之美/01.md' })).toBe('Agent设计模式之美/01.md');
    expect(pathForFile({ name: 'a.md', webkitRelativePath: 'book\\sub\\a.md' })).toBe('book/sub/a.md');
    expect(pathForFile({ name: 'README.md' })).toBe('README.md');
    expect(pathForFile({ name: 'README.md' }, '我的书/')).toBe('我的书/README.md');
    expect(pathForFile({ name: '01.md', webkitRelativePath: 'sub/01.md' }, '我的书/')).toBe('我的书/sub/01.md');
  });

  it('rejects hidden segments and unsafe paths', () => {
    expect(pathForFile({ name: '.DS_Store', webkitRelativePath: 'book/.DS_Store' })).toBeNull();
    expect(pathForFile({ name: 'a.md', webkitRelativePath: '.hidden/a.md' })).toBeNull();
    expect(pathForFile({ name: 'a.md', webkitRelativePath: '../a.md' })).toBeNull();
    expect(pathForFile({ name: 'a.md' }, '../evil/')).toBeNull();
  });
});

describe('planUploadTasks', () => {
  const cand = (webkitRelativePath: string, size = 10) => ({
    name: webkitRelativePath.split('/').pop() ?? '',
    webkitRelativePath,
    size,
    file: { id: webkitRelativePath } as unknown as Blob,
  });

  it('skips hidden files, duplicates and oversized files while keeping order', () => {
    const plan = planUploadTasks([
      cand('book/01.md'),
      cand('book/.DS_Store'),
      cand('book/01.md', 99),
      cand('book/big.pdf', MAX_BROWSER_UPLOAD_BYTES + 1),
      cand('book/images/a.jpg', 20),
    ]);
    expect(plan.tasks.map((task) => task.key)).toEqual(['book/01.md', 'book/images/a.jpg']);
    expect(plan.hiddenSkipped).toBe(1);
    expect(plan.duplicateSkipped).toBe(1);
    expect(plan.oversized).toEqual([{ key: 'book/big.pdf', size: MAX_BROWSER_UPLOAD_BYTES + 1 }]);
  });

  it('prepends targetPrefix to planned task keys', () => {
    const plan = planUploadTasks([cand('ch1.md'), cand('ch2.md')], '前端笔记/');
    expect(plan.tasks.map((t) => t.key)).toEqual(['前端笔记/ch1.md', '前端笔记/ch2.md']);
  });

  it('accepts a file exactly at the size limit', () => {
    const plan = planUploadTasks([cand('a.bin', MAX_BROWSER_UPLOAD_BYTES)]);
    expect(plan.tasks).toHaveLength(1);
  });
});
