-- Phase 2A: block-anchored cross-device reading progress (single Owner).
CREATE TABLE IF NOT EXISTS reading_progress (
  doc_path    TEXT PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'markdown',
  anchor      TEXT NOT NULL,
  block_index INTEGER NOT NULL,
  fraction    REAL NOT NULL,
  total       INTEGER NOT NULL DEFAULT 0,
  device      TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reading_progress_updated ON reading_progress(updated_at DESC);
