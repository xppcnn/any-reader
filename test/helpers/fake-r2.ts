export interface FakePutOptions {
  etag?: string;
  uploaded?: Date;
}

interface StoredObject {
  data: Uint8Array;
  etag: string;
  uploaded: Date;
}

/**
 * Minimal in-memory R2Bucket stand-in used by worker tests. Emulates the parts
 * of list/head/get this project relies on, including delimiter grouping and
 * cursor pagination (capped by `pageSize` to simulate the 1000-key page cap).
 */
export class FakeR2Bucket {
  private readonly store = new Map<string, StoredObject>();
  pageSize = 1000;
  listCalls = 0;
  getCalls = 0;
  headCalls = 0;

  private storeBytes(key: string, bytes: Uint8Array, options: FakePutOptions = {}): void {
    this.store.set(key, {
      data: bytes,
      etag: options.etag ?? `"etag-${bytes.length.toString(16)}-${key.length.toString(16)}"`,
      uploaded: options.uploaded ?? new Date('2026-03-01T00:00:00.000Z'),
    });
  }

  put(key: string, data: string | Uint8Array | ReadableStream, options: FakePutOptions = {}): unknown {
    if (data instanceof ReadableStream) {
      return (async () => {
        const bytes = new Uint8Array(await new Response(data).arrayBuffer());
        this.storeBytes(key, bytes, options);
        return this.meta(key, this.store.get(key)!);
      })();
    }
    const bytes =
      typeof data === 'string'
        ? new TextEncoder().encode(data)
        : data instanceof Uint8Array
          ? data
          : new Uint8Array(data as unknown as ArrayBuffer);
    this.storeBytes(key, bytes, options);
    return this.meta(key, this.store.get(key)!);
  }

  private meta(key: string, obj: StoredObject): Record<string, unknown> {
    return {
      key,
      size: obj.data.length,
      etag: obj.etag,
      httpEtag: obj.etag,
      uploaded: obj.uploaded,
      customMetadata: {},
      checksums: {},
      writeHttpMetadata: () => undefined,
    };
  }

  async list(options: R2ListOptions = {}): Promise<R2Objects> {
    this.listCalls += 1;
    const prefix = options.prefix ?? '';
    const delimiter = options.delimiter ?? '';

    type Entry = { kind: 'object'; key: string; obj: StoredObject } | { kind: 'prefix'; key: string };
    const entries: Entry[] = [];
    const seenPrefixes = new Set<string>();
    const keys = [...this.store.keys()].filter((key) => key.startsWith(prefix)).sort();

    for (const key of keys) {
      const rest = key.slice(prefix.length);
      if (delimiter) {
        const index = rest.indexOf(delimiter);
        if (index >= 0) {
          const folderKey = prefix + rest.slice(0, index + delimiter.length);
          if (!seenPrefixes.has(folderKey)) {
            seenPrefixes.add(folderKey);
            entries.push({ kind: 'prefix', key: folderKey });
          }
          continue;
        }
      }
      const obj = this.store.get(key);
      if (obj) entries.push({ kind: 'object', key, obj });
    }

    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 1000;
    const size = Math.min(limit, this.pageSize);
    const start = options.cursor ? Number(options.cursor) : 0;
    const safeStart = Number.isFinite(start) && start > 0 ? start : 0;
    const slice = entries.slice(safeStart, safeStart + size);
    const nextIndex = safeStart + slice.length;
    const truncated = nextIndex < entries.length;

    const objects = slice
      .filter((entry): entry is Extract<Entry, { kind: 'object' }> => entry.kind === 'object')
      .map((entry) => this.meta(entry.key, entry.obj));
    const delimitedPrefixes = slice.filter((entry) => entry.kind === 'prefix').map((entry) => entry.key);

    return {
      objects,
      delimitedPrefixes,
      truncated,
      ...(truncated ? { cursor: String(nextIndex) } : {}),
    } as unknown as R2Objects;
  }

  async head(key: string): Promise<R2Object | null> {
    this.headCalls += 1;
    const obj = this.store.get(key);
    if (!obj) return null;
    return this.meta(key, obj) as unknown as R2Object;
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.store.delete(key);
    }
  }

  async get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
    this.getCalls += 1;
    const obj = this.store.get(key);
    if (!obj) return null;

    const data = obj.data;
    let start = 0;
    let end = data.length;
    const range = options?.range as { offset?: number; length?: number; suffix?: number } | undefined;
    if (range && typeof range === 'object') {
      if (typeof range.suffix === 'number') {
        start = Math.max(0, data.length - range.suffix);
      } else if (typeof range.offset === 'number') {
        start = Math.min(data.length, Math.max(0, range.offset));
        end = typeof range.length === 'number' ? Math.min(data.length, start + Math.max(0, range.length)) : data.length;
      }
    }
    const slice = data.slice(start, end);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (slice.length > 0) controller.enqueue(slice);
        controller.close();
      },
    });
    return {
      ...this.meta(key, obj),
      body,
      size: slice.length,
      arrayBuffer: async () => slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength),
      text: async () => new TextDecoder().decode(slice),
    } as unknown as R2ObjectBody;
  }
}
