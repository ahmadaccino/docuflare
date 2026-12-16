-- Fields reference template signer roles by their template submitter id; submissions create
-- fresh submitter rows per send, so keep the template role id alongside the submitter row.
ALTER TABLE submitters ADD COLUMN template_submitter_id TEXT;
