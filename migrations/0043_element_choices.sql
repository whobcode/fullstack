-- Elements for every player who made a character before elements existed.
--
-- 0037 gave elements to bots only and left human rows NULL, to be picked at
-- first access. Anyone who had already been through first access never saw that
-- picker, so their characters have carried no element since. Their player asked
-- for this: until they next log in, each of those characters carries a random
-- element, and when they do log in they get a screen to choose their element and
-- their class (workers/src/core/element-choice.ts).
--
-- element_choices holds the characters still waiting on that screen. A row goes
-- when the player chooses or keeps what they have. Kies warriors are listed too,
-- so they may choose a class, but never get an element: a kies conjures nothing.
--
-- Purely additive, so it can race the Workers Builds deploy: until this table
-- exists, the code reads it as "nobody is waiting".
CREATE TABLE IF NOT EXISTS element_choices (
  character_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO element_choices (character_id)
SELECT c.id
FROM characters c JOIN users u ON u.id = c.user_id
WHERE COALESCE(u.is_bot, 0) = 0
  AND c.first_game_access_completed = 1
  AND c.class IS NOT NULL
  AND c.element IS NULL;

UPDATE characters
SET element = CASE abs(random()) % 8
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
  AND class <> 'kies'
  AND id IN (SELECT character_id FROM element_choices);
