import { contentTypeFor, extensionOf } from '../shared/mime';

const SANDBOXED_EXTENSIONS = new Set(['svg', 'html', 'htm', 'xml', 'xhtml']);

export interface ByteRange {
  start: number;
  end: number;
  offset: number;
  length: number;
}

export type RangeParseResult =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'range'; range: ByteRange };

export function parseRangeHeader(header: string | null | undefined, size: number): RangeParseResult {
  if (header === null || header === undefined) return { kind: 'none' };
  const value = header.trim();
  if (value === '') return { kind: 'invalid' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match) return { kind: 'invalid' };
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  if (rawStart === '' && rawEnd === '') return { kind: 'invalid' };

  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0 || size <= 0) return { kind: 'invalid' };
    const length = Math.min(suffix, size);
    const start = size - length;
    return { kind: 'range', range: { start, end: size - 1, offset: start, length } };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return { kind: 'invalid' };
  let end: number;
  if (rawEnd === '') {
    end = size - 1;
  } else {
    const parsedEnd = Number(rawEnd);
    if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return { kind: 'invalid' };
    end = Math.min(parsedEnd, size - 1);
  }
  return { kind: 'range', range: { start, end, offset: start, length: end - start + 1 } };
}

export function buildFileResponseHeaders(key: string, etag: string, size: number): Headers {
  const headers = new Headers();
  headers.set('Content-Type', contentTypeFor(key));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', etag);
  headers.set('Cache-Control', 'private, max-age=60');
  headers.set('Vary', 'Cookie, Authorization');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (SANDBOXED_EXTENSIONS.has(extensionOf(key))) headers.set('Content-Security-Policy', 'sandbox');
  headers.set('Content-Length', String(size));
  return headers;
}
