import { extensionOf } from '../../shared/mime';

export type ViewerKind = 'markdown' | 'text' | 'pdf' | 'unsupported';

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx']);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'text',
  'log',
  'json',
  'jsonc',
  'yaml',
  'yml',
  'toml',
  'xml',
  'csv',
  'tsv',
  'ini',
  'env',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'swift',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'sql',
  'graphql',
  'gql',
  'dockerfile',
  'diff',
  'patch',
]);

export function viewerKindFor(path: string): ViewerKind {
  const extension = extensionOf(path);
  if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown';
  if (TEXT_EXTENSIONS.has(extension)) return 'text';
  if (extension === 'pdf') return 'pdf';
  return 'unsupported';
}

export function isPdfPath(path: string): boolean {
  return extensionOf(path) === 'pdf';
}
