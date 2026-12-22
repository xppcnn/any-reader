/**
 * Decodes raw text-file bytes without trusting the HTTP charset declaration.
 * Legacy Chinese files are commonly GBK/GB18030 even though storage metadata
 * (and therefore `/api/file`) always declares `charset=utf-8`.
 */
function decodeWith(bytes: Uint8Array, encoding: string, fatal: boolean): string | null {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return decodeWith(bytes, 'utf-16le', false) ?? '';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return decodeWith(bytes, 'utf-16be', false) ?? '';
  }

  // Valid UTF-8 is by far the common case, and TextDecoder strips a UTF-8 BOM.
  const utf8 = decodeWith(bytes, 'utf-8', true);
  if (utf8 !== null) return utf8;

  // GB18030 is a superset of GBK and GB2312; keep 'gbk' as a fallback for runtimes without the alias.
  const gb = decodeWith(bytes, 'gb18030', true) ?? decodeWith(bytes, 'gbk', true);
  if (gb !== null) return gb;

  // Preserve as much text as possible instead of throwing on genuinely invalid bytes.
  return decodeWith(bytes, 'utf-8', false) ?? '';
}
