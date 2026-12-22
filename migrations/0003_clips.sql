-- Web clips: metadata and task state only; article bodies live in R2.
CREATE TABLE IF NOT EXISTS clips (
  id            TEXT PRIMARY KEY,
  source_url    TEXT NOT NULL,
  canonical_url TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'queued',
  file_path     TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  lease_until   INTEGER NOT NULL DEFAULT 0,
  attempts      INTEGER NOT NULL DEFAULT 0,
  error         TEXT NOT NULL DEFAULT '',
  warnings      TEXT NOT NULL DEFAULT '[]',
  images        TEXT NOT NULL DEFAULT '[]',
  archived_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_clips_created ON clips(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_clips_delivery ON clips(status, updated_at);
