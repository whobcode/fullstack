-- Emails of deleted accounts, so the member syncs don't bring them back.
--
-- Two crons copy members in from elsewhere: shade's own 8hues sync
-- (core/hues-sync.ts) and cftwit's, which reads this database. Both create
-- whoever is missing, so without a record of who left on purpose, deleting an
-- 8hues member's account here would be undone within the quarter hour: a fresh
-- account, a fresh character, and a social profile again on hwmnbn.me.
--
-- Only a sha256 of the lowercased, trimmed address is kept. Deletion is meant to
-- remove the person's data; the hash is enough to recognise the address when a
-- sync offers it again and says nothing about it to anyone reading the table.
--
-- Written by core/account-deletion.ts, and by cftwit for its own copy of the
-- address. A person can still come back: signing up again creates an account
-- directly, and this table only stops the syncs from doing it for them.
CREATE TABLE IF NOT EXISTS deleted_accounts (
  email_hash TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
