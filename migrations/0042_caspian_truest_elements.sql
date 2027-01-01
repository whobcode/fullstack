-- Caspian's and truest's elements, as their player asked.
--
-- Caspian is a water weaver. His water is refined far enough that he conjures
-- and shapes ice, but the lore has only water weavers, so his element is water;
-- the ice is a mastery, kept in workers/src/core/mastery.ts, and it changes how
-- his power looks, not the element chart. truest is fire.
--
-- Keyed by character id, because gamertags can change. A kies warrior conjures
-- nothing, so the class guard keeps that invariant if either is ever rebuilt as
-- one. Purely additive: safe to race the Workers Builds deploy.
UPDATE characters SET element = 'water'
WHERE id = 'fda63793-7d12-4f9c-aac4-8a17757294b8' AND class <> 'kies';

UPDATE characters SET element = 'fire'
WHERE id = '58d6fbcc-eef3-47d5-991a-8072830513c3' AND class <> 'kies';
