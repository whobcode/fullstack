-- Deleting a user or character cascades (or sets NULL) through every child
-- table, and SQLite finds the child rows by scanning unless the child's
-- foreign-key column is indexed. Bot culls delete whole bots with ~800
-- battles each; every battle then had to scan all of battle_feed (500k+
-- rows) for battle_id, which blew D1's CPU limit. Index every FK column a
-- user/character delete walks that had no index of its own.

-- The heavy ones: battle history.
CREATE INDEX IF NOT EXISTS idx_battle_feed_battle ON battle_feed(battle_id);
CREATE INDEX IF NOT EXISTS idx_battle_feed_attacker ON battle_feed(attacker_id);
CREATE INDEX IF NOT EXISTS idx_battle_feed_defender ON battle_feed(defender_id);
CREATE INDEX IF NOT EXISTS idx_battles_winner ON battles(winner_char_id);
CREATE INDEX IF NOT EXISTS idx_battle_turns_battle ON battle_turns(battle_id);
CREATE INDEX IF NOT EXISTS idx_battle_turns_actor ON battle_turns(actor_char_id);
CREATE INDEX IF NOT EXISTS idx_hitlist_claimed_by ON hitlist(claimed_by_character_id);
CREATE INDEX IF NOT EXISTS idx_hitlist_attacks_hitlist ON hitlist_attacks(hitlist_id);
CREATE INDEX IF NOT EXISTS idx_leaderboard_entries_character ON leaderboard_entries(character_id);

-- Social side, small today, same problem as it grows.
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id);
CREATE INDEX IF NOT EXISTS idx_groups_owner ON groups(owner_id);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
CREATE INDEX IF NOT EXISTS idx_reactions_post ON reactions(post_id);
CREATE INDEX IF NOT EXISTS idx_profile_comments_author ON profile_comments(author_user_id);
CREATE INDEX IF NOT EXISTS idx_contact_matches_matched ON contact_matches(matched_user_id);
CREATE INDEX IF NOT EXISTS idx_suggestion_dismissals_suggested ON suggestion_dismissals(suggested_user_id);
