-- Annotations (excerpts) and AI Q&A history (single Owner).
CREATE TABLE IF NOT EXISTS annotations (
  id           TEXT PRIMARY KEY,
  doc_path     TEXT NOT NULL,
  doc_kind     TEXT NOT NULL DEFAULT 'markdown',
  target_type  TEXT NOT NULL DEFAULT 'text',
  block_anchor TEXT NOT NULL DEFAULT '',
  start_offset INTEGER NOT NULL DEFAULT 0,
  end_offset   INTEGER NOT NULL DEFAULT 0,
  quote        TEXT NOT NULL DEFAULT '',
  prefix       TEXT NOT NULL DEFAULT '',
  suffix       TEXT NOT NULL DEFAULT '',
  asset_key    TEXT NOT NULL DEFAULT '',
  color        TEXT NOT NULL DEFAULT 'yellow',
  note         TEXT NOT NULL DEFAULT '',
  qa_json      TEXT NOT NULL DEFAULT '[]',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_annotations_doc ON annotations(doc_path, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_annotations_updated ON annotations(updated_at DESC);

CREATE TABLE IF NOT EXISTS qa_history (
  id           TEXT PRIMARY KEY,
  doc_path     TEXT NOT NULL,
  target_type  TEXT NOT NULL DEFAULT 'text',
  block_anchor TEXT NOT NULL DEFAULT '',
  start_offset INTEGER NOT NULL DEFAULT 0,
  end_offset   INTEGER NOT NULL DEFAULT 0,
  quote        TEXT NOT NULL DEFAULT '',
  asset_key    TEXT NOT NULL DEFAULT '',
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_qa_history_doc ON qa_history(doc_path, created_at DESC);
