# Current task: Story Mode, Parts Two and Three

_Last updated 2026-12-23. The rules of Story Mode are documented in `docs/GAME.md`; this file is where the work stands and what is easy to get wrong._

## Where it stands

- **Part One is live** at `/shade/story` (PR #55, migration `0039_story_mode.sql`): 13 chapters, 57 missions, 8 fights, 12 powers. A level-1 character who only plays the story ends at level 64 with exactly 12,755 XP. That target was the owner's.
- **The book is now finished**, and Parts Two and Three are not in the game yet. That is the next job.
- Not yet done: nobody has confirmed a signed-in run on production. It was played through signed in on a local copy only.

## What's left of the book

Text: `curl -s https://library.hwmnbn.me/whobshade/lib/download/book-one/md` (about 117K words; chapters are `## `, scenes split on `* * *`). Read it before writing missions.

| Part | Game chapters | Book chapters | Scenes |
| --- | --- | --- | --- |
| Two, *Levi, the Hero* | 13–24 | The Pocket … Above the Pocket | 80 |
| Three, *Love & Hate* | 25–36 | Two Years Old … The Door | 65 |

Chapter pages are `https://library.hwmnbn.me/whobshade/lib/books/book-one/<slug>`, the title in lowercase with hyphens. Part One's text was edited lightly after its missions were written (months and seasons in Mercy, The Hold and Shades); no mission contradicts it.

## Ask the owner first

1. **What level should each part end at?** The curve is steep: level 64 is 12,755 XP, 80 is 43,699, 100 is 203,681, 150 is 9.5 million, 300 is 985 billion.
2. **Who do you play?** Part One is Mercy. Part Two is headed "Levi, the Hero", and Part Three moves on again.
3. **What do the new chapters teach**, and how much should it be worth? Part One's 12 powers come to 2,150 points, about one maxed store slot, and they count in PvP.
4. **How long should it take?** Part One is 1,312 energy, about 4½ days of regeneration. One mission for each of 145 more scenes is a much longer road.

## How Part One was decided (keep unless told otherwise)

- One mission per scene. Second-person text written for the game, 2–4 sentences, never the book's own prose, plus a link to the chapter.
- 5 runs master a mission; a fight costs double and is mastered by one win. Energy cost 2–9 a run by chapter, never over 20 (the energy a character has with no points in it).
- Currency per run: `energy × (25 + 15 × chapter)`, ±15%.
- Fights only where the book has one. Chapters 11 and 12 have none on purpose.
- The writing doesn't cheer for the Hold. It lets the player feel what it costs.

## Easy to get wrong

- **Chapter 13 must unlock at 64.** A chapter pays the XP up to the next chapter's `unlock_level`, so chapter 12's reward changes the moment a chapter 13 exists. `PART_ONE_END_LEVEL` in `workers/src/core/story.ts` only applies to the last chapter; it has to become the end of the last part.
- **Bosses are sized from the powers taught before them**, so changing a power's points changes every later fight. Re-tune `atk` in `boss_json` by simulation. The bar for Part One: with points split evenly between health, attack and defense, every class and element wins about 85% of the time or better, with no store gear. `test/story.test.ts` enforces 75%.
- **A story fight never writes health back.** A character at 0 can't be attacked, so it would be a way to hide from PvP.
- **Story abilities cost 0**, so the purchase and sell endpoints must keep refusing `kind = 'story'`.
- `test/story.test.ts` has Part One's totals written in (57 missions, 13 chapters' scenes and budgets). Extend it; don't loosen it.
- The pages say "Part One. You are Mercy" and "That's the end of Part One" in `app/routes/shade.story.tsx` and `shade.story.$chapter.tsx`, and the list has no grouping by part.
- The next migration is `0040`. Keep it additive.

## Working on it

- `npm test` plays the whole story against the real migrations; `npm run typecheck`; `npm run build`.
- Vitest stays on 3.x: npm 10 crashes resolving 4.x here.
- To run it locally: `npx wrangler d1 migrations apply social_rpg_db --local --config wrangler.toml`, then `npm run dev`. Character ids must be UUIDs. A session row's `token_hash` is the SHA-256 hex of the `session_token` cookie. If the dev server dies on "not valid JSON" behind a proxy, pass a config with `inspectorPort: false` to the Cloudflare plugin.
- **Merging to `main` deploys.** The migration runs by itself from `migrate.yml`; last time it landed 18 seconds before the new code. Don't merge without the owner saying so.

## Noticed, not fixed

- Level achievements are never granted for levels gained in PvP: `POST /storm8/attack` matches achievements with `name LIKE '%25%'`, but they are named Novice, Apprentice and so on. `core/story.ts` matches on `requirement_json` and works.
