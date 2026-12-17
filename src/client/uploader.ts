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
 * Turns a chosen file into its R2 key (relative path for folder uploads),
 * or null when any path segment is hidden (".DS_Store", ".git/…").
 */
export function pathForFile(file: { name: string; webkitRelativePath?: string }): string | null {
  const raw = (file.webkitRelativePath && file.webkitRelativePath.length > 0 ? file.webkitRelativePath : file.name).replace(
    /\\/g,
    '/',
  );
  const trimmed = raw.replace(/^\/+/, '');
  if (!trimmed) return null;
  const segments = trimmed.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  if (segments.some((segment) => segment.startsWith('.'))) return null;
  const key = segments.join('/');
  return key.length > 0 ? key : null;
}

export function planUploadTasks<T>(candidates: Array<UploadCandidate<T>>): UploadPlan<T> {
  const plan: UploadPlan<T> = { tasks: [], hiddenSkipped: 0, duplicateSkipped: 0, oversized: [] };
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = pathForFile(candidate);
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

export function uploadErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    if (/过大|413/.test(error.message)) return '超过 90MB 上限，请改用 rclone 或上传脚本';
    return error.message;
  }
  return '上传失败';
}
