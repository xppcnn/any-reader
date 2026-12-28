-- Multi-tag taxonomy for web clips (single Owner).
CREATE TABLE IF NOT EXISTS clip_tags (
  clip_id    TEXT NOT NULL,
  tag        TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (clip_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_clip_tags_tag ON clip_tags(tag, clip_id);
CREATE INDEX IF NOT EXISTS idx_clip_tags_clip ON clip_tags(clip_id);
