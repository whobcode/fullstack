-- Usernames belong to the social side. When an account's name here is brought into line
-- with its name there (workers/src/core/social-account.ts), the old one is kept, so the
-- person can still log in to the game with the name they know and links to their profile
-- still work. Nobody else can take it.
--
-- Additive only: the deploy and this migration race on push, and the code treats a
-- missing table as "no former names" until it exists.
CREATE TABLE former_usernames (
  username   TEXT PRIMARY KEY COLLATE NOCASE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_former_usernames_user ON former_usernames(user_id);
