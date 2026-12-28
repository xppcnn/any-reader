import { isValidKey } from '../shared/path';
import { normalizeClipTag } from '../shared/clips';

export interface ReaderLocation {
  file: string | null;
  hash: string | null;
}

export type ShelfView = 'books' | 'clips' | 'annotations';

export interface ReaderClipContext {
  tag?: string | null;
  untagged?: boolean;
  archived?: boolean;
}

export interface ClipNavState {
  shelfView: ShelfView;
  libraryTags: string[];
  libraryUntagged: boolean;
  readerClipTag: string | null;
  readerClipUntagged: boolean;
  readerClipArchived: boolean;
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

export function parseClipNavState(search: string): ClipNavState {
  const params = new URLSearchParams(search);
  const viewParam = params.get('view');
  const shelfView: ShelfView =
    viewParam === 'clips' ? 'clips' : viewParam === 'annotations' ? 'annotations' : 'books';
  const libraryUntagged = params.get('untagged') === '1';
  const libraryTags = libraryUntagged
    ? []
    : params
        .getAll('tag')
        .map((t) => normalizeClipTag(t))
        .filter((t): t is string => Boolean(t));

  const readerClipUntagged = params.get('clipUntagged') === '1';
  const rawClipTag = params.get('clipTag');
  const readerClipTag = readerClipUntagged ? null : rawClipTag ? normalizeClipTag(rawClipTag) : null;
  const readerClipArchived = params.get('clipArchived') === '1';

  return {
    shelfView,
    libraryTags,
    libraryUntagged,
    readerClipTag,
    readerClipUntagged,
    readerClipArchived,
  };
}

export function buildClipsViewUrl(options: { tags?: string[]; untagged?: boolean } = {}): string {
  const parts = ['view=clips'];
  if (options.untagged) {
    parts.push('untagged=1');
  } else if (options.tags && options.tags.length > 0) {
    for (const tag of options.tags) {
      const clean = normalizeClipTag(tag);
      if (clean) parts.push(`tag=${encodeURIComponent(clean)}`);
    }
  }
  return `/?${parts.join('&')}`;
}

export function buildReaderUrl(file: string, hash?: string, clipContext?: ReaderClipContext): string {
  const parts = [`file=${encodeURIComponent(file)}`];
  if (clipContext?.untagged) {
    parts.push('clipUntagged=1');
  } else if (clipContext?.tag) {
    const clean = normalizeClipTag(clipContext.tag);
    if (clean) parts.push(`clipTag=${encodeURIComponent(clean)}`);
  }
  if (clipContext?.archived) {
    parts.push('clipArchived=1');
  }
  const hashPart = hash ? `#${hash}` : '';
  return `/?${parts.join('&')}${hashPart}`;
}
