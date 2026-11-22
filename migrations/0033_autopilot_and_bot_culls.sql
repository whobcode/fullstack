-- 0033: new members replace bots, and auto-created characters play themselves
-- until their owner shows up.
--
-- autopilot: the cron spends this character's unspent stat points on a random
-- build each tick. Set for characters created on someone's behalf (the 8hues
-- sync); cleared the first time the owner uses the game.
--
-- free_rebuild: the owner never chose this character's class, so they may
-- change it once, keeping every level and XP point it earned while away.
ALTER TABLE characters ADD COLUMN autopilot INTEGER DEFAULT 0;
ALTER TABLE characters ADD COLUMN free_rebuild INTEGER DEFAULT 0;

-- One row per human account: the bot deleted to make room for them. No FK on
-- either id, so the record outlives both accounts. bot_user_id is NULL for
-- accounts that predate culling and so remove nothing.
CREATE TABLE IF NOT EXISTS bot_culls (
  member_user_id TEXT PRIMARY KEY,
  bot_user_id TEXT,
  bot_gamertag TEXT,
  bot_level INTEGER,
  culled_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Humans from before the 8hues members (the owner's and test accounts) do not
-- remove a bot. Every 8hues member, and every human account created from here
-- on, has no row and so removes one.
INSERT OR IGNORE INTO bot_culls (member_user_id)
  SELECT id FROM users
  WHERE coalesce(is_bot, 0) = 0 AND coalesce(password_hash, '') NOT LIKE '8hues:%';

-- 8hues members already synced: none chose their class, so all may rebuild;
-- those who have never signed in go on autopilot.
UPDATE characters SET free_rebuild = 1
  WHERE user_id IN (SELECT id FROM users WHERE password_hash LIKE '8hues:%');
UPDATE characters SET autopilot = 1
  WHERE user_id IN (SELECT id FROM users WHERE password_hash LIKE '8hues:%')
    AND user_id NOT IN (SELECT user_id FROM sessions);
