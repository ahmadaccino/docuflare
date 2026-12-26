-- Signing packets: several documents sent to the same signers behind one link and one email.
-- Strictly additive: only CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.
-- Every document stays a normal submission; these tables only group submissions and submitters.
CREATE TABLE IF NOT EXISTS signing_packets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_signing_packets_owner ON signing_packets(created_by, created_at);

CREATE TABLE IF NOT EXISTS signing_packet_items (
  id TEXT PRIMARY KEY,
  packet_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_signing_packet_items_packet ON signing_packet_items(packet_id, position);
CREATE INDEX IF NOT EXISTS idx_signing_packet_items_submission ON signing_packet_items(submission_id);

CREATE TABLE IF NOT EXISTS signing_packet_signers (
  id TEXT PRIMARY KEY,
  packet_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_signing_packet_signers_packet ON signing_packet_signers(packet_id, position);

CREATE TABLE IF NOT EXISTS signing_packet_signer_items (
  id TEXT PRIMARY KEY,
  packet_signer_id TEXT NOT NULL,
  packet_item_id TEXT NOT NULL,
  submitter_id TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_signing_packet_signer_items_signer ON signing_packet_signer_items(packet_signer_id, position);
CREATE INDEX IF NOT EXISTS idx_signing_packet_signer_items_item ON signing_packet_signer_items(packet_item_id);
CREATE INDEX IF NOT EXISTS idx_signing_packet_signer_items_submitter ON signing_packet_signer_items(submitter_id);
