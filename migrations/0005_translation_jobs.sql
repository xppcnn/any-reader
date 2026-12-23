-- Background full-document EN->ZH translation jobs (single Owner, chunked Queue relay).
CREATE TABLE IF NOT EXISTS translation_jobs (
  id             TEXT PRIMARY KEY,
  doc_path       TEXT NOT NULL,
  target_lang    TEXT NOT NULL DEFAULT 'zh',
  prompt_version INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL DEFAULT 'queued',
  version        INTEGER NOT NULL DEFAULT 1,
  lease_until    INTEGER NOT NULL DEFAULT 0,
  total_count    INTEGER NOT NULL DEFAULT 0,
  done_count     INTEGER NOT NULL DEFAULT 0,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  next_index     INTEGER NOT NULL DEFAULT 0,
  attempts       INTEGER NOT NULL DEFAULT 0,
  error          TEXT NOT NULL DEFAULT '',
  items_json     TEXT NOT NULL DEFAULT '[]',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- Enforce at most one active (queued/running) job per document + language + prompt version.
CREATE UNIQUE INDEX IF NOT EXISTS idx_translation_jobs_one_active
  ON translation_jobs(doc_path, target_lang, prompt_version)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_translation_jobs_doc
  ON translation_jobs(doc_path, target_lang, prompt_version, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_translation_jobs_sweep
  ON translation_jobs(status, lease_until, updated_at);
