CREATE TABLE IF NOT EXISTS signer_attachments (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  submitter_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_signer_attachments_submission ON signer_attachments(submission_id);
