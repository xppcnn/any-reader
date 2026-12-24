import { naturalCompare } from '../shared/path';
import type { TreeFile, TreeFolder, TreeResponse } from '../shared/types';

const MAX_PAGES = 5;
const PAGE_LIMIT = 1000;

function isHiddenName(name: string): boolean {
  return name.startsWith('.');
}

export async function listTree(bucket: R2Bucket, prefix: string, startCursor?: string): Promise<TreeResponse> {
  const folders = new Map<string, TreeFolder>();
  const files = new Map<string, TreeFile>();
  let cursor: string | undefined = startCursor || undefined;
  let truncated = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await bucket.list({
      prefix,
      delimiter: '/',
      limit: PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    });

    for (const object of result.objects) {
      if (!object.key.startsWith(prefix)) continue;
      const name = object.key.slice(prefix.length);
      if (!name || name.includes('/') || isHiddenName(name)) continue;
      if (!files.has(object.key)) {
        files.set(object.key, { name, path: object.key, size: object.size });
      }
    }

    for (const folderPrefix of result.delimitedPrefixes) {
      if (!folderPrefix.startsWith(prefix)) continue;
      const rest = folderPrefix.slice(prefix.length);
      if (!rest.endsWith('/')) continue;
      const name = rest.slice(0, -1);
      if (!name || name.includes('/') || isHiddenName(name)) continue;
      if (!folders.has(folderPrefix)) {
        folders.set(folderPrefix, { name, path: folderPrefix });
      }
    }

    truncated = result.truncated;
    if (!result.truncated) {
      cursor = undefined;
      break;
    }
    if (!result.cursor) break;
    cursor = result.cursor;
  }

  const sortedFolders = [...folders.values()].sort(
    (a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.path, b.path),
  );
  const sortedFiles = [...files.values()].sort(
    (a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.path, b.path),
  );

  return {
    prefix,
    folders: sortedFolders,
    files: sortedFiles,
    truncated,
    ...(truncated && cursor ? { nextCursor: cursor } : {}),
  };
}
