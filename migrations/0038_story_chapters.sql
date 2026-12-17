-- Part One of Shadow & Light, as playable chapters.
--
-- The player is Mercy for the whole of Part One: it is his trials and
-- tribulations, played first person. The Prologue is chapter 0 — it is where kies
-- comes into the world and where the player names the one element they carry.
-- Then the book's own twelve chapters, in the book's own order.
--
-- The chapters follow the order Mercy actually learns things, because the book
-- is already a tutorial progression: ask before you push, weave before you fold,
-- fold before you hold, hold before you raise, and at the very end put all of it
-- down and lift a beam with your arms.
--
-- The 'Coming Soon' placeholder seeded in 0004 occupies chapter_number 1, which
-- is UNIQUE, so it has to go before Mercy can take that number. Deleting it
-- cascades into character_story_progress, which is correct and empty in practice:
-- story mode has never been available, so nothing can have progress against it.
DELETE FROM story_chapters WHERE chapter_number = 1 AND title = 'Coming Soon';

INSERT INTO story_chapters (chapter_number, title, description, unlock_level, is_available) VALUES
(0, 'Prologue',
 'Ten worlds burn down to crystal, cross the dark, and sink into the core of ours, and kies comes up through stone and groundwater into everything alive. You feel it settle into you and you name the one element you will carry — one, never more.',
 1, TRUE),

(1, 'Mercy',
 'You are fifteen in Frayser, too thin for your hoodie, laughed at on the bus and invisible at home. You take it for one more night, you watch ten streams of color come down over the trees, and when something asks you a question nobody has ever asked you, you answer it.',
 5, TRUE),

(2, 'The Dark Room',
 'Every night you close your eyes and stand on a black floor with no walls, and every night you fail to move your own shadow by shoving at it. Stop pushing — ask it the way you always wished someone would ask you, and watch it peel off the floor and stand up.',
 15, TRUE),

(3, 'Weaver',
 'You find out the dark was never one solid thing: it is threads, finer than hair, running in every direction. You learn to draw them out, twist them into cord that holds up a car, knot them into nets and walls, and wrap them so close around yourself that eyes slide off you in a lit room.',
 30, TRUE),

(4, 'The Hold',
 'You fold a thread of dark into itself until it stops being a thread and becomes a seam with a room behind it, a place that isn''t anywhere. Things go in easy; then you find out what the Voice meant when it said people are heavier.',
 50, TRUE),

(5, 'Shades',
 'What you hold, you can raise. You kneel in the gray, lift a shadow off someone who has no light left to cast one, and send the faceless thing that stands up out to the end of a street, where it does nothing at all and does not need to.',
 75, TRUE),

(6, 'A Clean House',
 'Someone in your own house finally sees what''s standing at the foot of your mattress, and the practicing is over. Then you reach farther than you ever have, step out of a shadow two hundred miles away, and collect the oldest thing you''re owed.',
 100, TRUE),

(7, 'Light Makes Shadow',
 'They roll in eight trucks and floodlight towers and the best the government has, because everyone knows darkness is only the absence of light. Stand in your dark kitchen and let them turn the whole street white — every one of them is now standing in front of a shadow as black and hard as anything you''ve ever seen.',
 130, TRUE),

(8, 'City Hall',
 'You step out of the shadow under a long curved desk in the middle of a live broadcast and tell a city, quietly, who keeps it now. When a hand goes for a pistol you don''t even turn your head: the gun is gone before the fingers close.',
 160, TRUE),

(9, 'Washington',
 'You spend nine days in the basements and hallways of a city built to be looked at in daylight, listening in rooms with no windows until you know every move they mean to make. Then you stand up at the far end of the table and give her a reason to set the pen down.',
 190, TRUE),

(10, 'Lord Mercy',
 'Every shadow on Earth is a window and a door, and you stop choosing which one to stand in. Close your eyes under the point of the Pyramid and let billions of people breathe through you at once — and count the few places that don''t answer when you call them.',
 220, TRUE),

(11, 'Quira',
 'A building folds in on its east side in South Memphis and you are there before the dust is, until you reach one shadow your attention slides off of like a hand over glass. So you cross the street in your body, put your shoulder under a beam next to hers, and lift it with your arms until they shake.',
 255, TRUE),

(12, 'Her Shadow',
 'You walk to the one house in the world you cannot see into, hood up, like a regular person, and then you keep walking back. She tells you the truth nobody else on Earth will tell you, and then she asks you for the one thing your Law has never given anyone.',
 285, TRUE);
