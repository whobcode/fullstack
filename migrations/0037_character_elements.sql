-- One element to each being, never more.
--
-- Eight of the ten crystals answer to a hand: light, darkness, air, fire, water,
-- earth, energy, ice. The twins (love, hate) answer to nobody and are not stored
-- here. A kies warrior conjures nothing, so their element stays NULL forever —
-- that invariant is enforced in app code on every write path, and the battle
-- engines coerce it again when they load a character.
--
-- No CHECK constraint: SQLite cannot add one to an existing table without a full
-- rebuild, and rebuilding `characters` would fire ON DELETE CASCADE into
-- trophies, character_abilities, character_story_progress, skill_allocations and
-- battles. The permitted values live in workers/src/core/elements.ts and are
-- validated by zod on the way in. This migration is purely additive, so it is
-- safe to race the Workers Builds deploy.
ALTER TABLE characters ADD COLUMN element TEXT;

-- Players choose their own, so every human row is deliberately left NULL until
-- they pick at first access. Bots cannot choose, and a bot with no element would
-- make every PvE fight element-blind, so spread them evenly across the eight.
-- Bot kies warriors are skipped: they conjure nothing, like any other kies.
UPDATE characters
SET element = CASE abs(rowid) % 8
    WHEN 0 THEN 'fire'
    WHEN 1 THEN 'water'
    WHEN 2 THEN 'ice'
    WHEN 3 THEN 'earth'
    WHEN 4 THEN 'air'
    WHEN 5 THEN 'energy'
    WHEN 6 THEN 'light'
    ELSE 'darkness'
  END
WHERE element IS NULL
  AND class IS NOT NULL
  AND class <> 'kies'
  AND user_id IN (SELECT id FROM users WHERE is_bot = 1);
