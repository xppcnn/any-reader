import OpenAI from 'openai';
import { normalizeClipTag, normalizeClipTagList } from '../../shared/clips';
import { isAiConfigured, resolveChatBaseUrl } from '../ai';

const MAX_EXCERPT_CHARS = 4000;
const MAX_EXISTING_TAGS_IN_PROMPT = 60;
const AI_TAG_TIMEOUT_MS = 10_000;

const BANNED_TAGS = new Set([
  '文章',
  '网页',
  '博客',
  '笔记',
  '推文',
  '剪藏',
  '分享',
  '推荐',
  '干货',
  '教程',
  '其他',
  '未分类',
  '阅读',
  '资料',
  'article',
  'blog',
  'web',
  'note',
  'notes',
  'post',
  'other',
  'misc',
]);

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '').trim();
}

function parseTagJson(raw: string): string[] {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const tryParse = (candidate: string): string[] | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { tags?: unknown }).tags)) {
        return (parsed as { tags: unknown[] }).tags.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      // ignore parse failure
    }
    return null;
  };

  const direct = tryParse(unfenced);
  if (direct) return direct;
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const sliced = tryParse(unfenced.slice(start, end + 1));
    if (sliced) return sliced;
  }
  return [];
}

export async function generateClipTags(
  env: Env,
  input: { title: string; sourceUrl: string; markdown: string; existingTags: string[] },
): Promise<string[]> {
  if (!isAiConfigured(env)) return [];

  const bodyExcerpt = stripFrontmatter(input.markdown).slice(0, MAX_EXCERPT_CHARS);
  const existing = input.existingTags.slice(0, MAX_EXISTING_TAGS_IN_PROMPT);

  const systemPrompt = [
    '你是私人阅读库的智能标签助手。根据用户收藏文章的标题、来源和正文节选，为其生成 1 到 3 个最精准的主题标签。',
    '规则：',
    '1. 只输出合法 JSON 对象：{"tags": ["标签1", "标签2"]}，不要输出任何额外解释或文字。',
    '2. 优先从用户「已有标签库」中选择最贴切的标签，避免造同义近义词；只有已有标签完全不覆盖主题时，才新建 1-2 个简短标签（2-8 字中文或常见技术词，如 AI、Agent、前端、架构、产品、数据库、投资）。',
    '3. 禁止输出空泛无意义的词（如 文章、网页、博客、笔记、推文、剪藏、分享、推荐、干货、其他）。',
  ].join('\n');

  const userPrompt = [
    `已有标签库（优先复用）：${existing.length > 0 ? existing.join('、') : '（暂无，请新建 1-3 个简洁主题标签）'}`,
    `标题：${input.title}`,
    `来源：${input.sourceUrl}`,
    `正文节选：\n${bodyExcerpt || '（无正文）'}`,
  ].join('\n\n');

  const client = new OpenAI({
    apiKey: env.AI_API_KEY,
    baseURL: resolveChatBaseUrl(env.AI_BASE_URL ?? ''),
    maxRetries: 0,
    timeout: AI_TAG_TIMEOUT_MS,
  });

  const completion = await client.chat.completions.create(
    {
      model: env.AI_MODEL ?? '',
      temperature: 0.2,
      max_tokens: 120,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    },
    { signal: AbortSignal.timeout(AI_TAG_TIMEOUT_MS) },
  );

  const content = completion.choices?.[0]?.message?.content ?? '';
  const cleaned = parseTagJson(content)
    .map((tag) => normalizeClipTag(tag))
    .filter((tag): tag is string => tag !== null && !BANNED_TAGS.has(tag.toLowerCase()));
  return normalizeClipTagList(cleaned, existing, 3);
}
