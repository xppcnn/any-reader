export const MAX_BROWSER_UPLOAD_BYTES = 90 * 1024 * 1024;
export const UPLOAD_CONCURRENCY = 3;

export interface UploadCandidate<T = Blob> {
  name: string;
  size: number;
  webkitRelativePath?: string;
  file: T;
}

export interface PlannedUploadTask<T = Blob> {
  key: string;
  file: T;
  size: number;
}

export interface UploadPlan<T = Blob> {
  tasks: Array<PlannedUploadTask<T>>;
  hiddenSkipped: number;
  duplicateSkipped: number;
  oversized: Array<{ key: string; size: number }>;
}

/**
 * Normalizes a user-chosen destination folder into "" (root) or "<dir>/"
 * or returns null when any segment is hidden or unsafe ("." / "..").
 */
export function sanitizeTargetPrefix(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/').trim();
  if (!normalized) return '';
  const segments = normalized
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return '';
  if (segments.some((segment) => segment === '.' || segment === '..' || segment.startsWith('.'))) {
    return null;
  }
  return `${segments.join('/')}/`;
}

/**
 * Turns a chosen file into its R2 key (relative path for folder uploads),
 * optionally prefixed with `targetPrefix`, or null when any path segment is
 * hidden (".DS_Store", ".git/…") or unsafe.
 */
export function pathForFile(
  file: { name: string; webkitRelativePath?: string },
  targetPrefix?: string,
): string | null {
  let cleanPrefix = '';
  if (targetPrefix) {
    const sanitized = sanitizeTargetPrefix(targetPrefix);
    if (sanitized === null) return null;
    cleanPrefix = sanitized;
  }

  const raw = (file.webkitRelativePath && file.webkitRelativePath.length > 0 ? file.webkitRelativePath : file.name).replace(
    /\\/g,
    '/',
  );
  const trimmed = raw.replace(/^\/+/, '');
  if (!trimmed) return null;
  const segments = trimmed.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  if (segments.some((segment) => segment.startsWith('.'))) return null;
  const key = `${cleanPrefix}${segments.join('/')}`;
  return key.length > 0 ? key : null;
}

export function planUploadTasks<T>(
  candidates: Array<UploadCandidate<T>>,
  targetPrefix?: string,
): UploadPlan<T> {
  const plan: UploadPlan<T> = { tasks: [], hiddenSkipped: 0, duplicateSkipped: 0, oversized: [] };
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = pathForFile(candidate, targetPrefix);
    if (!key) {
      plan.hiddenSkipped += 1;
      continue;
    }
    if (seen.has(key)) {
      plan.duplicateSkipped += 1;
      continue;
    }
    seen.add(key);
    if (candidate.size > MAX_BROWSER_UPLOAD_BYTES) {
      plan.oversized.push({ key, size: candidate.size });
      continue;
    }
    plan.tasks.push({ key, file: candidate.file, size: candidate.size });
  }
  return plan;
}

interface DropFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => { readEntries: (success: (entries: DropFileEntry[]) => void, error?: (err: unknown) => void) => void };
}

async function readEntryRecursively(entry: DropFileEntry, prefix: string): Promise<Array<UploadCandidate<File>>> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null),
      );
    });
    if (!file) return [];
    const rel = prefix ? `${prefix}/${file.name}` : file.name;
    return [{ name: file.name, size: file.size, webkitRelativePath: rel, file }];
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const children: DropFileEntry[] = [];
    for (;;) {
      const batch = await new Promise<DropFileEntry[]>((resolve) => {
        reader.readEntries(
          (list) => resolve(list),
          () => resolve([]),
        );
      });
      if (batch.length === 0) break;
      children.push(...batch);
    }
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested: Array<UploadCandidate<File>> = [];
    for (const child of children) {
      nested.push(...(await readEntryRecursively(child, nextPrefix)));
    }
    return nested;
  }
  return [];
}

/** Extracts files (including dropped directories via webkitGetAsEntry) from a DragEvent DataTransfer. */
export async function collectDroppedCandidates(dataTransfer: DataTransfer): Promise<Array<UploadCandidate<File>>> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: DropFileEntry[] = [];
  for (const item of items) {
    const raw = (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry?.();
    if (raw && typeof raw === 'object') entries.push(raw as DropFileEntry);
  }
  if (entries.length > 0) {
    const collected: Array<UploadCandidate<File>> = [];
    for (const entry of entries) {
      collected.push(...(await readEntryRecursively(entry, '')));
    }
    return collected;
  }
  return Array.from(dataTransfer.files ?? []).map((file) => ({
    name: file.name,
    size: file.size,
    webkitRelativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath,
    file,
  }));
}

export function uploadErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    if (/过大|413/.test(error.message)) return '超过 90MB 上限，请改用 rclone 或上传脚本';
    return error.message;
  }
  return '上传失败';
}
