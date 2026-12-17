-- Run 4: signer decline flow + provider-based email delivery settings.
-- Strictly additive on the live database: only ADD COLUMN / CREATE TABLE IF NOT EXISTS.
ALTER TABLE submissions ADD COLUMN declined_at TEXT;
ALTER TABLE submissions ADD COLUMN decline_reason TEXT;
ALTER TABLE submitters ADD COLUMN declined_at TEXT;
ALTER TABLE submitters ADD COLUMN decline_reason TEXT;

CREATE TABLE IF NOT EXISTS email_settings (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  from_email TEXT NOT NULL,
  from_name TEXT,
  api_key TEXT,
  mailgun_domain TEXT,
  mailgun_region TEXT,
  webhook_url TEXT,
  webhook_auth TEXT,
  updated_at TEXT NOT NULL
);
