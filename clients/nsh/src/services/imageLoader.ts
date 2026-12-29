import { contentTypeFor } from "../../../../src/shared/mime";
import { isExternalUrl, resolveRelativeKey } from "../../../../src/shared/path";
import { fetchFileBytes } from "./http";

const MAX_CACHE_BYTES = 24 * 1024 * 1024; // 24 MB LRU memory budget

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
  if (/^data:/i.test(trimmed) || isExternalUrl(trimmed)) {
    return { kind: "direct", uri: trimmed };
  }
  if (docPath) {
    const resolved = resolveRelativeKey(docPath, trimmed);
    if (resolved) return { kind: "r2", key: resolved.key };
  }
  return { kind: "r2", key: trimmed.replace(/^\/+/, "") };
}

/**
 * Loads a private R2 image using Bearer authentication and caches its data URI
 * inside a 24 MB LRU cache so native `<Image>` renders private assets seamlessly.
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
    const { bytes, contentType } = await fetchFileBytes(
      serverUrl,
      token,
      r2Key,
      signal,
    );
    const mime =
      contentType && contentType !== "application/octet-stream"
        ? contentType.split(";")[0]!.trim()
        : contentTypeFor(r2Key).split(";")[0]!.trim();
    const dataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
    cacheSet(cacheKey, dataUri, bytes.byteLength);
    return dataUri;
  })();

  inflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(cacheKey);
  }
}
