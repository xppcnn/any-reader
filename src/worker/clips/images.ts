import { upgradeKnownHttpsImage, type ClipImage } from '../../shared/clips';
import {
  assertPublicHostname,
  checkedTarget,
  parseClipPolicy,
  type ClipPolicy,
  type SubrequestBudget,
} from './policy';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PER_RUN = 10;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const MAX_SUBREQUESTS_PER_RUN = 30;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function imageExtension(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 6 && new TextDecoder().decode(bytes.slice(0, 6)).startsWith('GIF8')) return 'gif';
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') return 'webp';
  if (bytes.length >= 12 && new TextDecoder().decode(bytes.slice(4, 12)).startsWith('ftypavif')) return 'avif';
  return null;
}

async function limitedBytes(res: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > limit) throw new Error('超过 4MB');
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error('超过 4MB'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of chunks) { out.set(part, at); at += part.byteLength; }
  return out;
}

async function downloadImage(
  source: string,
  policy: ClipPolicy,
  dnsCache: Map<string, boolean>,
  budget: SubrequestBudget,
): Promise<{ bytes: Uint8Array; ext: string }> {
  let current = checkedTarget(upgradeKnownHttpsImage(source), undefined, policy);
  for (let hop = 0; hop <= 2; hop += 1) {
    current = checkedTarget(current, undefined, policy);
    if (policy.mode === 'public') {
      await assertPublicHostname(current.hostname, dnsCache, fetch, budget);
    }
    budget.used += 1;
    const res = await fetch(current, {
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.5',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('图片跳转无效');
      current = checkedTarget(location, current, policy);
      continue;
    }
    if (!res.ok) throw new Error(`图片返回 ${res.status}`);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    const ctAllowed = ct === '' || ct.startsWith('image/') || ct.includes('application/octet-stream');
    if (!ctAllowed) throw new Error('响应不是图片');
    const bytes = await limitedBytes(res, MAX_IMAGE_BYTES);
    const ext = imageExtension(bytes);
    if (!ext) throw new Error('图片格式不支持或内容无效');
    return { bytes, ext };
  }
  throw new Error('图片跳转过多');
}

/** Persists downloadable images to 剪藏/.assets/<clipId>/ within Workers Free subrequest budget. */
export async function saveClipImages(env: Env, clipId: string, input: ClipImage[], allowlist: string): Promise<ClipImage[]> {
  const images = input.map((image) => ({ ...image }));
  const policy = parseClipPolicy(allowlist);
  const dnsCache = new Map<string, boolean>();
  const budget: SubrequestBudget = { used: 0, limit: MAX_SUBREQUESTS_PER_RUN };
  let handled = 0;
  let total = 0;

  for (const image of images) {
    if (image.status === 'saved') continue;
    // Reserve headroom (at least 5 subrequests for DoH + redirect + fetch) so we never hit Workers Free 50-subrequest cap.
    if (handled >= MAX_PER_RUN || total >= MAX_TOTAL_BYTES || budget.used + 5 > budget.limit) {
      image.status = 'pending';
      image.error = '超过单次处理上限，可点「补齐配图」继续';
      continue;
    }
    handled += 1;
    image.status = 'pending';
    image.error = '正在保存图片';
    try {
      const { bytes, ext } = await downloadImage(image.source, policy, dnsCache, budget);
      total += bytes.byteLength;
      const index = image.ref.replace('clip-img-', '').padStart(3, '0');
      const key = `剪藏/.assets/${clipId}/${index}.${ext}`;
      await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: `image/${ext === 'jpg' ? 'jpeg' : ext}` } });
      image.status = 'saved';
      image.key = key;
      image.error = '';
    } catch (error) {
      image.status = 'failed';
      image.error = error instanceof Error ? error.message.slice(0, 100) : '图片保存失败';
    }
  }
  return images;
}
