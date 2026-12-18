// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applySearchHighlights, cycleMatchIndex, findMatchesInPage } from '../src/client/pdf/search';

describe('findMatchesInPage', () => {
  it('finds every non-overlapping case-insensitive match', () => {
    expect(findMatchesInPage(2, 'Any Reader PDF - Page 1 of 4', 'page')).toEqual([{ page: 2, start: 17, end: 21 }]);
    expect(findMatchesInPage(1, 'aaaa', 'aa')).toEqual([
      { page: 1, start: 0, end: 2 },
      { page: 1, start: 2, end: 4 },
    ]);
  });

  it('ignores empty queries and missing text', () => {
    expect(findMatchesInPage(1, 'hello', '  ')).toEqual([]);
    expect(findMatchesInPage(1, '', 'a')).toEqual([]);
    expect(findMatchesInPage(1, 'hello', 'xyz')).toEqual([]);
  });
});

describe('cycleMatchIndex', () => {
  it('wraps around both ends and returns -1 with no matches', () => {
    expect(cycleMatchIndex(0, 4, 1)).toBe(1);
    expect(cycleMatchIndex(3, 4, 1)).toBe(0);
    expect(cycleMatchIndex(0, 4, -1)).toBe(3);
    expect(cycleMatchIndex(-1, 0, 1)).toBe(-1);
  });
});

describe('applySearchHighlights', () => {
  function layer(): HTMLElement {
    const container = document.createElement('div');
    container.innerHTML = '<span>Any Reader </span><span>PDF - Page 1 of 4</span>';
    return container;
  }

  it('wraps matches inside spans without losing text order', () => {
    const container = layer();
    applySearchHighlights(container, [{ start: 4, end: 10, current: false }]);
    const marks = Array.from(container.querySelectorAll('mark.pdf-search-hit'));
    expect(marks.map((mark) => mark.textContent)).toEqual(['Reader']);
    expect(container.textContent).toBe('Any Reader PDF - Page 1 of 4');
    expect(container.querySelector('mark.is-current')).toBeNull();
  });

  it('supports ranges spanning several spans and marks the current one', () => {
    const container = layer();
    applySearchHighlights(container, [
      { start: 4, end: 17, current: false },
      { start: 17, end: 21, current: true },
    ]);
    expect(Array.from(container.querySelectorAll('mark.pdf-search-hit')).map((m) => m.textContent)).toEqual([
      'Reader ',
      'PDF - ',
      'Page',
    ]);
    expect(container.querySelectorAll('mark.is-current')).toHaveLength(1);
    expect(container.querySelector('mark.is-current')?.textContent).toBe('Page');
    expect(container.textContent).toBe('Any Reader PDF - Page 1 of 4');
  });

  it('clears previous marks when ranges change or empty', () => {
    const container = layer();
    applySearchHighlights(container, [{ start: 0, end: 3, current: true }]);
    expect(container.querySelectorAll('mark').length).toBe(1);
    applySearchHighlights(container, [{ start: 17, end: 21, current: true }]);
    expect(container.querySelectorAll('mark').length).toBe(1);
    expect(container.querySelector('mark')?.textContent).toBe('Page');
    applySearchHighlights(container, []);
    expect(container.querySelectorAll('mark').length).toBe(0);
    expect(container.textContent).toBe('Any Reader PDF - Page 1 of 4');
    expect(container.querySelectorAll('span').length).toBe(2);
  });
});
