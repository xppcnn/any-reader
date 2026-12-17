export interface Frontmatter {
  title?: string;
  date?: string;
  tags: string[];
  description?: string;
  extra: Record<string, string | string[]>;
}

export interface FrontmatterParseResult {
  frontmatter: Frontmatter | null;
  body: string;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseInlineList(value: string): string[] {
  const inner = value.trim().slice(1, -1);
  const items: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const char of inner) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ',') {
      const item = current.trim();
      if (item) items.push(item);
      current = '';
      continue;
    }
    current += char;
  }
  const last = current.trim();
  if (last) items.push(last);
  return items;
}

export function parseFrontmatter(markdown: string): FrontmatterParseResult {
  const text = markdown.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (lines.length < 2 || lines[0]?.trim() !== '---') {
    return { frontmatter: null, body: markdown };
  }

  let closing = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]?.trim() === '---') {
      closing = i;
      break;
    }
  }
  if (closing < 0) return { frontmatter: null, body: markdown };

  // Only treat the block as frontmatter when it looks like YAML metadata;
  // otherwise a leading thematic break (---) plus a later --- would silently
  // swallow the prose between them.
  let keyLineCount = 0;
  let nonEmptyLineCount = 0;
  let looksLikeYaml = true;
  for (let i = 1; i < closing; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (!line) continue;
    nonEmptyLineCount += 1;
    if (line.startsWith('#')) continue;
    if (/^-\s+/.test(line)) continue;
    if (/^([A-Za-z0-9_-]+)\s*:/.test(line)) {
      keyLineCount += 1;
      continue;
    }
    looksLikeYaml = false;
    break;
  }
  if (!looksLikeYaml || (nonEmptyLineCount > 0 && keyLineCount === 0)) {
    return { frontmatter: null, body: markdown };
  }

  const data: Record<string, string | string[]> = {};
  let currentKey: string | null = null;
  let currentList: string[] | null = null;

  const flushList = () => {
    if (currentKey && currentList) data[currentKey] = currentList;
    currentList = null;
  };

  for (let i = 1; i < closing; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (!line || line.startsWith('#')) continue;

    const listMatch = /^-\s+(.*)$/.exec(line);
    if (listMatch && currentKey) {
      currentList ??= [];
      currentList.push(stripQuotes(listMatch[1] ?? ''));
      continue;
    }

    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    flushList();
    currentKey = kv[1] ?? null;
    const rawValue = (kv[2] ?? '').trim();
    if (rawValue === '') continue;
    if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      data[currentKey] = parseInlineList(rawValue);
    } else {
      data[currentKey] = stripQuotes(rawValue);
    }
    currentKey = null;
  }
  flushList();

  const frontmatter: Frontmatter = { tags: [], extra: {} };
  for (const [key, value] of Object.entries(data)) {
    if (key === 'title' && typeof value === 'string') frontmatter.title = value;
    else if (key === 'date') frontmatter.date = Array.isArray(value) ? value.join(', ') : value;
    else if (key === 'tags') frontmatter.tags = Array.isArray(value) ? value : [value];
    else if (key === 'description') frontmatter.description = Array.isArray(value) ? value.join(', ') : value;
    else frontmatter.extra[key] = value;
  }

  return { frontmatter, body: lines.slice(closing + 1).join('\n') };
}
