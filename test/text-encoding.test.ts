// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeTextBytes } from '../src/shared/text-encoding';
import { fetchFileText } from '../src/client/api';

const GBK_SAMPLE = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4, 0x20, 0x2a, 0x2a, 0xd6, 0xd8, 0xb5, 0xe3, 0x2a, 0x2a]);
const GBK_PUNCT = new Uint8Array([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7]);

describe('decodeTextBytes', () => {
  it('decodes plain UTF-8 unchanged', () => {
    const text = '中文测试 **重点**';
    expect(decodeTextBytes(new TextEncoder().encode(text))).toBe(text);
  });

  it('strips a UTF-8 BOM', () => {
    const bytes = new TextEncoder().encode('\uFEFF# 标题');
    expect(decodeTextBytes(bytes)).toBe('# 标题');
  });

  it('falls back to GBK/GB18030 when UTF-8 decoding fails', () => {
    expect(decodeTextBytes(GBK_SAMPLE)).toBe('中文测试 **重点**');
    expect(decodeTextBytes(GBK_PUNCT)).toBe('你好，世界');
  });

  it('decodes UTF-16 files with a BOM', () => {
    const le = new Uint8Array([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]);
    expect(decodeTextBytes(le)).toBe('你好');
    const be = new Uint8Array([0xfe, 0xff, 0x4f, 0x60, 0x59, 0x7d]);
    expect(decodeTextBytes(be)).toBe('你好');
  });

  it('falls back to replacement characters instead of throwing on undecodable bytes', () => {
    expect(decodeTextBytes(new Uint8Array([0xff, 0x41]))).toBe('\uFFFDA');
  });
});

describe('fetchFileText', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('decodes a GBK markdown response even though the server declares utf-8', async () => {
    const bytes = GBK_SAMPLE;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      })),
    );
    await expect(fetchFileText('book/02 层级就是一切.md')).resolves.toBe('中文测试 **重点**');
  });
});
