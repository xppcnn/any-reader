export interface UploadOptions {
  sourceDir: string | null;
  prefix: string;
  bucket: string;
  remote: boolean;
  include: string[];
  exclude: string[];
  hidden: boolean;
  concurrency: number;
  retries: number;
  dryRun: boolean;
  verify: boolean;
  help: boolean;
}

export interface CollectOptions {
  include?: string[];
  exclude?: string[];
  hidden?: boolean;
}

export interface UploadPlanItem {
  rel: string;
  abs: string;
  key: string;
  objectPath: string;
}

export function globToRegExp(glob: string): RegExp;
export function normalizePrefix(raw: string): string;
export function parseUploadArgs(argv: string[]): UploadOptions;
export function collectFiles(sourceDir: string, options?: CollectOptions): string[];
export function planUpload(options: {
  sourceDir: string;
  files: string[];
  prefix?: string;
  bucket?: string;
}): UploadPlanItem[];
