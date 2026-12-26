# Where things stand

_Last updated 2026-12-26. The rules of Story Mode are documented in `docs/GAME.md`; this file is where the work stands and what is easy to get wrong._

## Story Mode: the whole book is live

- **Part One:** PR #55, migration `0039`, live 2026-12-22.
- **Parts Two and Three:** PR #56, migration `0040_story_parts_two_three.sql`, live 2026-12-23 19:37 UTC. 24 chapters, 145 missions, 24 fights, and 24 powers a character can learn (31 exist, because seven chapters teach Levi and Mercy different ones).
- In all: 37 chapters, 202 missions, 32 fights.
- Checked on the live site after the merge: chapter, mission and power counts in the database, the pages, signed-out API refusals, and all the library links.
- **It works signed in on production.** The first missions were played there on 2026-12-24. Only the start of Part One has been played live; the rest was played through on a local copy: level 1 to 112 as Levi, and Part Three again as Mercy.
- Next: whatever the owner wants changed after playing it. The powers, the end level of 112 and the currency rate were not their choices, so expect notes on those.

## Signing in, and forgotten passwords

- The social side is a different app now: `whobcode/cftwit`, serving hwmnbn.me. This repo serves only the game, at shade.hwmnbn.me. The social pages and routes still in this repo are left over.
- **One account covers both.** `users.id` is the same on each side.
- **The game has its own sign-up and log-in again** (PR #59, live 2026-12-26 03:56 UTC): `/shade/signup` and `/shade/login`, with hwmnbn.me's as the second button. The owner asked for "a sign up set up for the just the game side as well", which replaces the earlier choice (PR #53) to have only the social site's. `/register` and `/login` lead to the new pages. `/forgot-password` and `/settings` still go to hwmnbn.me.
- Someone who signs up in the game is copied to hwmnbn.me within 15 minutes under the same id, hidden (`activated = 0`) until they sign in there. hwmnbn.me may shorten their name, so email is the safer way to sign in there.
- Someone who signs up on hwmnbn.me has the same password in the game if they joined after cftwit PR #3 (live 2026-12-26). Anyone who joined before that and never set one can use the "Log in with hwmnbn.me" button.
- **Sign-up refuses an 8hues member's address until the sync has brought them over** (`core/signup.ts`). Otherwise the same person ends up with two ids.
- Checked on the live sites with a throwaway account on each side, both deleted afterwards: sign up, log in, taken name, and a hwmnbn.me login used in the game. The try limit was checked too; test it over one open connection, because separate requests from a cloud container leave from many addresses and never reach it.
- **Recovery is https://hwmnbn.me/forgot.** It emails a one-time link, good for an hour, that lets the person choose a new password and signs them in. Since 2026-12-24 (cftwit PR #1) that also sets the password here and signs them out of the game everywhere, the way changing it in Settings does.
- **The ids have to match, or the game refuses people** ("Couldn't get you into .shade just now"). cftwit's `createGameHandoff` inserts into this database's `auth_handoffs`, whose foreign key needs the `users` row. Both sites import 8hues members on their own, and both must use the 8hues id: `core/hues-sync.ts` here, `src/sync.ts` there (cftwit PR #2). On 2026-12-26 every person in the game had the same id on both sites, including the first 8hues member to join since the fix.
- Two accounts can belong to one person. Ask which one they play before linking anything by email.
- cftwit has no automatic deploy: it goes live with `npm run deploy`, and its migrations are applied by hand. All six of its migrations are on the live database; `0006` was run on 2026-12-26. That was what `/api/provision` (other apps signing people in) was missing, but no other app has used it for real yet.
- The reset form and `/api/auth/password-reset/*` here are from before that. Nothing links to them.

## The 15-minute job

- Fixed in PR #58, live 2026-12-24 23:32 UTC. `offline_xp_ledger` had grown to 750,000 rows with nothing trimming it, and reading it made about three runs in four fail. The job now keeps 48 hours of it (`core/offline-xp.ts`).
- A healthy run logs `Offline XP: paid N characters`, `regenerated N characters` and `running bot attacks`, and takes about 50 seconds.
- When one query is slow enough to reset D1, whatever the job does next fails too, so separate `try` blocks alone don't protect the later steps. The log also drops D1's message from an error object: log `String(e)` when you need it.
- Anything that adds rows on every tick needs something that removes them.

## What the owner decided (2026-12-23)

In their words: "play as levi. part 3 you choose between levi or mercy since thats where the final fight will be, be sure to keep canon with the story, level 100 and then no more level requirement for story mode. level 100 unlocks them all. do what you want with the powers gained, if i like it we will keep it or change it if i dont. keep it same pace, it is ok to take longer."

How that was read:

- **The player chooses**, per character, and can change their mind at any time.
- **At level 100 every chapter in the book is open**, in any order. Below 100 a chapter still waits for the one before it.
- **Part Three pays one level a chapter**, ending at 112. The owner didn't set that number.
- **Same pace** is the same energy per scene (about 23), so Parts Two and Three are 3,375 energy, about 12 days of regeneration.
- **Currency** climbs more slowly than in Part One: `energy × (205 + 5 × (chapter − 12))`, ±15%. Part One's formula would have paid for a full set of store abilities.
- **Powers** are a first draft the owner said they may want changed: 200 points each in Part Two, 250 in Part Three. All 36 a character can hold come to 7,550, under four maxed store slots of twelve.

## Canon, and the places the game goes past it

- Outcomes are the book's. Winning a fight never changes what happens next: Mr. Otis dies, nobody wins above the Pocket, and both of them die on the seventh day.
- **Mercy in chapters 25–31 is the boy under the car.** He can hear a little, he can't see, and he has the left hand. He doesn't know the twins until Levi tells him about them, so his text mustn't.
- **Chapters 32–36 are watched from the sun**, because by then both of them are in it. The book says that's where people go; it doesn't say they can see from there. That is the game's addition.
- Chapter 21 is Quira's, and says so. Levi isn't in it.
- Don't put Quira in the sun. She died before anyone went there, and the book doesn't say.

## How it was decided (keep unless told otherwise)

- One mission per scene. Second-person text written for the game, 2–4 sentences, plus a link to the chapter. It isn't the book's prose, though it echoes a phrase here and there.
- 5 runs master a mission; a fight costs double and is mastered by one win. Never over 20 energy a run (what a character has with no points in it).
- Fights only where the book has one.
- The writing doesn't cheer for the Hold. It lets the player feel what it costs.

## Easy to get wrong

- **Moving a gate moves the XP** of that chapter and the one before it.
- **Bosses are sized from the powers taught before them**, so changing a power's points changes every later fight. A chapter's Levi and Mercy powers must be worth the same total. Re-tune `atk` in `boss_json` by simulation: with points split evenly between health, attack and defense, every class and element should win about 85% of the time or better, with no store gear. `test/story.test.ts` enforces 75%.
- **A story fight never writes health back.** A character at 0 can't be attacked, so it would be a way to hide from PvP.
- **Story abilities cost 0**, so the purchase and sell endpoints must keep refusing `kind = 'story'`.
- Never edit a migration that has been applied. `0039` and `0040` are live, so text and balance changes need a new one (`0041`).

## Working on it

- `npm test` plays the whole story against the real migrations; `npm run typecheck`; `npm run build`.
- **The build reads `wrangler.toml` with an old wrangler** (4.21, inside `@cloudflare/vite-plugin` 1.7.5), not the one in `package.json`. A setting it doesn't know is dropped with only a warning, and the deploy still succeeds. `[[ratelimits]]` was one, so the limit is written as `[[unsafe.bindings]]`, and `test/config.test.ts` checks it. After adding any binding, look for it in `build/server/wrangler.json`.
- Rate limit `namespace_id`s are shared across the whole Cloudflare account: cftwit has 1001 and 1002, the game has 2001.
- Vitest stays on 3.x: npm 10 crashes resolving 4.x here.
- To run it locally: `npx wrangler d1 migrations apply social_rpg_db --local --config wrangler.toml`, then `npm run dev`. Character ids must be UUIDs. A session row's `token_hash` is the SHA-256 hex of the `session_token` cookie. If the dev server dies on "not valid JSON" behind a proxy, pass a config with `inspectorPort: false` to the Cloudflare plugin.
- Pushing a branch uploads a version but doesn't put it live. **Merging to `main` deploys**, and the migration runs by itself from `migrate.yml`. Until both land the story pages can error for a few seconds. Don't merge without the owner saying so.

## Noticed, not fixed

- Level achievements are never granted for levels gained in PvP: `POST /storm8/attack` matches achievements with `name LIKE '%25%'`, but they are named Novice, Apprentice and so on. `core/story.ts` matches on `requirement_json` and works.
