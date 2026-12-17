import { isValidKey } from '../shared/path';
import { contentTypeFor } from '../shared/mime';

/** Workers free plan caps request bodies at 100MB; leave headroom for headers and JSON. */
export const UPLOAD_MAX_BYTES = 95 * 1024 * 1024;

export interface UploadResult {
  ok: true;
  path: string;
  size: number;
}

export async function handleUpload(
  env: Env,
  path: string,
  request: Request,
): Promise<{ status: number; body: UploadResult | { error: string; limit?: number } }> {
  if (!isValidKey(path)) return { status: 400, body: { error: '非法文件路径' } };
  if (!request.body) return { status: 400, body: { error: '请求体为空' } };

  const metadata = { httpMetadata: { contentType: contentTypeFor(path) } };
  const declared = request.headers.get('content-length');
  let length = 0;

  if (declared !== null) {
    length = Number(declared);
    if (Number.isFinite(length) && length > UPLOAD_MAX_BYTES) {
      return { status: 413, body: { error: '文件超过 95MB 上限', limit: UPLOAD_MAX_BYTES } };
    }
  }

  try {
    let object: R2Object | null;
    if (declared !== null) {
      // R2 requires a fixed-length stream; the HTTP request body carries Content-Length.
      object = await env.BUCKET.put(path, request.body, metadata);
    } else {
      // Chunked requests have no length: buffer with an explicit cap, then upload.
      const buffer = await request.arrayBuffer();
      if (buffer.byteLength > UPLOAD_MAX_BYTES) {
        return { status: 413, body: { error: '文件超过 95MB 上限', limit: UPLOAD_MAX_BYTES } };
      }
      length = buffer.byteLength;
      object = await env.BUCKET.put(path, new Uint8Array(buffer), metadata);
    }
    if (!object) return { status: 500, body: { error: '写入 R2 失败' } };
    const size = typeof object.size === 'number' ? object.size : Math.max(0, length);
    return { status: 200, body: { ok: true, path, size } };
  } catch {
    return { status: 500, body: { error: '上传失败，请重试' } };
  }
}
