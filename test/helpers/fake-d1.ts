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

export interface AnnotationRow {
  id: string;
  doc_path: string;
  doc_kind: string;
  target_type: string;
  block_anchor: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  prefix: string;
  suffix: string;
  asset_key: string;
  color: string;
  note: string;
  qa_json: string;
  created_at: number;
  updated_at: number;
}

/**
 * Minimal in-memory D1 stand-in covering the statements used by the progress and annotations APIs.
 * It matches statements by their leading SQL shape instead of parsing SQL.
 */
export interface QaRow {
  id: string;
  doc_path: string;
  target_type: string;
  block_anchor: string;
  start_offset: number;
  end_offset: number;
  quote: string;
  asset_key: string;
  question: string;
  answer: string;
  created_at: number;
}

export class FakeD1 {
  readonly rows = new Map<string, Row>();
  readonly annotations: AnnotationRow[] = [];
  readonly qa: QaRow[] = [];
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
    if (this.sql.includes('FROM annotations WHERE id = ?')) {
      const id = String(this.args[0] ?? '');
      const row = this.db.annotations.find((item) => item.id === id);
      return row ? ({ ...row } as unknown as T) : null;
    }
    if (this.sql.includes('WHERE doc_path = ?')) {
      const key = String(this.args[0] ?? '');
      const row = this.db.rows.get(key);
      return row ? ({ ...row } as unknown as T) : null;
    }
    throw new Error(`FakeD1: unsupported first() SQL: ${this.sql}`);
  }

  async all<T>(): Promise<{ results: T[] }> {
    this.db.calls.push(this.sql);
    if (this.sql.includes('FROM qa_history WHERE doc_path = ?')) {
      const path = String(this.args[0] ?? '');
      const limit = Number(this.args[1] ?? 50);
      const list = this.db.qa
        .filter((row) => row.doc_path === path)
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, limit);
      return { results: list.map((row) => ({ ...row }) as unknown as T) };
    }
    if (this.sql.includes('FROM annotations WHERE doc_path = ?')) {
      const path = String(this.args[0] ?? '');
      const limit = Number(this.args[1] ?? 1000);
      const list = this.db.annotations
        .filter((row) => row.doc_path === path)
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, limit);
      return { results: list.map((row) => ({ ...row }) as unknown as T) };
    }
    if (this.sql.includes('FROM annotations ORDER BY updated_at DESC LIMIT ?')) {
      const limit = Number(this.args[0] ?? 200);
      const list = [...this.db.annotations].sort((a, b) => b.updated_at - a.updated_at).slice(0, limit);
      return { results: list.map((row) => ({ ...row }) as unknown as T) };
    }
    if (this.sql.includes('ORDER BY updated_at DESC LIMIT ?')) {
      const limit = Number(this.args[0] ?? 2000);
      const list = [...this.db.rows.values()].sort((a, b) => b.updated_at - a.updated_at).slice(0, limit);
      return { results: list.map((row) => ({ ...row }) as unknown as T) };
    }
    throw new Error(`FakeD1: unsupported all() SQL: ${this.sql}`);
  }

  async run(): Promise<{ success: true; meta: { changes: number } }> {
    this.db.calls.push(this.sql);
    if (this.sql.startsWith('DELETE FROM qa_history')) {
      const id = String(this.args[0] ?? '');
      const index = this.db.qa.findIndex((row) => row.id === id);
      if (index >= 0) this.db.qa.splice(index, 1);
      return { success: true, meta: { changes: index >= 0 ? 1 : 0 } };
    }
    if (this.sql.startsWith('INSERT INTO qa_history')) {
      const [id, doc_path, target_type, block_anchor, start_offset, end_offset, quote, asset_key, question, answer, created_at] =
        this.args as [string, string, string, string, number, number, string, string, string, string, number];
      this.db.qa.push({ id, doc_path, target_type, block_anchor, start_offset, end_offset, quote, asset_key, question, answer, created_at });
      return { success: true, meta: { changes: 1 } };
    }
    if (this.sql.startsWith('DELETE FROM annotations')) {
      const id = String(this.args[0] ?? '');
      const index = this.db.annotations.findIndex((row) => row.id === id);
      if (index >= 0) this.db.annotations.splice(index, 1);
      return { success: true, meta: { changes: index >= 0 ? 1 : 0 } };
    }
    if (this.sql.startsWith('INSERT INTO annotations')) {
      const [
        id,
        doc_path,
        doc_kind,
        target_type,
        block_anchor,
        start_offset,
        end_offset,
        quote,
        prefix,
        suffix,
        asset_key,
        color,
        note,
        qa_json,
        created_at,
        updated_at,
      ] = this.args as [
        string,
        string,
        string,
        string,
        string,
        number,
        number,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        number,
        number,
      ];
      this.db.annotations.push({
        id,
        doc_path,
        doc_kind,
        target_type,
        block_anchor,
        start_offset,
        end_offset,
        quote,
        prefix,
        suffix,
        asset_key,
        color,
        note,
        qa_json,
        created_at,
        updated_at,
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (this.sql.startsWith('UPDATE annotations SET')) {
      const [note, color, qa_json, updated_at, id] = this.args as [string, string, string, number, string];
      const row = this.db.annotations.find((item) => item.id === id);
      if (!row) return { success: true, meta: { changes: 0 } };
      row.note = note;
      row.color = color;
      row.qa_json = qa_json;
      row.updated_at = updated_at;
      return { success: true, meta: { changes: 1 } };
    }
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
