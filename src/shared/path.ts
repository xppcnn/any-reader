export interface ResolvedKey {
  key: string;
  hash?: string;
}

export type PathScope =
  | { role: 'owner' }
  | { role: 'share'; targetPrefix: string; targetType: 'file' | 'directory' };

function hasForbiddenChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || value[i] === '\\') return true;
  }
  return false;
}

export function isValidKey(key: string): boolean {
  if (!key || key.startsWith('/') || key.endsWith('/')) return false;
  if (hasForbiddenChars(key)) return false;
  return key.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export function isValidPrefix(prefix: string): boolean {
  if (prefix === '') return true;
  if (!prefix.endsWith('/')) return false;
  if (prefix.startsWith('/') || hasForbiddenChars(prefix)) return false;
  const segments = prefix.split('/');
  segments.pop(); // trailing empty segment produced by the final slash
  if (segments.length === 0) return false;
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export function isPathAllowed(path: string, scope: PathScope): boolean {
  if (!isValidKey(path)) return false;
  if (scope.role === 'owner') return true;
  if (scope.targetType === 'file') return path === scope.targetPrefix;
  if (!isValidPrefix(scope.targetPrefix) || scope.targetPrefix === '') return false;
  return path.startsWith(scope.targetPrefix);
}

export function naturalCompare(a: string, b: string): number {
  const partsA = a.match(/\d+|\D+/g) ?? [];
  const partsB = b.match(/\d+|\D+/g) ?? [];
  const length = Math.min(partsA.length, partsB.length);
  for (let i = 0; i < length; i += 1) {
    const x = partsA[i] ?? '';
    const y = partsB[i] ?? '';
    const xIsNumber = /^\d/.test(x);
    const yIsNumber = /^\d/.test(y);
    if (xIsNumber && yIsNumber) {
      const xDigits = x.replace(/^0+/, '') || '0';
      const yDigits = y.replace(/^0+/, '') || '0';
      if (xDigits.length !== yDigits.length) return xDigits.length - yDigits.length;
      if (xDigits !== yDigits) return xDigits < yDigits ? -1 : 1;
      if (x.length !== y.length) return x.length - y.length;
    } else if (xIsNumber !== yIsNumber) {
      return xIsNumber ? -1 : 1;
    } else {
      const xLower = x.toLowerCase();
      const yLower = y.toLowerCase();
      if (xLower !== yLower) return xLower < yLower ? -1 : 1;
      if (x !== y) return x < y ? -1 : 1;
    }
  }
  if (partsA.length !== partsB.length) return partsA.length - partsB.length;
  if (a !== b) return a < b ? -1 : 1;
  return 0;
}

export function safeDecode(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

export function isExternalUrl(href: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//');
}

export function resolveRelativeKey(
  currentDocPath: string,
  rawHref: string,
  options: { allowHash?: boolean } = {},
): ResolvedKey | null {
  if (!isValidKey(currentDocPath)) return null;
  let href = rawHref.trim();
  if (!href || isExternalUrl(href)) return null;

  let hash: string | undefined;
  if (options.allowHash) {
    const hashIndex = href.indexOf('#');
    if (hashIndex >= 0) {
      hash = safeDecode(href.slice(hashIndex + 1));
      href = href.slice(0, hashIndex);
    }
  }
  const queryIndex = href.indexOf('?');
  if (queryIndex >= 0) href = href.slice(0, queryIndex);
  if (!href) return null;

  const decoded = safeDecode(href);
  if (decoded.includes('\\') || hasForbiddenChars(decoded)) return null;

  let stack: string[];
  let relative = decoded;
  if (relative.startsWith('/')) {
    stack = [];
    relative = relative.replace(/^\/+/, '');
  } else {
    stack = currentDocPath.split('/').slice(0, -1);
  }

  for (const segment of relative.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (stack.length === 0) return null;
      stack.pop();
      continue;
    }
    if (hasForbiddenChars(segment)) return null;
    stack.push(segment);
  }

  if (stack.length === 0) return null;
  const key = stack.join('/');
  if (!isValidKey(key)) return null;
  return hash !== undefined ? { key, hash } : { key };
}

export function fileApiUrl(key: string): string {
  return `/api/file?path=${encodeURIComponent(key)}`;
}
