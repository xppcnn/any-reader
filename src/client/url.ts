import { isValidKey } from '../shared/path';

export interface ReaderLocation {
  file: string | null;
  hash: string | null;
}

export function parseReaderLocation(search: string, hash: string): ReaderLocation {
  const params = new URLSearchParams(search);
  const rawFile = params.get('file');
  let file: string | null = null;
  if (rawFile !== null) {
    const trimmed = rawFile.trim();
    if (trimmed && isValidKey(trimmed)) file = trimmed;
  }
  const rawHash = hash.startsWith('#') ? hash.slice(1) : hash;
  return { file, hash: rawHash ? rawHash : null };
}

export function buildReaderUrl(file: string, hash?: string): string {
  const hashPart = hash ? `#${hash}` : '';
  return `/?file=${encodeURIComponent(file)}${hashPart}`;
}
