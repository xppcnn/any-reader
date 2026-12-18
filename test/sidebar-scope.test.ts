import { describe, expect, it } from 'vitest';
import { bookScopeFor } from '../src/client/components/SidebarTree';

describe('bookScopeFor', () => {
  it('scopes a nested document to its top-level book folder', () => {
    expect(bookScopeFor('refactoring-ui-zh/docs/01 从零开始.md')).toEqual({
      prefix: 'refactoring-ui-zh/',
      bookName: 'refactoring-ui-zh',
      singleFile: false,
    });
    expect(bookScopeFor('refactoring-ui-zh/01.md')).toEqual({
      prefix: 'refactoring-ui-zh/',
      bookName: 'refactoring-ui-zh',
      singleFile: false,
    });
  });

  it('treats a root-level markdown file as a single-file book', () => {
    expect(bookScopeFor('README.md')).toEqual({ prefix: '', bookName: null, singleFile: true });
    expect(bookScopeFor(null)).toEqual({ prefix: '', bookName: null, singleFile: false });
  });
});
