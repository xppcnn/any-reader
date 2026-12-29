import { appInfo } from "nsh";
import {
  DeviceInfo,
  KeychainStore,
  OfflineStore,
  PdfEngine,
  TextEncoding,
} from "any-reader-nsh-native";
import { bytesToBase64 } from "./imageLoader";
import { nshStorageSecretStore, type SecretStore } from "./storage";

const KEYCHAIN_SERVICE = "com.anyreader.nsh";
const KEYCHAIN_ACCOUNT = "bearer-token";

// ── Base64 -> Uint8Array helper (QuickJS-safe) ─────────────────────────────

const B64_LOOKUP = new Int16Array(128).fill(-1);
{
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i += 1) {
    B64_LOOKUP[chars.charCodeAt(i)] = i;
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const len = clean.length;
  if (len === 0) return new Uint8Array(0);
  let pad = 0;
  if (clean.endsWith("==")) pad = 2;
  else if (clean.endsWith("=")) pad = 1;
  const outLen = Math.max(0, Math.floor((len * 3) / 4) - pad);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i) & 127] ?? 0;
    const b = B64_LOOKUP[clean.charCodeAt(i + 1) & 127] ?? 0;
    const c = B64_LOOKUP[clean.charCodeAt(i + 2) & 127] ?? 0;
    const d = B64_LOOKUP[clean.charCodeAt(i + 3) & 127] ?? 0;
    const triple = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    if (o < outLen) out[o++] = (triple >> 16) & 0xff;
    if (o < outLen) out[o++] = (triple >> 8) & 0xff;
    if (o < outLen) out[o++] = triple & 0xff;
  }
  return out;
}

// ── Native GB18030 / GBK / UTF-16 / UTF-8 Text Decoder ─────────────────────

export function decodeTextBytesNative(bytes: Uint8Array): string {
  // Fast path: UTF-8 strict via QuickJS native TextDecoder (zero base64 overhead)
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes);
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Non-UTF-8 (likely GBK/GB18030): delegate to Rust `encoding_rs`
    try {
      return TextEncoding.decodeBase64(bytesToBase64(bytes));
    } catch {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  }
}

// ── Native PDFium typed wrappers ───────────────────────────────────────────

export interface PdfBookmark {
  title: string;
  page: number;
}

export interface PdfInspectResult {
  ok: boolean;
  error: string | null;
  page_count: number;
  page_sizes: Array<{ width_pt: number; height_pt: number }>;
  bookmarks: PdfBookmark[];
}

export interface PdfRenderResult {
  ok: boolean;
  error: string | null;
  width: number;
  height: number;
  file_url: string;
  render_ms: number;
}

export interface PdfJpegResult {
  ok: boolean;
  error: string | null;
  data_url: string;
  width: number;
  height: number;
}

export interface PdfNormRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PdfSearchHit {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
  snippet: string;
}

export interface PdfSearchResult {
  ok: boolean;
  error: string | null;
  hits: PdfSearchHit[];
}

export interface PdfSelectResult {
  ok: boolean;
  error: string | null;
  text: string;
  full_page_text: string;
  start_offset: number;
  end_offset: number;
  rects: PdfNormRect[];
}

export function isPdfEngineAvailable(): boolean {
  try {
    return PdfEngine.available();
  } catch {
    return false;
  }
}

export function inspectPdfFile(pdfPath: string): PdfInspectResult {
  try {
    return JSON.parse(PdfEngine.inspectFile(pdfPath)) as PdfInspectResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "PDF 解析失败",
      page_count: 0,
      page_sizes: [],
      bookmarks: [],
    };
  }
}

export function renderPdfPage(
  pdfPath: string,
  pageIndex: number,
  targetWidth: number,
  outPngPath: string,
): PdfRenderResult {
  try {
    return JSON.parse(
      PdfEngine.renderPage(pdfPath, pageIndex, targetWidth, outPngPath),
    ) as PdfRenderResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "PDF 页面渲染失败",
      width: 0,
      height: 0,
      file_url: "",
      render_ms: 0,
    };
  }
}

export function renderPdfPageJpeg(
  pdfPath: string,
  pageIndex: number,
  targetWidth = 960,
): PdfJpegResult {
  try {
    return JSON.parse(
      PdfEngine.renderPageJpegDataUrl(pdfPath, pageIndex, targetWidth),
    ) as PdfJpegResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "PDF 截页失败",
      data_url: "",
      width: 0,
      height: 0,
    };
  }
}

export function searchPdfFile(
  pdfPath: string,
  query: string,
  maxHits = 80,
): PdfSearchResult {
  try {
    return JSON.parse(
      PdfEngine.searchFile(pdfPath, query, maxHits),
    ) as PdfSearchResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "PDF 搜索失败",
      hits: [],
    };
  }
}

export function selectPdfRange(
  pdfPath: string,
  pageIndex: number,
  x1Norm: number,
  y1Norm: number,
  x2Norm: number,
  y2Norm: number,
): PdfSelectResult {
  try {
    return JSON.parse(
      PdfEngine.selectRange(
        pdfPath,
        pageIndex,
        x1Norm,
        y1Norm,
        x2Norm,
        y2Norm,
      ),
    ) as PdfSelectResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "PDF 选区失败",
      text: "",
      full_page_text: "",
      start_offset: 0,
      end_offset: 0,
      rects: [],
    };
  }
}

// ── Native SQLite Offline Store Wrapper ────────────────────────────────────

export interface OfflineCachedDoc {
  path: string;
  file_path: string;
  size: number;
  etag: string;
  updated_at: number;
}

export function getOfflineCacheDir(): string {
  try {
    return DeviceInfo.cacheDir();
  } catch {
    return "/tmp/any-reader-nsh-cache";
  }
}

export function saveOfflineDoc(
  docPath: string,
  bytes: Uint8Array,
  etag: string | null,
  cacheDir = getOfflineCacheDir(),
): { ok: boolean; filePath: string } {
  try {
    const raw = OfflineStore.saveDocBase64(
      cacheDir,
      docPath,
      bytesToBase64(bytes),
      etag ?? "",
    );
    const parsed = JSON.parse(raw) as { ok?: boolean; file_path?: string };
    return { ok: Boolean(parsed.ok), filePath: parsed.file_path ?? "" };
  } catch {
    return { ok: false, filePath: "" };
  }
}

export function loadOfflineDoc(
  docPath: string,
  cacheDir = getOfflineCacheDir(),
): { found: boolean; bytes: Uint8Array | null; filePath: string } {
  try {
    const raw = OfflineStore.loadDocBase64(cacheDir, docPath);
    const parsed = JSON.parse(raw) as {
      found?: boolean;
      base64?: string;
      file_path?: string;
    };
    if (!parsed.found || !parsed.base64) {
      return { found: false, bytes: null, filePath: "" };
    }
    return {
      found: true,
      bytes: base64ToBytes(parsed.base64),
      filePath: parsed.file_path ?? "",
    };
  } catch {
    return { found: false, bytes: null, filePath: "" };
  }
}

export function listOfflineDocs(
  cacheDir = getOfflineCacheDir(),
): OfflineCachedDoc[] {
  try {
    const parsed = JSON.parse(OfflineStore.listCachedDocs(cacheDir)) as {
      docs?: OfflineCachedDoc[];
    };
    return parsed.docs ?? [];
  } catch {
    return [];
  }
}

export function removeOfflineDoc(
  docPath: string,
  cacheDir = getOfflineCacheDir(),
): boolean {
  try {
    return OfflineStore.removeCachedDoc(cacheDir, docPath);
  } catch {
    return false;
  }
}

// ── OS Keychain SecretStore (used automatically in release builds on macOS) ─

export function createKeychainSecretStore(
  service = KEYCHAIN_SERVICE,
  account = KEYCHAIN_ACCOUNT,
): SecretStore {
  return {
    async getToken(): Promise<string | null> {
      try {
        const res = JSON.parse(
          KeychainStore.getSecret(service, account),
        ) as { ok?: boolean; value?: string | null };
        if (res.ok && res.value) return res.value;
      } catch {
        // fall back to NSH storage
      }
      return nshStorageSecretStore.getToken();
    },
    async setToken(token: string): Promise<void> {
      const stored = KeychainStore.setSecret(service, account, token.trim());
      if (!stored) {
        await nshStorageSecretStore.setToken(token);
      }
    },
    async clearToken(): Promise<void> {
      try {
        KeychainStore.deleteSecret(service, account);
      } catch {
        // ignore
      }
      await nshStorageSecretStore.clearToken();
    },
  };
}

/**
 * Selects Keychain in release macOS builds and isolated NSH Storage in dev/headless test builds.
 */
export function resolveDefaultSecretStore(): SecretStore {
  try {
    if (!appInfo().development && KeychainStore.available()) {
      return createKeychainSecretStore();
    }
  } catch {
    // ignore
  }
  return nshStorageSecretStore;
}
