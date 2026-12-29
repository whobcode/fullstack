# .shade — Game Systems

The `.shade` RPG is the game section of the platform (routes under `/shade`).

**Screens.** `/shade/dashboard` is the hub: character slots, currency, and the
way into everything per-character. Clicking a slot opens
`/shade/character/:id` — that character's sheet, where skill points are spent
and where its own battle feed and comment wall live. `/shade/store` sells
abilities and potions. `/shade/battle` is targets only: bounties on top marked
with a skull and the amount, then everyone attackable. `/shade/players` is the
directory — everyone in the game, searchable, linking to profiles rather than
offering attacks. `/shade/story` is Story Mode. Skill allocation and the ability shop used to sit in the
battle tab and no longer do.
Every account is linked to characters that fight other players (and bots) in an
asynchronous, instantly-resolved battle system. This document describes the
current systems and the source of truth for each.

> Battles run through the **storm8** system (`workers/src/core/storm8-battle-engine.ts`
> + `workers/src/api/storm8-battles.ts`). The older turn-based `/game/battles`
> flow (`workers/src/core/battle-engine.ts`, `app/routes/battles.$id.tsx`) is
> legacy and not used by the main attack flows.

## Getting in

`/shade/signup` and `/shade/login`, or the same two pages on hwmnbn.me. Either way it
is one account, and it belongs to the social side. Signing up here opens it there first,
then makes the game's half, its first character and its trophies in one batch
(`workers/src/core/signup.ts`), under the same id, name and password. It stays hidden
there until they sign in on that side. The class is rolled at random, as it is for everyone.

- Log in with a name, an email address or a verified phone number.
- Ten tries a minute per address, shared by sign-up, log-in and the emailed links.
- An address that belongs to an 8hues member who hasn't been brought over yet is
  refused, because their account is about to be created from there.
- Forgotten passwords go through https://hwmnbn.me/forgot, which sets the password
  on both sides. So does changing it in the game.
- Usernames are hwmnbn.me's, 3 to 15 characters. Every 15 minutes any that differ here are
  changed to match (`workers/src/core/social-account.ts`). The old name still logs in and
  still finds the profile. Gamertags belong to characters and don't change.

## Characters & classes

A user can own multiple characters (slots). Each character has a class with base
stats — `HP / ATK / DEF / SPD` (source: `workers/src/core/classes.ts`):

| Class | HP | ATK | DEF | SPD | Identity |
|---|---|---|---|---|---|
| Phoenix | 10000 | 1000 | 500 | 100 | Balanced, attack-leaning |
| Dark Phoenix (`dphoenix`) | 10000 | 1750 | 375 | 150 | Highest base attack (glass cannon) |
| Dragon | 10000 | 750 | 1100 | 175 | Tanky; also gains attack from DEF + SPD |
| Dark Dragon (`ddragon`) | 10000 | 1000 | 1000 | 75 | Balanced bruiser (also gets the dragon bonus) |
| Kies | 15000 | 750 | 750 | 225 | Highest base HP and speed |

`MP` exists as a column but is unused (not allocatable).

## Stat-point allocation

Characters earn stat points by leveling — **+5 per level, +5 extra every 5th
level** (`getTotalStatPointsForLevel`). Spend them on the dashboard. Per point
(source: `POST /api/game/character/allocate-points` in `workers/src/api/game.ts`):

| Stat | Per point |
|---|---|
| **HP** | **+100** max health (the battle health pool) |
| **SPD** | **+2** speed |
| **ATK** | **+10% of the class BASE attack** (10 points = +100% = double base) |
| **DEF** | **+10% of the class BASE defense** |

**Abilities grant stat points.** An ability's `attack_value` and `defense_value`
count as that many points in ATK/DEF — +5 attack held ×10 is 50 points — so a
point earned by levelling and a point bought in the store are worth the same.
Because a stat point was never clan-multiplied, **equipment is no longer
multiplied by clan size**: `equipment_attack`/`equipment_defense` are 0 and the
"best per category" rule no longer applies, replaced by a straight
`quantity × value` sum across everything owned.

Speed is excluded — ability speed already adds flat to the stat, which is what
converting would have produced, only at double the rate. Health is excluded
too: every health ability is flat or a percentage, and both modify the pool
rather than granting points.

Because ATK/DEF scale off **base**, your starting class shapes which stats are
efficient. **Respec** (`POST /api/game/character/respec`) refunds the full
lifetime budget and resets to base stats.

## Max-level bonus

Every character a player has at **level 300** grants **+100% to ATK, HP and DEF
on every character they own**, including the level-300 characters themselves.
Two at 300 is +200%, so each of that player's characters fights with three
times its computed attack, health and defence
(`workers/src/core/max-level-bonus.ts`).

**Speed is excluded.** It already decides initiative and the odds of extra
hits, so multiplying it would hand anyone with a level-300 character a
near-certain run of extra hits on their first strike against everyone else.

The bonus is **capped at the character slot maximum** — every slot filled with
a level-300 character is the ceiling, currently **+700% (an 8× multiplier)**
across 7 slots. It is derived from the current roster rather than stored, so it
appears the moment a character reaches 300. ATK and DEF get it at battle time; health
carries it in `max_health`, which is recomputed during regeneration (on read
and by the 15-minute cron) so it converges without every level-up path needing
to know about it.

> `health_skill_points` is authoritative for allocated health. Two paths spend
> points on it — `/storm8/skills/allocate` and the character sheet — and only
> the first used to record them, so anything recomputing the pool erased health
> bought through the sheet. Migration 0032 derived the count back out of
> `max_health` and the character sheet now records it.

## Battle system (storm8)

`resolveBattle()` (`workers/src/core/storm8-battle-engine.ts`):

- **Effective power**: `attack_skill_points × level + equipment×clan + ATK (+ dragon DEF+SPD bonus)`, defense analogously. Equipment is floored at ×1 so abilities count even for solo players.
- **Mitigation damage**: roughly `attack² / (attack + defense)`, with ±15% variance and a minimum of 1 — defense reduces damage but never blocks it entirely, so every landed hit chips health.
- **Speed = initiative + a chance of extra hits**: the faster fighter strikes first, and that hit always lands. Each extra hit (up to 5 in all) lands with chance `1 − slower_speed / faster_speed`, and the run stops at the first miss; then the slower one gets a single counterattack — *if still alive*. Twice as fast: 50% for a 2nd hit, 25% for a 3rd, about 6% for all five. Four times as fast: 75% for a 2nd, about 32% for all five. Equal speed: one hit each. The rolls come from the battle's seed, so a battle still replays exactly. A big speed lead can still kill before the opponent swings, but it is no longer certain.
- **Kills**: bringing a target to 0 HP gives the winner +1 kill / +1 win and the loser +1 death / +1 loss (`bumpTrophies`, upsert). A defeated character stays at 0 HP (unattackable) until healed.
- **Currency steal**: the winner steals a share of the loser's unbanked currency.

### Active vs defense character
- **Active ("playing as")** — `users.active_character_id`; the character that acts when *you* attack/build. Set via `POST /api/game/active-character`; the server defaults all game actions to it.
- **Defense character** — `users.defense_character_id`; when someone attacks
  you, this character answers regardless of which of yours was targeted — but
  **only while they are still standing**. Once the defender is at 0 HP the
  attack falls through to whoever was actually targeted, so a downed defender
  cannot shield the whole account. Set via `POST /api/game/defense-character`.

### Recovery
- **Passive regen** (`workers/src/core/regen.ts`): HP **2%/min**, stamina **1/3 min**, energy **1/5 min**. Applied on read and by the cron.
- **Hospital** (dashboard): instant full heal for currency (10 per HP) via `POST /api/storm8/hospital/heal`.
- Attacks cost **1 stamina**.

## Story Mode

All of *Shadow & Light* (`/shade/story`), in the book's three parts. Rules live in
`workers/src/core/story.ts`, the API in `workers/src/api/story.ts`, and all of the
content (chapters, missions, bosses, abilities) in migrations 0039 and 0040.

| Part | Chapters | You are | Levels | Scenes | Fights | Energy |
|---|---|---|---|---|---|---|
| One, *Mercy, Lord Mercy* | 0–12 | Mercy | 1 → 64 | 57 | 8 | 1,312 |
| Two, *Levi, the Hero* | 13–24 | Levi | 64 → 100 | 76 | 13 | 1,763 |
| Three, *Love & Hate* | 25–36 | Levi or Mercy | 100 → 112 | 69 | 11 | 1,612 |

- **Levi or Mercy.** In Part Three the player picks a side (`characters.story_side`,
  `POST /api/game/story/side`) and can change it at any time. Every scene there is
  told twice: the `missions` row is Levi's telling and `mercy_json` holds Mercy's.
  Only the words differ. Cost, rewards, the strength of a fight and what happens are
  the same. Chapters 25–31 teach a different power to each side
  (`story_chapters.mercy_ability_id`), worth the same total; a chapter teaches one
  power, once, to whoever it is finished as.
- **Missions.** Every scene of the book is one mission, 202 in all. A run spends
  **energy**, which nothing else does, and pays XP and currency. Five runs master a
  mission. Scenes open in order, each once the one before it has been played.
- **Chapters** open when the one before is finished *and* the character is at its
  `unlock_level`. From level 100 (`STORY_OPEN_LEVEL`) every chapter is open, in any
  order. Progress is per character.
- **The XP is a budget.** A chapter pays exactly the XP between the level it starts at
  and the level the next one does, split by energy spent. It starts at its unlock
  level; Part Three's chapters all unlock at 100, so each is worth one level more. A
  level-1 character who only plays the story reaches each gate as they finish the
  chapter before it: level **64** after Part One (12,755 XP), **100** after Part Two
  and **112** at the end. XP is
  only paid on the way to mastery; after that a mission still pays currency. Moving
  a gate moves the XP with it.
- **Fights.** 32 missions are fights through `resolveBattle()`, mastered by one
  win. The boss is synthetic: it is built from the points a story-only character has
  by that chapter, times the `hp`/`atk`/`def` weights in `missions.boss_json`. They
  are tuned so that every class and element wins about 85% of the time or better on
  story progress alone *if its points are spent*, health and defense above all.
  Tests hold them to that. The last two chapters of Part One have no fights, on purpose.
- **A fight never writes health back.** A character at 0 can't be attacked, so a
  story loss that cost health would be a way to hide from PvP. A loss costs its
  energy and pays nothing. Trophies are untouched either way.
- **Story abilities** (`kind = 'story'`) are taught by finishing a chapter. The
  battle maths counts them like equipment (`COMBAT_ABILITY_KINDS`), but they are
  never for sale, can't be sold back, and take none of the 12 slots.
- **Two requests at once** can't spend the same energy or be paid twice. The first
  write of the batch checks everything the rewards were worked out from, and asks
  for negative energy if any of it is stale; `characters_no_negative_energy` aborts
  the batch and the run is tried again from fresh numbers.

`npm test` plays the whole story against the real migrations on an in-memory SQLite.

## Profiles, social, and discovery

- **Gamer profile** — `/shade/u/:name` (resolves a username *or* gamertag). Public, shows **trophies only** (W/L/K/D); combat stats stay private to the owner. Has an **Attack** button and a link to the social profile. Own profile: `/shade/profile`.
- **Public social profile** — `/u/:id` (cover, avatar, bio), links back to the gamer profile.
- **Comments** — every profile has a comment wall (`profile_comments`): `GET/POST /api/game/profile/:name/comments`, `DELETE /api/game/comments/:id`.
- **Leaderboard** — `/shade/leaderboard`, top 25 by level → wins → kills.
- **Hitlist** — players post bounties; killing the target claims it. A bounty attack resolves like any other fight: **the target strikes back**, so hunting one can get you killed. See **Globalling** below.
- **Clan** — members multiply equipment power in battle.
- **Ability shop** — two kinds of ability. `equipment` adds ATK/DEF and feeds
  the battle maths; `utility` never touches battle and is bought for its own
  effect. Any one ability stacks to **10** copies, enforced by the
  `character_abilities_stack_cap_*` triggers rather than only in the handler.
  Repeat purchases can also be spaced by `level_step`: the level needed for the
  next copy is `level_requirement + level_step × copies_owned`.
- **Stamina Stone** (utility) — **+5 max stamina and +5% stamina regeneration
  per stone**, 10,000,000 each, max 10. `level_step` 5 puts the unlock schedule
  at 25, 30, 35 … 70 for the tenth, so a fully stacked character has **+50
  stamina and +50% regeneration** (the 3-minute tick becomes 2 minutes).
  Allocate and respec both add the bonus back explicitly — recomputing
  `max_stamina` from skill points alone would erase every stone owned.
- **Bank** (`workers/src/core/bank.ts`) — currency on hand is spendable but
  stealable; banked currency is safe but must be withdrawn to spend. Deposits
  cost 10%, withdrawals are free, and both are **per character**.
  Balances live in `bank_accounts` with an append-only `bank_ledger`, kept in
  `social_rpg_db` rather than their own database *on purpose*: D1 has no
  cross-database transactions, so a separate bank DB would make every transfer
  a non-atomic debit-here/credit-there pair that can destroy or mint currency
  if it fails in between. Here a transfer is one `db.batch()`.
  Two database-level guards back that up, because a guarded `UPDATE` matching
  no rows is *not* an error in SQLite and would let a batch commit one half of
  a transfer: the `characters_no_overdraft` trigger aborts on negative
  holdings, and `bank_accounts.balance CHECK (>= 0)` aborts on an overdraw.
  Endpoints: `GET /storm8/bank`, `POST /storm8/bank/deposit`, `/withdraw`.

## Globalling (hitlist saturation)

*Globalling* is the term for maxing out how many times a character can be put
on the hitlist in a day. Rules live in `workers/src/core/hitlist.ts`:

| Limit | Value |
|---|---|
| Listings one character can receive per rolling 24h | **200** |
| Bounties one poster can place on the same target per 24h | **25** |
| Cooldown once globalled | **24h** |
| Minimum players needed to global someone | **8** (200 ÷ 25) |

- The two caps are what make it a group act: no single player can global
  anyone, it takes at least **eight different characters banding together**.
- Hitting 200 records a row in `character_globals` (with how many listings and
  how many distinct posters it took), starts the cooldown on
  `characters.globalled_until`, and awards the target a **global trophy**
  (`trophies.globals`). Being globalled is notoriety earned, not a penalty.
- While the cooldown runs the character **cannot be listed again**; `POST
  /storm8/hitlist/post` returns 429 with the current `global_status`.
- **You cannot collect on a bounty you posted with the character that posted
  it** — post on one character, hunt with another.
- **Attacking a bounty is limited only by stamina**, and is not risk-free — the target counterattacks. There is no per-day attack
  cap; each attack costs 1 stamina (regen 1 per 3 min), so your stamina pool is
  the whole limiter. `hitlist_attacks` rows are still written, as history.
- Both counts use a rolling 24h window computed by SQLite (`datetime('now',
  '-24 hours')`). Don't bind a JS `toISOString()` value against `posted_at`:
  it defaults to `CURRENT_TIMESTAMP`, whose `"YYYY-MM-DD HH:MM:SS"` format
  compares `' '` against `'T'` once the date halves match, silently dropping
  every row that shares a calendar date with the cutoff.

`GET /storm8/hitlist/status/:gamertag` returns a target's saturation (listings
so far, distinct posters, listings remaining, cooldown) plus their globalling
history — it backs the meter on the hitlist screen.

## Per-character walls

Every character keeps its **own** comment wall and its **own** battle feed; a
player with several characters no longer shares one wall across all of them.

- `GET/POST /api/game/character/:gamertag/comments` — that character's wall.
  Rows carry `profile_comments.profile_character_id`; the older
  `profile_user_id` is still written so the owner keeps delete rights.
- `GET /api/game/character/:gamertag/feed` — that character's battle feed.
  Public, but `currency_stolen` is only filled in for the owner. Hitlist
  ambushes now write to both combatants' feeds (they previously left no trace).
- **Mentions** — comment bodies linkify `@handle`, resolving a gamertag first
  and then a username, matching what `/shade/u/:name` resolves. The client
  batches candidates through `POST /api/game/mentions/resolve` so unknown
  handles render as plain text instead of dead links.

## Bots (the world runs 24/7)

299 bot accounts span **levels 1–299** with all points allocated, seeded with the
real per-point rules and class-biased splits. They are flagged with
`users.is_bot = 1` (their account username equals their gamertag — no "bot" shown
publicly).

Bots at **levels 276–299** additionally hold the twelve abilities of the line
matching their class (Phoenix for attack classes, Dragon for defence, Kies for
health), maxed at ten copies — exactly the 12-slot cap. Their stat points were
placed by running the battle formula itself (`scripts/optimize_bots.py` mirrors
`storm8-battle-engine.ts`) and searching allocations against the strongest
existing characters, scoring each candidate both attacking and defending.

> The unconstrained optimum is **100% speed for every class**. Ability attack
> is already lethal, so the only thing points can still buy is striking first,
> and speed grants both initiative and the odds of up to five hits. (That was
> measured when extra hits were certain, `floor(fast / slow)`; they are now a
> chance per hit, which takes some of the edge off very large speed leads.) The seeded bots reserve
> 60% for their class's own stat so the ladder is not uniform — but the
> underlying dominance is a live balance issue, not a quirk of the seeding.

The scheduled (cron) job (`workers/src/core/cron.ts`, every 15 min) does three
things:
1. **Offline XP** for real players (bots excluded, so they hold their seeded level).
   Pays `XP_RATE_PER_HOUR` in full, up to `DAILY_XP_CAP` (`core/offline-xp.ts`). It also
   trims `offline_xp_ledger` to the last 48 hours, because reading it is what this
   depends on and every player adds a row each time.
2. **Resource regen** for everyone.
3. **`runBotAttacks`** (`workers/src/core/bots.ts`): a batch of bots attack a
   random living target **at their level or higher** (punching up/sideways,
   honoring defense characters), resolving full battles. Keeps the leaderboard
   and feeds alive while players are offline.
4. **`runBotHitlistClaims`**: bots hunt open bounties. A hunter is never the
   target, never whoever posted it, and never on the target's account.
5. **`runBotBounties`**: bots put bounties up on **players and other bots
   alike**, under the same limits a player faces (`canList`), and a bot's
   posting can be the listing that globals someone.

Claims go through the same `performHitlistAttack` the player endpoint uses, so
the two cannot drift — the earlier bug where hitlist fights recorded trophies
only on a kill came from exactly that kind of duplication.

## Key game API endpoints

All under `/api`. Game/battle routes require auth.

| Method | Path | Purpose |
|---|---|---|
| POST | `/storm8/attack` | Attack a target (`defender_gamertag` or `defender_character_id`); `?character_id=` overrides the acting character |
| POST | `/storm8/skills/allocate` | Allocate storm8 skill points |
| POST | `/storm8/hospital/heal` | Full heal for currency |
| GET/POST | `/storm8/hitlist/active`, `/hitlist/post`, `/hitlist/attack` | Bounty system (200/day per target, 25 per poster) |
| GET | `/storm8/hitlist/status/:gamertag` | Globalling saturation + history for a target |
| GET/POST | `/game/character/:gamertag/comments` | That character's comment wall |
| GET | `/game/character/:gamertag/feed` | That character's battle feed |
| POST | `/game/mentions/resolve` | Which `@handles` in a block of text are real |
| GET/POST | `/storm8/clan`, `/clan/recruit`, `/storm8/abilities*` | Clan & equipment |
| POST | `/game/character/allocate-points` | Spend stat points (HP×100, SPD×2, ATK/DEF +1% base) |
| POST | `/game/character/respec` | Refund all points, reset to base |
| POST | `/game/active-character`, `/game/defense-character` | Set playing-as / defender |
| GET | `/game/profile/:name`, `/game/profile/:name/comments` | Public profile + comments |
| GET | `/game/story`, `/game/story/:chapter` | Chapters with progress; one chapter's missions |
| POST | `/game/story/missions/:id` | Run a mission, or fight its boss |
| GET | `/game/leaderboard` | Rankings |
| GET | `/game/directory` | Browse/search every player (`q`, `sort`, `limit`, `offset`) |
| GET | `/game/characters` | Attackable targets only — filtered and backfilled, for the battle tab |
| GET | `/users/:id/profile` | Public social profile |
