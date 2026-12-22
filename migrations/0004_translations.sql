-- Cached EN->ZH block translations for Markdown documents (single Owner).
CREATE TABLE IF NOT EXISTS translations (
  doc_path       TEXT NOT NULL,
  content_hash   TEXT NOT NULL,
  target_lang    TEXT NOT NULL DEFAULT 'zh',
  prompt_version INTEGER NOT NULL DEFAULT 1,
  translated     TEXT NOT NULL,
  model          TEXT NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (doc_path, content_hash, target_lang, prompt_version)
);

CREATE INDEX IF NOT EXISTS idx_translations_doc
  ON translations(doc_path, target_lang, prompt_version);
