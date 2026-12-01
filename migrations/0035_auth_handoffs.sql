-- 0035: one-time tokens that hand a cftwit login over to a shade session.
--
-- cftwit owns the hwmnbn.me apex and creates the shade users row on signup
-- (its src/shade.ts), but it never sets a shade password — so those accounts
-- had no way to reach the game at all. The emailed magic link was the only
-- door, and it is shut for anyone who signed up without an email, which cftwit
-- allows.
--
-- So cftwit mints a row here for a user it has already authenticated, and
-- shade's GET /api/auth/handoff trades it for a normal sessions row. The table
-- lives in social_rpg_db rather than cftwit's own database because the
-- redeeming side is shade, and D1 has no cross-database reads: shade must be
-- able to validate the token with the same binding it uses to write the
-- session. cftwit reaches it through its SHADE_DB binding.
--
-- Only the sha256 of the token is stored, exactly as sessions and
-- magic_link_tokens do, so a dump of this table cannot be replayed. TTL is 60
-- seconds and redemption is single-use (used_at), which is what keeps a token
-- that leaks into a Referer header or a shared URL from being worth anything.
-- Redeemed and expired rows are deleted opportunistically by the endpoint.

CREATE TABLE auth_handoffs (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  used_at    TIMESTAMP
);

-- user_id is an ON DELETE CASCADE child, and SQLite scans the child table to
-- find its rows unless the column is indexed (see 0034).
CREATE INDEX idx_auth_handoffs_user ON auth_handoffs(user_id);
