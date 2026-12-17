import type { ProgressKind } from '../../src/shared/types';

interface Row {
  doc_path: string;
  kind: ProgressKind;
  anchor: string;
  block_index: number;
  fraction: number;
  total: number;
  device: string;
  updated_at: number;
}

/**
 * Minimal in-memory D1 stand-in covering the statements used by the progress API.
 * It matches statements by their leading SQL shape instead of parsing SQL.
 */
export class FakeD1 {
  readonly rows = new Map<string, Row>();
  calls: string[] = [];

  prepare(sql: string): FakeD1Statement {
    return new FakeD1Statement(this, sql);
  }
}

class FakeD1Statement {
  private args: unknown[] = [];

  constructor(
    private readonly db: FakeD1,
    private readonly sql: string,
  ) {}

  bind(...args: unknown[]): this {
    this.args = args;
    return this;
  }

  async first<T>(): Promise<T | null> {
    this.db.calls.push(this.sql);
    if (this.sql.includes('WHERE doc_path = ?')) {
      const key = String(this.args[0] ?? '');
      const row = this.db.rows.get(key);
      return row ? ({ ...row } as unknown as T) : null;
    }
    throw new Error(`FakeD1: unsupported first() SQL: ${this.sql}`);
  }

  async all<T>(): Promise<{ results: T[] }> {
    this.db.calls.push(this.sql);
    if (this.sql.includes('ORDER BY updated_at DESC LIMIT ?')) {
      const limit = Number(this.args[0] ?? 2000);
      const list = [...this.db.rows.values()].sort((a, b) => b.updated_at - a.updated_at).slice(0, limit);
      return { results: list.map((row) => ({ ...row }) as unknown as T) };
    }
    throw new Error(`FakeD1: unsupported all() SQL: ${this.sql}`);
  }

  async run(): Promise<{ success: true; meta: { changes: number } }> {
    this.db.calls.push(this.sql);
    if (this.sql.startsWith('DELETE FROM reading_progress')) {
      const key = String(this.args[0] ?? '');
      const changes = this.db.rows.delete(key) ? 1 : 0;
      return { success: true, meta: { changes } };
    }
    if (this.sql.startsWith('INSERT INTO reading_progress')) {
      const [doc_path, kind, anchor, block_index, fraction, total, device, updated_at] = this.args as [
        string,
        ProgressKind,
        string,
        number,
        number,
        number,
        string,
        number,
      ];
      this.db.rows.set(doc_path, {
        doc_path,
        kind,
        anchor,
        block_index,
        fraction,
        total,
        device: device ?? '',
        updated_at,
      });
      return { success: true, meta: { changes: 1 } };
    }
    throw new Error(`FakeD1: unsupported run() SQL: ${this.sql}`);
  }
}
