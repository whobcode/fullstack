-- Story mode: Part One of Shadow & Light, playable.
--
-- 0038 listed the chapters; this gives each one something to do. Every scene of the
-- book is one mission. Missions spend energy, which until now regenerated and could
-- be levelled but bought nothing, and are run a few times to master. Eight of them
-- are fights. Mastering a chapter teaches the character one of Mercy's powers.
--
-- `missions` and `mission_completions` have existed, empty and unread, since 0002.
-- They were designed for exactly this, so they are used rather than duplicated.
--
-- Additive only: the deploy and this migration race on push, and the old worker
-- ignores everything below.

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------

ALTER TABLE missions ADD COLUMN chapter_number INTEGER;   -- NULL: not a story mission
ALTER TABLE missions ADD COLUMN scene_number INTEGER;     -- 1-based, in the book's order
ALTER TABLE missions ADD COLUMN mastery_runs INTEGER NOT NULL DEFAULT 5;
ALTER TABLE missions ADD COLUMN boss_json TEXT;           -- set: the mission is a fight (core/story.ts, Boss)
CREATE UNIQUE INDEX idx_missions_scene ON missions(chapter_number, scene_number);

ALTER TABLE story_chapters ADD COLUMN library_url TEXT;   -- where the chapter itself can be read
ALTER TABLE story_chapters ADD COLUMN ability_id TEXT REFERENCES abilities(id); -- taught on mastery

-- Spending energy is the one write every mission makes, and a guarded UPDATE that
-- matches no rows is not an error in SQLite: a db.batch() would carry on and pay out
-- a run nobody paid for. This makes overspending abort the whole batch, the way
-- characters_no_overdraft does for currency.
CREATE TRIGGER characters_no_negative_energy
BEFORE UPDATE OF current_energy ON characters
WHEN NEW.current_energy < 0
BEGIN
    SELECT RAISE(ABORT, 'insufficient energy');
END;

-- ---------------------------------------------------------------------------
-- Story abilities
--
-- kind 'story' is counted by the battle maths exactly like 'equipment', but it is
-- never for sale, never sold back, and sits outside the 12-slot cap (whose trigger only
-- counts 'equipment'). attack_value and defense_value are stat points, as they are
-- for every other ability. Each is one copy, worth one copy of what the store sells
-- at that chapter's level; all twelve together come to 2,150 points, about one maxed
-- store slot. Retuning story rewards is editing this table.
-- ---------------------------------------------------------------------------

INSERT INTO abilities (id, name, category, kind, focus, attack_value, defense_value, cost, level_requirement, max_quantity, sellback_pct, description) VALUES
('story-rooted', 'Rooted', 'physical', 'story', 'def', 10, 40, 0, 6, 1, 0, 'The floor pitches like a boat, and you don''t.'),
('story-the-asking', 'The Asking', 'sensory', 'story', 'atk', 60, 40, 0, 11, 1, 0, 'You stopped pushing. The dark comes when it''s asked.'),
('story-weave', 'Weave', 'transformation', 'story', 'atk', 120, 80, 0, 16, 1, 0, 'Threads finer than hair, twisted into a cord that lifts a car.'),
('story-the-fold', 'The Fold', 'transformation', 'story', 'def', 60, 140, 0, 20, 1, 0, 'Every shadow has an inside, and you know how to open it.'),
('story-raise-a-shade', 'Raise a Shade', 'transformation', 'story', 'atk', 140, 60, 0, 25, 1, 0, 'What you hold, you can raise.'),
('story-step-through', 'Step Through', 'physical', 'story', 'atk', 120, 80, 0, 30, 1, 0, 'Into one shadow, and out of another two hundred miles away.'),
('story-light-makes-shadow', 'Light Makes Shadow', 'sensory', 'story', 'atk', 140, 60, 0, 35, 1, 0, 'The brighter they make it, the darker it is behind them.'),
('story-empty-hand', 'Empty Hand', 'physical', 'story', 'def', 50, 150, 0, 40, 1, 0, 'The gun is gone before the fingers close.'),
('story-nine-days-listening', 'Nine Days Listening', 'sensory', 'story', 'def', 60, 140, 0, 45, 1, 0, 'No room is closed to someone who''s already in it.'),
('story-window-and-door', 'Window and Door', 'transformation', 'story', 'atk', 140, 60, 0, 49, 1, 0, 'Every shadow on Earth is one, and also the other.'),
('story-shoulder-the-beam', 'Shoulder the Beam', 'physical', 'story', 'def', 40, 160, 0, 54, 1, 0, 'No shadows in this one. You put your shoulder under it and lift.'),
('story-just-a-shadow', 'Just a Shadow', 'sensory', 'story', 'def', 100, 100, 0, 59, 1, 0, 'It doesn''t move until you do.');

-- ---------------------------------------------------------------------------
-- Chapters
--
-- unlock_level is also the XP budget. A chapter pays exactly the XP that separates
-- its own unlock level from the next chapter's, and the last one pays up to level 64
-- (PART_ONE_END_LEVEL in core/story.ts), so a level-1 character who only ever plays
-- the story reaches each gate as they finish the chapter before it and ends Part One
-- at 64. Moving a gate here moves the XP with it.
-- ---------------------------------------------------------------------------

UPDATE story_chapters SET unlock_level = 1, ability_id = NULL, library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/prologue' WHERE chapter_number = 0;
UPDATE story_chapters SET unlock_level = 6, ability_id = 'story-rooted', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/mercy' WHERE chapter_number = 1;
UPDATE story_chapters SET unlock_level = 11, ability_id = 'story-the-asking', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/the-dark-room' WHERE chapter_number = 2;
UPDATE story_chapters SET unlock_level = 16, ability_id = 'story-weave', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/weaver' WHERE chapter_number = 3;
UPDATE story_chapters SET unlock_level = 20, ability_id = 'story-the-fold', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/the-hold' WHERE chapter_number = 4;
UPDATE story_chapters SET unlock_level = 25, ability_id = 'story-raise-a-shade', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/shades' WHERE chapter_number = 5;
UPDATE story_chapters SET unlock_level = 30, ability_id = 'story-step-through', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/a-clean-house' WHERE chapter_number = 6;
UPDATE story_chapters SET unlock_level = 35, ability_id = 'story-light-makes-shadow', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/light-makes-shadow' WHERE chapter_number = 7;
UPDATE story_chapters SET unlock_level = 40, ability_id = 'story-empty-hand', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/city-hall' WHERE chapter_number = 8;
UPDATE story_chapters SET unlock_level = 45, ability_id = 'story-nine-days-listening', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/washington' WHERE chapter_number = 9;
UPDATE story_chapters SET unlock_level = 49, ability_id = 'story-window-and-door', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/lord-mercy' WHERE chapter_number = 10;
UPDATE story_chapters SET unlock_level = 54, ability_id = 'story-shoulder-the-beam', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/quira' WHERE chapter_number = 11;
UPDATE story_chapters SET unlock_level = 59, ability_id = 'story-just-a-shadow', library_url = 'https://library.hwmnbn.me/whobshade/lib/books/book-one/her-shadow' WHERE chapter_number = 12;

-- ---------------------------------------------------------------------------
-- Missions
--
-- xp_reward stays 0: story XP is worked out from the chapter's budget above. A fight
-- costs twice a run and is mastered by one win.
--
-- boss_json: name, optional element, and hp/atk/def weights. The enemy is built from
-- the points a story character has by that chapter, times these (core/story.ts).
-- ---------------------------------------------------------------------------

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-00-01', 0, 1, 1, 'Ten Crystals',
 'A pink sun turns its ten worlds to crystal, crosses the dark, and buries itself in ours. The ten come down as streaks of color and sink to the core without a sound, and then every fault line on Earth wakes at once. Feel what rises afterward: through stone, through groundwater, into everything alive, and into you.',
 2, 1, 42, 57, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-01-01', 1, 1, 101, 'The Long Way Home',
 'Forty minutes on the bus with Dre Whitlock two rows back, and then three pairs of sneakers hit the sidewalk behind you. Run for the gap in the fence you''ve known about since you were ten. Get under the dead Buick, lie flat, and let the dark have you until they give up.',
 2, 6, 68, 92, 5, NULL),
('story-01-02', 1, 2, 102, 'Plates in the Sink',
 'Curtis is at the kitchen table with his notebook and his rules, and he has already decided that whatever''s wrong is your fault. Say as little as you can, wash the plates, and don''t let him ask twice about the blood on your sleeve. When you can''t breathe in there anymore, go out the window to the one place that''s yours: the carport roof.',
 2, 6, 68, 92, 5, NULL),
('story-01-03', 1, 3, 103, 'Ten Streams',
 'Ten streaks of color come down over the trees, and the whole street goes outside to look. Nine of them are beautiful. Keep your eyes on the tenth, the one so dark it looks like a crack in the sky. It feels like it''s looking back.',
 2, 6, 68, 92, 5, NULL),
('story-01-04', 1, 4, 104, 'Say Yes',
 'Before dawn the house picks itself up and throws you at the wall. Get to the doorway and hold on, until something comes up through the floor and fills the place in you that''s been empty for years, and you can let go of the frame and not fall. Then a voice asks you what you want. Nobody ever has.',
 2, 6, 68, 92, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-02-01', 2, 1, 201, 'Useful',
 'No power, no signal, and half the block is on its knees in the rubble. Pull boards with everyone else, and haul a case of water two miles to Dellwood and back. When you finally stand still in your own kitchen, watch your shadow. It''s a heartbeat late.',
 2, 11, 94, 126, 5, NULL),
('story-02-02', 2, 2, 202, 'Stop Pushing',
 'You close your eyes and you''re standing on a black floor with no walls, and your own shadow won''t lift for anything. Push with the anger. Push with the fear. Push until your ears ring, and then quit pushing, and ask it the way you''ve always wanted to be asked.',
 2, 11, 94, 126, 5, NULL),
('story-02-03', 2, 3, 203, 'What the Dark Can Feel',
 'Go back every night and learn: how to listen through a shadow, how to vanish inside one, how to ask one to hold. Then a power line comes down in the street, and a barefoot little boy runs straight for it, and you''re half a block away. Reach for the shadow of the fence.',
 2, 11, 94, 126, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-03-01', 3, 1, 301, 'Eleven Minutes of Names',
 'School comes back in trailers on the football field, and it takes eleven minutes to read the names of the kids who don''t. Across the grass, Dre presses his hands together and mouths the old joke, and every shadow on that field leans toward him. Let go of them, one thread at a time. Not here.',
 3, 16, 178, 241, 5, NULL),
('story-03-02', 3, 2, 302, 'Behind the Last Trailer',
 'Dre has a stun gun now, and Kendall and Bryce are with him, waiting where no teacher can see. It''s almost six, and every trailer on the field is throwing a long shadow across the grass. Walk over there anyway. You aren''t counting to get through it this time.',
 6, 16, 357, 483, 1, '{"name": "Dre Whitlock", "hp": 1, "atk": 0.25, "def": 0.25, "win": "Their own shadows close around their ankles. You make him say it, the word he''s been saying to you for six years, and then you let them run.", "lose": "You grab the dark in one clumsy lump and it comes apart in your hands. Breathe. Ask it; don''t shove."}'),
('story-03-03', 3, 3, 303, 'Finer Than Hair',
 'The dark was never one solid thing. It''s threads, thinner than hair, running every way at once. Draw one out, twist it with another, ruin it a hundred times and start again, until there''s a cord in your hands no thicker than a shoelace and the back end of your mother''s car is off the ground.',
 3, 16, 178, 241, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-04-01', 4, 1, 401, 'Ice on Overton Crossing',
 'The winter you turn sixteen, nobody remembers, and you find that you don''t mind. In the blue dusk of the ice storm a pickup slides sideways down the hill toward four people at a bus shelter. Weave faster than you ever have, stop it a foot from the glass, and walk away before anyone thinks to look for you.',
 3, 20, 217, 293, 5, NULL),
('story-04-02', 4, 2, 402, 'The Inside of a Shadow',
 'Fold a thread into itself, and again, and again, until it stops being a thread and opens: a cool gray room the size of a shoebox that isn''t anywhere. Make it bigger. A cup goes in, then a kitchen chair, then a rusted bicycle. The Voice mentions that people are heavier, and you don''t ask what it means.',
 3, 20, 217, 293, 5, NULL),
('story-04-03', 4, 3, 403, 'Too Slow',
 'You feel the corner store on Dellwood go wrong from a mile away: Dre at the counter, the pistol coming down, old Mr. Pruitt on the tile. You''re too late to stop it. Hold the shadow around him until the ambulance comes, and afterward find his glasses in the dark under the counter and get them home to him.',
 3, 20, 217, 293, 5, NULL),
('story-04-04', 4, 4, 404, 'The Broken Streetlight',
 'Two weeks of watching, and you know his route better than he does: down Dellwood, a little after one, under the light that''s been dead since the quakes. He carries a gun now, and he''s been afraid of the dark since the trailer. Open the seam when he steps into the middle of it.',
 6, 20, 434, 586, 1, '{"name": "Dre, Armed", "hp": 1, "atk": 0.33, "def": 0.25, "win": "He drops through without a sound, and in the gray his pistol only clicks. He tells you about his little sister, nine years old. You take from the light in him anyway, and it feels wonderful, and that ought to worry you more than it does.", "lose": "The seam slips. He bolts past the dead streetlight with his hand on the gun, and you lie on your mattress with your heart slamming. He''ll walk home this way again."}'),
('story-04-05', 4, 5, 405, 'The Vigil',
 'Forty people stand under the broken streetlight with candles in paper cups. Go, and stand at the very back with your hood up. Dre''s little sister is in front in pink sneakers, and when the wind takes her candle she doesn''t cry; she just keeps holding it. Look at her for as long as you can.',
 3, 20, 217, 293, 5, NULL),
('story-04-06', 4, 6, 406, 'One Year',
 'Climb back onto the carport roof and find the patch of sky the streams came out of. A year ago you couldn''t lift your own shadow off a floor. Count up everything you''ve learned since then, and what it cost, and who''s paying for it.',
 3, 20, 217, 293, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-05-01', 5, 1, 501, 'What You Hold',
 'Kneel in the gray and lay your hand down where Dre''s shadow would be, if there were any light to make one. Something peels up under your palm with his height and his shoulders and no face at all. It goes down on one knee and waits. It will never ask you why.',
 4, 25, 340, 460, 5, NULL),
('story-05-02', 5, 2, 502, 'The Worst Summer',
 'The ground slides, the grid fails, and parts of Memphis come apart in the dark. Kendall has a knife and a new crew, and he''s just used it on a woman outside the check-cashing place. He''s sitting in the shadow of a dumpster, counting her money. Come up out of it.',
 8, 25, 680, 920, 1, '{"name": "Kendall", "hp": 1, "atk": 0.28, "def": 0.25, "win": "The knife goes through you like smoke. He says he only ever laughed. The ground opens under him, and you hold the shade around the woman until the sirens come. She lives.", "lose": "He swings wild and runs, and you aren''t strong enough to hold him and keep her breathing at the same time. You choose her. He''ll stop to count the money again."}'),
('story-05-03', 5, 3, 503, 'The Hush',
 'Stand twelve shades at the ends of twelve streets and tell them to do nothing at all. The blocks go quiet, and people start giving the quiet a name. Plenty of them are afraid. Miss Ida leaves a plate of cornbread on her porch rail every evening and says thank you.',
 4, 25, 340, 460, 5, NULL),
('story-05-04', 5, 4, 504, 'Peace Is Kept',
 'The Voice finally asks what you want, and you''re surprised by how ready the answer is: for all of it to stop. It tells you that peace has never once happened by itself. Look down at your hands, which have started weaving without you, and decide.',
 4, 25, 340, 460, 5, NULL),
('story-05-05', 5, 5, 505, 'Mostly',
 'A shade is waiting at the foot of your mattress like a dog that wants to go out. Send it away, lie still, and listen through the shadow under your mother''s door while she tells a friend about all the people going missing. Bad people, she says. Mostly.',
 4, 25, 340, 460, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-06-01', 6, 1, 601, 'Salt',
 'Curtis has made a list of names, and now he''s started hunting. Follow him through the shadows of the yards as he walks Dellwood with a flashlight and a jar of salt, right up to one of your shades. Keep it still, whatever he throws. When he finally runs home, the first thing he looks at is the floor under your door.',
 4, 30, 391, 529, 5, NULL),
('story-06-02', 6, 2, 602, 'The Hallway',
 'You sleep too hard, and a shade comes up through the floor to wait for you, and Curtis opens the door. He has a fistful of your hoodie and he''s walking you back into the wall, the way he has since you were nine. You aren''t nine.',
 8, 30, 782, 1058, 1, '{"name": "Curtis", "hp": 1, "atk": 0.23, "def": 0.25, "win": "Every shadow in the house closes at once. When the flashlight stops rolling, the hall is empty. Your hands are shaking again, after all this time.", "lose": "For a second you''re nine years old, and a second is all he needs. Get up. Every shadow in this house is yours."}'),
('story-06-03', 6, 3, 603, 'Swept',
 'Curtis kneels in the gray with his notebook against his chest, praying. You''ve had a speech ready since you were nine, and when it comes to it there''s only one word in it. Then you take more from him than you''ve ever taken from anyone, and for a while afterward you can''t feel your fingers.',
 4, 30, 391, 529, 5, NULL),
('story-06-04', 6, 4, 604, 'Two Days',
 'It takes your mother two days to notice that he''s gone. Then she looks at you, really looks, and sees all of it, and what''s in her face is fear. Fold her a small gray room of her own, weave her a chair, and promise yourself you''ll never take so much as a thread.',
 4, 30, 391, 529, 5, NULL),
('story-06-05', 6, 5, 605, 'The Yellow House',
 'Go hand over hand down the shadows of the interstate, two hundred miles, until you hear a laugh in a driveway that''s shaped like yours. He has your chin. He has two little boys and a wall of photographs, and none of them are you. Take him, and then make yourself look at the five-year-old who sits under the hoop until midnight, holding the ball.',
 4, 30, 391, 529, 5, NULL),
('story-06-06', 6, 6, 606, 'One Rule',
 'Take every rule down off the refrigerator. Wash the dishes, even the clean ones, and make your mother''s bed, and set her work shoes side by side at the foot of it. Then find the marker and, in letters as careful as his ever were, write one rule of your own.',
 4, 30, 391, 529, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-07-01', 7, 1, 701, 'The Ferry',
 'Three in the morning below the old cobblestones, and a stolen ferry is coming across from Arkansas with its lights off: nine men, nine rifles, a hold full of crates. You''ve never taken this many at once, and never while standing there in your own body. Wait for it to bump the landing.',
 10, 35, 1105, 1495, 1, '{"name": "The Gunrunners", "hp": 1, "atk": 0.21, "def": 0.25, "win": "They shoot at the dark, and every muzzle flash gives each of them a bigger shadow. The ferry drifts off with nobody aboard. After that it gets easier. It gets so easy that you take Mr. Earl, who once gave you a cold Coke and never hurt anyone.", "lose": "Nine rifles open up at once and you lose your grip on the deck. The ferry grinds back out into the current. It''ll have to land somewhere."}'),
('story-07-02', 7, 2, 702, 'Front Street',
 'The parking garage on Front Street comes down, four floors at once. Send the shades into the rubble where no crew can go, then go down yourself and weave pillars between the slabs while they carry people out. It''s the heaviest thing you''ve ever held. Hold it nine seconds longer than you think you can; there''s one more man down there.',
 5, 35, 552, 747, 5, NULL),
('story-07-03', 7, 3, 703, 'Eight Trucks',
 'They''ve studied you for half a year and decided you''re afraid of the light, so they''ve brought all of it: floodlight towers on every side of the house, snipers, a helicopter, a battering ram at the back door. In your kitchen the shadows shrink to almost nothing. Now look at what''s lying behind every man out there.',
 10, 35, 1105, 1495, 1, '{"name": "The Floodlight Team", "element": "light", "hp": 1, "atk": 0.14, "def": 0.25, "win": "You don''t go out. You go through. One agent works it out and kneels right under a lamp, where she has almost no shadow at all, and you admire her for it, and you turn off the light. Then you let the house burn.", "lose": "White on every side, and you''re reaching for shadows that aren''t there. You''re looking in the wrong place. The brighter they make it, the darker it is behind them."}'),
('story-07-04', 7, 4, 704, 'Where They''re Sent From',
 'They''ll keep coming, the Voice says, a little stronger every month, a little smarter, forever. Stand on the black floor with the threads running through your fingers and follow that thought all the way down, to the people who do the sending.',
 5, 35, 552, 747, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-08-01', 8, 1, 801, 'Empty Racks',
 'There''s an army in Shelby County now. Every night, take the rifles out of its armories and the shells out of its tanks, and hurt no one. On Poplar Avenue a boy your own age points his gun at you with shaking hands, and then lowers it, and tells you he hasn''t heard from his mother in two weeks.',
 5, 40, 616, 834, 5, NULL),
('story-08-02', 8, 2, 802, 'The Line at the Checkpoint',
 'Nashville is half gone, and the cars are lined up for miles to get into Memphis. A woman who''s slept in hers for three nights sees a shade standing at the end of the block, and she pulls over and cries, the way you cry when somebody finally takes the weight. They''re asking for you. Go and give them the words.',
 5, 40, 616, 834, 5, NULL),
('story-08-03', 8, 3, 803, 'Noon on a Tuesday',
 'Step out of the shadow under the council''s desk in a black hoodie, on live television, and tell Memphis who''s been keeping it. One officer reaches for a gun that isn''t there anymore. Then Brenda Wallace, whose district has buried too many of its children, stands up and asks you whether you mean never. Answer her.',
 5, 40, 616, 834, 5, NULL),
('story-08-04', 8, 4, 804, 'The Convoy',
 'Six thousand soldiers are coming down Interstate 40 at sunset, the last real force the state has left. The pines are laying their shadows across all four lanes. Stand your shades along both shoulders, for miles, and let the trucks come around the curve.',
 10, 40, 1232, 1667, 1, '{"name": "The National Guard Convoy", "hp": 1, "atk": 0.19, "def": 0.25, "win": "The big gun empties itself straight through them, and not one of them turns its head. When the soldiers climb down there''s nothing left in their hands. You tell them to go home to their families, and most of them do.", "lose": "The line breaks and the lead trucks push through. Fall back toward Memphis. There''s a lot of road left, and the sun is still going down."}'),
('story-08-05', 8, 5, 805, 'The Pyramid',
 'You need a place that people can look at. Fill the broken glass of the Pyramid with woven dark, lay a black floor over the floodwater, and leave the top empty. Every evening a crowd gathers on the riverbank to watch it go dark, and one night a reporter puts a title in front of your name, and for the first time in your life it isn''t a joke.',
 5, 40, 616, 834, 5, NULL),
('story-08-06', 8, 6, 806, 'Every Option',
 'The President is on the television over a bar on Beale Street, and the whole room has gone quiet to hear her. She says that every option is on the table, and you know what that means. Look at the shadow lying behind her on the blue curtain.',
 5, 40, 616, 834, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-09-01', 9, 1, 901, 'Nine Days',
 'Every building in Washington has a basement, and every basement has a corner. Spend nine days in them. Hear the generals plan around you without once using your name, and lift the bombs off their racks in the dark of the bays. Hear the President pray at night like someone out of practice, and wait with her for an answer that doesn''t come.',
 6, 45, 816, 1104, 5, NULL),
('story-09-02', 9, 2, 902, 'The Situation Room',
 'The order is on the table and she''s picked up the pen. Stand up at the far end. Keep your hands in your pocket so that nobody sees them shake. When she asks you who gets to decide what hurting is, tell her the truth: you do.',
 6, 45, 816, 1104, 5, NULL),
('story-09-03', 9, 3, 903, 'The Courthouse',
 'Half the country sings, and half of it burns. In a mountain town in Idaho, two hundred men have chained themselves inside a courthouse soaked in gasoline, with their children out on the lawn. Talk the lighter out of one man''s hand. Then take all of them anyway, and spend the whole way home telling yourself that it was a kindness.',
 6, 45, 816, 1104, 5, NULL),
('story-09-04', 9, 4, 904, 'One Notch Dimmer',
 'Go and see your mother in the gray room you folded for her. Tell her about the long black pool, and about the hymn on the riverbank, the one she used to hum in the car. Her light is lower than it ought to be. You''ve never taken from her, not on purpose, so look closely.',
 6, 45, 816, 1104, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-10-01', 10, 1, 1001, 'Mexico Asks',
 'Six exhausted people come up the river on a ferry, and a judge named Elena Ruiz holds out a folder of names that no court will hear. You don''t need to open it. You can feel every one of them from here, and you''re already on your way. By summer two girls are walking home across a plaza after dark, and one of them waves at a shade.',
 7, 49, 1041, 1409, 5, NULL),
('story-10-02', 10, 2, 1002, 'No Wall Keeps It Out',
 'The rest of the world doesn''t ask. It digs: bunkers under mountains, great white walls of light, a carrier group crossing the Pacific to find you. But every bunker has corners. Go down and stand in them.',
 14, 49, 2082, 2818, 1, '{"name": "The Last Armies", "hp": 1, "atk": 0.17, "def": 0.25, "win": "The wars end, and nobody has died by your hand; you''re the only one keeping that count. The only people who ever beat you were a crowd in Berlin, standing in the rain for three days with one word on their signs, and in the end they went home too.", "lose": "They''ve had a year to train for you, and this time it shows. But the deeper they dig, the darker it gets down there. Go again."}'),
('story-10-03', 10, 3, 1003, 'The Law of the Keeping',
 'Write it yourself, in the same tight capitals you once used on a refrigerator, and put it up in every square on Earth. No trials. No second times. In Santiago a girl with blue lips lifts a red coat off its hanger, and you know the look on her face, because you''ve seen it in a mirror. Take her anyway.',
 7, 49, 1041, 1409, 5, NULL),
('story-10-04', 10, 4, 1004, 'The Places That Don''t Answer',
 'You can feel billions of people breathing, and you can''t remember the last time one of them said your name to your face. Walk down among the crowd on the riverbank and wait for somebody to know you. Nobody does. Then count the few dim spots on the map of everything, the ones your attention slides off of. One is in Memphis, and it''s the size of a single house.',
 7, 49, 1041, 1409, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-11-01', 11, 1, 1101, 'Mississippi Boulevard',
 'Forty seconds, the worst quake in two years, and a five-story apartment building folds in on its east side. You''re there before the dust is. Weave columns between the floors, send the shades down after every light still burning in the rubble, and stop at the one shadow on the block that shows you nothing.',
 8, 54, 1292, 1748, 5, NULL),
('story-11-02', 11, 2, 1102, 'Get That Beam',
 'She''s in purple scrubs with her badge on backward, and she looks you over the way you''d check a tool. On three. Don''t use the dark; put your shoulder under the wood next to hers and push with your legs until your arms shake. There''s a lady under there, and after her there''s a little boy in dinosaur pajamas.',
 8, 54, 1292, 1748, 5, NULL),
('story-11-03', 11, 3, 1103, 'Until Dawn',
 'Go where she points, and lift what she tells you to lift. Watch her bring Mr. Tate back with nothing but her own two hands, eleven minutes without stopping. Then sit down on a curb, take the half bottle of water she holds out, and find out what it''s like not to know what somebody is thinking.',
 8, 54, 1292, 1748, 5, NULL),
('story-11-04', 11, 4, 1104, 'One House',
 'Go looking for her from the top of the Pyramid. Ask. Push. Go under, through the pipes and the roots. You can see the houses on either side, right down to a dog asleep and dreaming, and nothing at all of hers. The Voice tells you to leave it alone. For the first time in six years, don''t.',
 8, 54, 1292, 1748, 5, NULL);

INSERT INTO missions (id, chapter_number, scene_number, display_order, name, description, energy_cost, level_requirement, currency_reward_min, currency_reward_max, mastery_runs, boss_json) VALUES
('story-12-01', 12, 1, 1201, 'On Foot',
 'Come up out of the dark a few blocks short and walk the rest, hood up, like a regular person. A man steps down off his porch and asks you whether his brother is still alive in there. Find one light among all those millions, and tell him. Then go up the walk of the white house with the green shutters, to the front door.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-02', 12, 2, 1202, 'Too Thin',
 'Mama Dee takes one look at you and fills a plate. Sit at a table where everyone is afraid of you and passes you the hot sauce anyway. Reach for the shadows in that kitchen and find that they''re only shadows. When she hands you a towel, dry the dishes.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-03', 12, 3, 1203, 'No Shadows',
 'Quira''s rule is that you walk. So fix a leaking faucet with her father, and check under a twelve-year-old''s bed, and say thank you to a man whose hands won''t stop shaking. Then on Beale Street somebody shoves somebody, and he''s gone before you''ve decided anything, and the woman he shoved is hitting you in the chest and begging for him back.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-04', 12, 4, 1204, 'What It''s Like',
 'Ask her what it''s like to live under you, and then don''t interrupt. Her brothers walk home in the dark, and nobody''s been shot on that street in three years. That''s real. So is her cousin Tre, nineteen, who took four boxes of insulin for his mother and ran. You''d stopped learning their names.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-05', 12, 5, 1205, 'Just Quiet',
 'She asks you to let him go, and you hear the Voice''s words come out of your own mouth. She has a different word for what you''ve made, and it isn''t peace. Stand under the dead streetlight on her corner, night after night, like a regular person, and watch the door stay shut.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-06', 12, 6, 1206, 'Let It Bend',
 'Walk into the Hold, past everyone you''ve ever put there, and past your mother, whose light you have to look for now. Kneel beside a boy of nineteen with one thread of green in him, burning very low, and lift him the way you''d lift a sleeping child out of a car. The Voice has nothing to say.',
 9, 59, 1568, 2122, 5, NULL),
('story-12-07', 12, 7, 1207, 'Plain and Ordinary',
 'The whole street wakes when Aunt Vee finds him on her porch. Watch from the corner, with your own eyes; it''s the only way you can. Someone comes to stand beside you who has seen both of you, the one who lifts beams and the one who takes a girl for a coat, and she takes your hand. On the sidewalk, your shadow doesn''t move until you do.',
 9, 59, 1568, 2122, 5, NULL);
