-- The clan feature was removed from the game (PR 67). Clan size only ever
-- multiplied equipment attack and defence, which had been 0 since abilities
-- became stat points, so nothing read these rows any more. Deleted at the
-- owner's request on 2027-01-01.
DROP INDEX IF EXISTS idx_clan_members_character;
DROP TABLE IF EXISTS clan_members;
