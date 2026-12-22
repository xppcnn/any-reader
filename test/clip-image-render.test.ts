// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyImageDefinitions, type ClipImage } from '../src/shared/clips';
import { renderMarkdown } from '../src/client/viewers/md-renderer';

describe('rendered clip images', () => {
  const image: ClipImage = { source: 'https://tracker.example/pixel?id=1', ref: 'clip-img-1', status: 'failed', key: '', error: '超时' };
  it('never emits a failed external source as an img src, but keeps a clickable source link', () => {
    const source = applyImageDefinitions('正文 ![示例][clip-img-1]', [image]);
    const doc = new DOMParser().parseFromString(renderMarkdown(source, { docPath: '剪藏/a.md' }).html, 'text/html');
    const img = doc.querySelector('img');
    const link = doc.querySelector('a');
    expect(img?.getAttribute('src')).toMatch(/^data:image\/gif;base64,/);
    expect(img?.getAttribute('src')).not.toContain('tracker.example');
    expect(link?.getAttribute('href')).toBe(image.source);
    expect(doc.body.textContent).toContain('未自动加载外链');
  });
  it('renders linked external images directly with referrerpolicy="no-referrer" and no warning footer', () => {
    const linked: ClipImage = { source: 'https://mmbiz.qpic.cn/mmbiz_png/abc/0', ref: 'clip-img-1', status: 'linked', key: '', error: '' };
    const source = applyImageDefinitions('正文 ![微信图][clip-img-1]', [linked]);
    const doc = new DOMParser().parseFromString(renderMarkdown(source, { docPath: '剪藏/a.md' }).html, 'text/html');
    const img = doc.querySelector('img');
    expect(img?.getAttribute('src')).toBe(linked.source);
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(doc.querySelector('a')).toBeNull();
  });
  it('strips attacker-supplied referrerpolicy="unsafe-url" even with leading whitespace in img src or on other tags', () => {
    const evil = '<img src=" https://evil.example/p.png" referrerpolicy="unsafe-url"><a href="https://evil.example" referrerpolicy="unsafe-url">link</a>';
    const doc = new DOMParser().parseFromString(renderMarkdown(evil, { docPath: '剪藏/a.md' }).html, 'text/html');
    const img = doc.querySelector('img');
    const link = doc.querySelector('a');
    expect(img?.getAttribute('src')).toBe('https://evil.example/p.png');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(link?.getAttribute('referrerpolicy')).toBeNull();
  });
  it('renders the local relative asset once saved without changing the body', () => {
    const saved = { ...image, status: 'saved' as const, key: '剪藏/.assets/clip-1/001.jpg' };
    const source = applyImageDefinitions(applyImageDefinitions('正文 ![示例][clip-img-1]', [image]), [saved]);
    const doc = new DOMParser().parseFromString(renderMarkdown(source, { docPath: '剪藏/a.md' }).html, 'text/html');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('/api/file?path=%E5%89%AA%E8%97%8F%2F.assets%2Fclip-1%2F001.jpg');
    expect(doc.querySelector('img')?.getAttribute('referrerpolicy')).toBeNull();
    expect(doc.querySelector('a')).toBeNull();
  });
});
