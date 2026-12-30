import { upgradeKnownHttpsImage } from "../../../../src/shared/clips";
import { contentTypeFor } from "../../../../src/shared/mime";
import { isExternalUrl, resolveRelativeKey } from "../../../../src/shared/path";
import { fetchFileBytes } from "./http";

const MAX_CACHE_BYTES = 24 * 1024 * 1024; // 24 MB LRU memory budget

export interface ImageDiskCacheHook {
  saveImage(
    r2Key: string,
    bytes: Uint8Array,
    etag: string | null,
  ): string | null;
  getCachedImagePath?(r2Key: string): string | null;
}

let diskCacheHook: ImageDiskCacheHook | null = null;
export function registerImageDiskCacheHook(
  hook: ImageDiskCacheHook | null,
): void {
  diskCacheHook = hook;
}

interface CacheEntry {
  dataUri: string;
  byteSize: number;
}

const lru = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<string>>();
let totalCachedBytes = 0;

const BASE64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  const chunks: string[] = [];
  let chunk = "";
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < len ? bytes[i + 1]! : 0;
    const b2 = i + 2 < len ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunk +=
      BASE64_CHARS[(triple >> 18) & 63]! +
      BASE64_CHARS[(triple >> 12) & 63]! +
      (i + 1 < len ? BASE64_CHARS[(triple >> 6) & 63]! : "=") +
      (i + 2 < len ? BASE64_CHARS[triple & 63]! : "=");
    if (chunk.length >= 16384) {
      chunks.push(chunk);
      chunk = "";
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks.join("");
}

function cacheSet(cacheKey: string, dataUri: string, byteSize: number): void {
  const existing = lru.get(cacheKey);
  if (existing) {
    totalCachedBytes -= existing.byteSize;
    lru.delete(cacheKey);
  }
  if (byteSize > MAX_CACHE_BYTES) {
    return;
  }
  lru.set(cacheKey, { dataUri, byteSize });
  totalCachedBytes += byteSize;

  while (totalCachedBytes > MAX_CACHE_BYTES && lru.size > 1) {
    const oldestKey = lru.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = lru.get(oldestKey);
    if (evicted) totalCachedBytes -= evicted.byteSize;
    lru.delete(oldestKey);
  }
}

export function clearImageCache(): void {
  lru.clear();
  inflight.clear();
  totalCachedBytes = 0;
}

export function imageCacheStats(): { entries: number; bytes: number } {
  return { entries: lru.size, bytes: totalCachedBytes };
}

/**
 * Resolves an image source reference inside a Markdown document into either:
 * - an external URL (`http(s):` or `data:`) to load directly without Bearer headers
 * - an R2 object key (`r2Key`) that must be fetched via `/api/file` with Bearer auth
 */
export function resolveImageSource(
  rawSrc: string,
  docPath?: string,
): { kind: "direct"; uri: string } | { kind: "r2"; key: string } | null {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (/^data:/i.test(trimmed)) {
    return { kind: "direct", uri: trimmed };
  }
  if (isExternalUrl(trimmed)) {
    return { kind: "direct", uri: upgradeKnownHttpsImage(trimmed) };
  }
  if (docPath) {
    const resolved = resolveRelativeKey(docPath, trimmed);
    if (resolved) return { kind: "r2", key: resolved.key };
  }
  return { kind: "r2", key: trimmed.replace(/^\/+/, "") };
}

/**
 * Formats private image bytes into an NSH-compatible image URI:
 * - SVG (`image/svg+xml`) uses percent-encoded `data:image/svg+xml,...` (matching NSH's native SVG loader).
 * - Raster images prefer local `file://` disk cache when available (zero QuickJS base64 heap bloat),
 *   falling back cleanly to `data:<mime>;base64,...`.
 */
export function encodeImageBytesToUri(
  r2Key: string,
  bytes: Uint8Array,
  mime: string,
  etag: string | null = null,
): string {
  if (mime === "image/svg+xml") {
    const svgText = new TextDecoder("utf-8").decode(bytes);
    return `data:image/svg+xml,${encodeURIComponent(svgText)}`;
  }

  if (diskCacheHook) {
    try {
      const filePath = diskCacheHook.saveImage(r2Key, bytes, etag);
      if (filePath) {
        return filePath.startsWith("file://") ? filePath : `file://${filePath}`;
      }
    } catch {
      // Fall back to data URI if disk cache write fails
    }
  }

  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/**
 * Loads a private R2 image using Bearer authentication and caches its URI
 * inside a 24 MB LRU cache (+ optional disk cache) so native `<Image>` renders private assets seamlessly.
 */
export async function loadPrivateImageUri(
  serverUrl: string,
  token: string,
  r2Key: string,
  signal?: AbortSignal,
): Promise<string> {
  const cacheKey = `${serverUrl}|${r2Key}`;
  const hit = lru.get(cacheKey);
  if (hit) {
    // Refresh recency
    lru.delete(cacheKey);
    lru.set(cacheKey, hit);
    return hit.dataUri;
  }

  const pending = inflight.get(cacheKey);
  if (pending) return pending;

  const task = (async () => {
    const { bytes, contentType, etag } = await fetchFileBytes(
      serverUrl,
      token,
      r2Key,
      signal,
    );
    const mime =
      contentType && contentType !== "application/octet-stream"
        ? contentType.split(";")[0]!.trim()
        : contentTypeFor(r2Key).split(";")[0]!.trim();
    const uri = encodeImageBytesToUri(r2Key, bytes, mime, etag);
    cacheSet(cacheKey, uri, uri.startsWith("file://") ? 256 : bytes.byteLength);
    return uri;
  })();

  inflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(cacheKey);
  }
}
