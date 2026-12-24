import { isImagePath, viewerKindFor } from './viewers/registry';

export interface SiblingDoc {
  name: string;
  path: string;
}

export interface SiblingNav {
  prev: SiblingDoc | null;
  next: SiblingDoc | null;
}

export function parentPrefixOf(docPath: string): string {
  const slash = docPath.lastIndexOf('/');
  if (slash < 0) return '';
  return docPath.slice(0, slash + 1);
}

/**
 * Finds previous and next sibling files in the same folder.
 * Readable documents step across readable docs (skipping companion images/assets);
 * standalone images step across sibling images.
 */
export function findSiblingDocs(docPath: string, files: readonly SiblingDoc[]): SiblingNav {
  const currentIsImage = isImagePath(docPath);
  const candidates = files.filter((file) => {
    if (file.path === docPath) return true;
    if (currentIsImage) return isImagePath(file.path);
    const kind = viewerKindFor(file.path);
    return kind === 'markdown' || kind === 'pdf' || kind === 'text';
  });
  const index = candidates.findIndex((file) => file.path === docPath);
  if (index < 0) return { prev: null, next: null };
  return {
    prev: index > 0 ? candidates[index - 1]! : null,
    next: index < candidates.length - 1 ? candidates[index + 1]! : null,
  };
}
