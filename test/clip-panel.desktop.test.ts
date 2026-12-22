import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('desktop clip panel visibility', () => {
  it('uses its own backdrop that is not hidden by desktop drawer rules', () => {
    const component = readFileSync(new URL('../src/client/components/ClipPanel.tsx', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../src/client/index.css', import.meta.url), 'utf8');
    expect(component).toContain('className="clip-backdrop"');
    const block = /\.clip-backdrop\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/(^|\n)\s*display:\s*(flex|block)/);
    expect(block).toMatch(/position:\s*fixed/);
    expect(block).toMatch(/z-index:\s*\d+/);
  });
});
