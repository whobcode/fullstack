import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { Bindings } from '../bindings';
import { authMiddleware } from './middleware/auth';
import { endAutopilot } from '../core/autopilot';
import type { AuthenticatedUser } from './middleware/auth';
import { firstAccessSchema, customizeCharacterSchema } from '../shared/schemas/game';
import { MAX_LEVEL, getTotalStatPointsForLevel, getAllLevelAchievementsUpTo, getXpForLevel } from '../core/leveling';
import { BASE_STATS, CHARACTER_CLASSES } from '../core/classes';
import { ELEMENTS, ELEMENTLESS_CLASS, canHoldElement, elementForClass } from '../core/elements';
import { regenUserCharacters } from '../core/regen';

type App = {
  Bindings: Bindings;
  Variables: {
    user: AuthenticatedUser;
  };
};

type BattleRow = {
  id: string;
  attacker_char_id: string;
  defender_char_id: string;
  mode: string;
  state: 'pending' | 'active' | 'completed' | 'canceled';
  seed: string;
  started_at?: string | null;
  ended_at?: string | null;
  winner_char_id?: string | null;
};

type CharacterRow = CharacterStats & {
  id: string;
  xp: number;
  level: number;
};

type SpecialAccount = {
  id: string;
  user_id: string;
  flag_type: string;
  all_slots_unlocked: number;
  auto_max_level: number;
};

// Slot pricing in cents
const SLOT_PRICES: Record<number, number> = {
  4: 500,   // $5
  5: 1000,  // $10
  6: 1500,  // $15
  7: 2000,  // $20
};

const FREE_SLOTS = 3;
const TOTAL_SLOTS = 7;

const game = new Hono<App>();

// All routes in this file are protected
game.use('*', authMiddleware);
game.use('*', endAutopilot);


// Helper to check if user is a special account
async function getSpecialAccount(db: D1Database, userId: string): Promise<SpecialAccount | null> {
  return await db.prepare('SELECT * FROM special_accounts WHERE user_id = ?').bind(userId).first<SpecialAccount>();
}

// Helper to get available slots for user
async function getAvailableSlots(db: D1Database, userId: string): Promise<number[]> {
  const specialAccount = await getSpecialAccount(db, userId);

  // Special accounts get all slots
  if (specialAccount?.all_slots_unlocked) {
    return [1, 2, 3, 4, 5, 6, 7];
  }

  // Everyone gets first 3 slots free
  const availableSlots = [1, 2, 3];

  // Check for purchased slots
  const purchases = await db.prepare('SELECT slot_number FROM character_slot_purchases WHERE user_id = ?').bind(userId).all<{ slot_number: number }>();
  for (const purchase of purchases.results || []) {
    availableSlots.push(purchase.slot_number);
  }

  return availableSlots.sort((a, b) => a - b);
}

// Helper to get next available slot for a user
async function getNextAvailableSlot(db: D1Database, userId: string): Promise<number | null> {
  const availableSlots = await getAvailableSlots(db, userId);

  // Get existing character slots
  const existingChars = await db.prepare('SELECT slot_number FROM characters WHERE user_id = ?').bind(userId).all<{ slot_number: number }>();
  const usedSlots = new Set((existingChars.results || []).map(c => c.slot_number));

  // Find first available slot not in use
  for (const slot of availableSlots) {
    if (!usedSlots.has(slot)) {
      return slot;
    }
  }

  return null;
}

// Get user's character slots info
game.get('/slots', async (c) => {
  const user = c.get('user');
  const db = c.env.DB;

  const availableSlots = await getAvailableSlots(db, user.id);
  const characters = await db.prepare('SELECT id, slot_number, gamertag, class, level, first_game_access_completed, unspent_stat_points, avatar_url FROM characters WHERE user_id = ? ORDER BY slot_number').bind(user.id).all();

  const specialAccount = await getSpecialAccount(db, user.id);

  return c.json({
    data: {
      totalSlots: TOTAL_SLOTS,
      freeSlots: FREE_SLOTS,
      availableSlots,
      characters: characters.results || [],
      slotPrices: SLOT_PRICES,
      isSpecialAccount: !!specialAccount,
      canCreateMore: availableSlots.length > (characters.results?.length || 0),
    }
  });
});

// Purchase a character slot
const purchaseSlotSchema = z.object({
  slotNumber: z.number().min(4).max(7),
  transactionId: z.string().optional(), // For payment integration
});

game.post('/slots/purchase', zValidator('json', purchaseSlotSchema), async (c) => {
  const user = c.get('user');
  const { slotNumber, transactionId } = c.req.valid('json');
  const db = c.env.DB;

  // Check if slot is valid
  if (!SLOT_PRICES[slotNumber]) {
    return c.json({ error: 'Invalid slot number' }, 400);
  }

  // Check if slot already purchased
  const existing = await db.prepare('SELECT id FROM character_slot_purchases WHERE user_id = ? AND slot_number = ?')
    .bind(user.id, slotNumber).first();

  if (existing) {
    return c.json({ error: 'Slot already purchased' }, 400);
  }

  // Check if previous slots are purchased (must buy in order)
  for (let i = 4; i < slotNumber; i++) {
    const prevSlot = await db.prepare('SELECT id FROM character_slot_purchases WHERE user_id = ? AND slot_number = ?')
      .bind(user.id, i).first();
    if (!prevSlot) {
      return c.json({ error: `Must purchase slot ${i} first` }, 400);
    }
  }

  // Record the purchase (actual payment integration would go here)
  await db.prepare('INSERT INTO character_slot_purchases (user_id, slot_number, price_paid, transaction_id) VALUES (?, ?, ?, ?)')
    .bind(user.id, slotNumber, SLOT_PRICES[slotNumber], transactionId || null).run();

  return c.json({ message: `Slot ${slotNumber} purchased successfully!`, price: SLOT_PRICES[slotNumber] });
});

// Create a new character in an available slot
const createCharacterSchema = z
  .object({
    gamertag: z.string().min(3).max(20).regex(/^[a-zA-Z0-9_-]+$/),
    class: z.enum(['phoenix', 'dphoenix', 'dragon', 'ddragon', 'kies']),
    element: z.enum(ELEMENTS).nullish(),
    slotNumber: z.number().min(1).max(7).optional(), // If not provided, uses next available
  })
  .refine((d) => (d.class === ELEMENTLESS_CLASS ? !d.element : !!d.element), {
    message: 'Choose one element. Only kies warriors conjure nothing.',
    path: ['element'],
  });

game.post('/characters/create', zValidator('json', createCharacterSchema), async (c) => {
  const user = c.get('user');
  const { gamertag, class: chosenClass, element: chosenElement, slotNumber: requestedSlot } = c.req.valid('json');
  const db = c.env.DB;

  try {
    // Check if gamertag is unique
    const existingGamertag = await db.prepare('SELECT id FROM characters WHERE gamertag = ? COLLATE NOCASE').bind(gamertag).first();
    if (existingGamertag) {
      return c.json({ error: 'Gamertag is already taken.' }, 409);
    }

    // Determine which slot to use
    let slotNumber: number;
    if (requestedSlot) {
      const availableSlots = await getAvailableSlots(db, user.id);
      if (!availableSlots.includes(requestedSlot)) {
        return c.json({ error: 'Slot not available. Purchase required.' }, 400);
      }

      // Check if slot is already in use
      const existingInSlot = await db.prepare('SELECT id FROM characters WHERE user_id = ? AND slot_number = ?')
        .bind(user.id, requestedSlot).first();
      if (existingInSlot) {
        return c.json({ error: 'Slot already has a character.' }, 400);
      }

      slotNumber = requestedSlot;
    } else {
      const nextSlot = await getNextAvailableSlot(db, user.id);
      if (nextSlot === null) {
        return c.json({ error: 'No available character slots. Purchase more slots.' }, 400);
      }
      slotNumber = nextSlot;
    }

    // Check for special account (auto max level)
    const specialAccount = await getSpecialAccount(db, user.id);
    const isAutoMaxLevel = specialAccount?.auto_max_level === 1;

    // Calculate stats
    const stats = BASE_STATS[chosenClass];
    const level = isAutoMaxLevel ? MAX_LEVEL : 1;
    const xp = isAutoMaxLevel ? 999999999 : 0; // High XP for max level
    const unspentStatPoints = isAutoMaxLevel ? getTotalStatPointsForLevel(MAX_LEVEL) : 0;

    // Create character
    const characterId = crypto.randomUUID();
    await db.prepare(`
      INSERT INTO characters (id, user_id, slot_number, gamertag, class, element, level, xp, hp, atk, def, mp, spd, unspent_stat_points, first_game_access_completed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)
    `).bind(
      characterId, user.id, slotNumber, gamertag, chosenClass,
      // Coerced, not trusted: a kies warrior's element is NULL whatever was sent.
      elementForClass(chosenClass, chosenElement),
      level, xp, stats.hp, stats.atk, stats.def, stats.mp, stats.spd,
      unspentStatPoints
    ).run();

    // Create trophies record
    await db.prepare('INSERT INTO trophies (character_id) VALUES (?)').bind(characterId).run();

    // Grant level achievements if auto max level
    if (isAutoMaxLevel) {
      const achievementLevels = getAllLevelAchievementsUpTo(MAX_LEVEL);
      for (const lvl of achievementLevels) {
        const achievement = await db.prepare('SELECT id FROM achievements WHERE requirement_json LIKE ?')
          .bind(`%"value": ${lvl}%`).first<{ id: string }>();
        if (achievement) {
          await db.prepare('INSERT OR IGNORE INTO character_achievements (character_id, achievement_id) VALUES (?, ?)')
            .bind(characterId, achievement.id).run();
        }
      }
    }

    return c.json({
      message: isAutoMaxLevel
        ? `Character created at max level ${MAX_LEVEL}!`
        : 'Character created successfully!',
      data: { characterId, slotNumber, level }
    });
  } catch (e) {
    console.error("Create character error:", e);
    return c.json({ error: 'Failed to create character.' }, 500);
  }
});

// First time game access setup (legacy - updates existing character from auth flow)
game.post('/first-access', zValidator('json', firstAccessSchema), async (c) => {
  const user = c.get('user');
  const { gamertag, class: chosenClass, element: chosenElement } = c.req.valid('json');
  const db = c.env.DB;

  try {
    // 1. Check if character setup is already complete (find any incomplete character)
    const character = await db.prepare('SELECT id, first_game_access_completed, slot_number FROM characters WHERE user_id = ? AND first_game_access_completed = FALSE').bind(user.id).first<{id: string, first_game_access_completed: number, slot_number: number}>();

    if (!character) {
        // No incomplete character, check if user has any characters
        const existingChar = await db.prepare('SELECT id FROM characters WHERE user_id = ?').bind(user.id).first();
        if (existingChar) {
          return c.json({ error: 'All your characters are already set up. Use /characters/create for new characters.' }, 400);
        }
        return c.json({ error: 'Character not found for this user.' }, 404);
    }

    // 2. Check if gamertag is unique
    const existingGamertag = await db.prepare('SELECT id FROM characters WHERE gamertag = ? COLLATE NOCASE').bind(gamertag).first();
    if (existingGamertag) {
      return c.json({ error: 'Gamertag is already taken.' }, 409);
    }

    // 3. Check for special account (auto max level)
    const specialAccount = await getSpecialAccount(db, user.id);
    const isAutoMaxLevel = specialAccount?.auto_max_level === 1;

    // 4. Get base stats for the chosen class
    const stats = BASE_STATS[chosenClass];
    const level = isAutoMaxLevel ? MAX_LEVEL : 1;
    const xp = isAutoMaxLevel ? 999999999 : 0;
    const unspentStatPoints = isAutoMaxLevel ? getTotalStatPointsForLevel(MAX_LEVEL) : 0;

    // 5. Update the character record
    await db.prepare(`
        UPDATE characters
        SET gamertag = ?, class = ?, element = ?, level = ?, xp = ?, hp = ?, atk = ?, def = ?, mp = ?, spd = ?, unspent_stat_points = ?, first_game_access_completed = TRUE
        WHERE id = ?
    `)
    .bind(gamertag, chosenClass, elementForClass(chosenClass, chosenElement), level, xp, stats.hp, stats.atk, stats.def, stats.mp, stats.spd, unspentStatPoints, character.id)
    .run();

    // 6. Grant level achievements if auto max level
    if (isAutoMaxLevel) {
      const achievementLevels = getAllLevelAchievementsUpTo(MAX_LEVEL);
      for (const lvl of achievementLevels) {
        const achievement = await db.prepare('SELECT id FROM achievements WHERE requirement_json LIKE ?')
          .bind(`%"value": ${lvl}%`).first<{ id: string }>();
        if (achievement) {
          await db.prepare('INSERT OR IGNORE INTO character_achievements (character_id, achievement_id) VALUES (?, ?)')
            .bind(character.id, achievement.id).run();
        }
      }
    }

    return c.json({
      message: isAutoMaxLevel
        ? `Welcome to the game! Your character starts at max level ${MAX_LEVEL}!`
        : 'Welcome to the game! Your character has been set up.',
      data: { level, unspentStatPoints }
    });
  } catch (e) {
    console.error("Game first-access error:", e);
    return c.json({ error: 'Failed to set up character.' }, 500);
  }
});


// Customize a starter character (gamertag/class) while it is still fresh (level 1, no XP).
// Lets players personalize the auto-created character without first-access being a hard gate.
game.post('/character/customize', zValidator('json', customizeCharacterSchema), async (c) => {
  const user = c.get('user');
  const { gamertag, class: chosenClass, element: chosenElement } = c.req.valid('json');
  const db = c.env.DB;
  try {
    const ch = await db
      .prepare('SELECT id, level, xp, class, element FROM characters WHERE user_id = ? ORDER BY slot_number LIMIT 1')
      .bind(user.id)
      .first<{ id: string; level: number; xp: number; class: string; element: string | null }>();
    if (!ch) return c.json({ error: 'Character not found.' }, 404);
    if (ch.level !== 1 || ch.xp > 0) {
      return c.json({ error: 'Character has already progressed and can no longer be re-rolled. Create a new character in another slot instead.' }, 409);
    }

    if (gamertag) {
      const taken = await db.prepare('SELECT 1 FROM characters WHERE gamertag = ? COLLATE NOCASE AND id != ?').bind(gamertag, ch.id).first();
      if (taken) return c.json({ error: 'Gamertag is already taken.' }, 409);
    }

    const newClass = chosenClass ?? (ch.class as keyof typeof BASE_STATS);
    const stats = BASE_STATS[newClass];

    // Becoming kies gives up the element entirely; leaving kies, or changing it
    // outright, needs a pick. Anything else keeps what they already conjure.
    const newElement = elementForClass(newClass, chosenElement ?? ch.element);
    if (canHoldElement(newClass) && !newElement) {
      return c.json({ error: 'Choose one element. Only kies warriors conjure nothing.' }, 400);
    }

    await db
      .prepare(`UPDATE characters SET
                  gamertag = COALESCE(?, gamertag),
                  class = ?, element = ?, hp = ?, atk = ?, def = ?, mp = ?, spd = ?,
                  updated_at = CURRENT_TIMESTAMP
                WHERE id = ?`)
      .bind(gamertag ?? null, newClass, newElement, stats.hp, stats.atk, stats.def, stats.mp, stats.spd, ch.id)
      .run();

    return c.json({ message: 'Character updated.', data: { class: newClass, element: newElement } });
  } catch (e) {
    console.error('Customize error:', e);
    return c.json({ error: 'Failed to customize character.' }, 500);
  }
});

// List all characters to challenge (excludes current user's characters)
// Attackable opponents for the "find players" list.
//
// A defeated character (current_health <= 0) is recovering in the hospital and
// POST /storm8/attack refuses it, so listing them hands the player a button
// that can only fail. They are filtered out here and the LIMIT backfills the
// slot with someone who can actually be fought.
//
// Attackability follows the *defender*, not the character shown: an attack is
// redirected to the owner's defense character when they have set one (see
// applyDefenseCharacter in storm8-battles.ts), so a listed character with 0 HP
// is still attackable if the character that answers for them is alive, and a
// healthy one is not attackable if their defender is down.
game.get('/characters', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const characters = await db.prepare(`
        SELECT c.id, c.gamertag, c.level, c.class
        FROM characters c
        JOIN users u ON u.id = c.user_id
        -- the character that would actually answer an attack on c
        LEFT JOIN characters d
               ON d.id = u.defense_character_id AND d.user_id = u.id
        WHERE c.first_game_access_completed = TRUE
          AND c.user_id != ?
          -- Attackable if the defender can stand in, or -- once the defender
          -- is down -- if the listed character is still up themselves. Mirrors
          -- applyDefenseCharacter, which only redirects while the defender has
          -- health and otherwise lets the attack through to the real target.
          AND (COALESCE(d.current_health, 0) > 0 OR c.current_health > 0)
        ORDER BY RANDOM()
        LIMIT 60
    `).bind(user.id).all();
    return c.json({ data: characters.results });
});

/**
 * Browse every player in the game.
 *
 * Distinct from GET /characters, which is the battle tab's target list: that
 * one filters to who you can actually attack and backfills the gaps. This is a
 * directory — everyone is listed, defeated or not, searchable, and it links to
 * profiles rather than offering attacks.
 *
 * Trophies only, like every other public view; combat stats stay private.
 */
game.get('/directory', async (c) => {
    const db = c.env.DB;
    const q = (c.req.query('q') || '').trim();
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '40', 10) || 40));
    const offset = Math.max(0, parseInt(c.req.query('offset') || '0', 10) || 0);
    const sort = c.req.query('sort') === 'name' ? 'name' : 'level';

    // Matched against gamertag or the owner's username so either finds a player.
    const where = q
        ? `AND (c.gamertag LIKE ?2 COLLATE NOCASE OR u.username LIKE ?2 COLLATE NOCASE)`
        : '';
    const order = sort === 'name'
        ? 'c.gamertag COLLATE NOCASE ASC'
        : 'c.level DESC, wins DESC, kills DESC';

    const sql = `
        SELECT c.id, c.gamertag, c.class, c.level, u.username AS owner, u.id AS owner_id,
               COALESCE(t.wins,0) AS wins, COALESCE(t.losses,0) AS losses,
               COALESCE(t.kills,0) AS kills, COALESCE(t.deaths,0) AS deaths,
               COALESCE(t.globals,0) AS globals,
               c.globalled_until,
               c.avatar_url,
               (c.current_health <= 0) AS defeated
        FROM characters c
        JOIN users u ON u.id = c.user_id
        LEFT JOIN trophies t ON t.character_id = c.id
        WHERE c.first_game_access_completed = TRUE ${where}
        ORDER BY ${order}
        LIMIT ?1 OFFSET ${offset}
    `;

    const stmt = q
        ? db.prepare(sql).bind(limit + 1, `%${q}%`)
        : db.prepare(sql).bind(limit + 1);
    const rows = await stmt.all();

    // One row over the limit tells us whether another page exists, without a
    // second COUNT query over the whole table.
    const results = rows.results || [];
    const hasMore = results.length > limit;

    const total = await db
        .prepare('SELECT COUNT(*) AS n FROM characters WHERE first_game_access_completed = TRUE')
        .first<{ n: number }>();

    return c.json({
        data: {
            players: hasMore ? results.slice(0, limit) : results,
            has_more: hasMore,
            next_offset: offset + limit,
            total: total?.n ?? 0,
        },
    });
});

// Global leaderboard: top fighters by level, then wins, then kills.
// Public — trophies only, never any private stats. `owner` links to the profile.
game.get('/leaderboard', async (c) => {
    const db = c.env.DB;
    const rows = await db.prepare(`
        SELECT c.id, c.gamertag, c.class, c.level, u.username AS owner,
               COALESCE(t.wins,0) AS wins, COALESCE(t.losses,0) AS losses,
               COALESCE(t.kills,0) AS kills, COALESCE(t.deaths,0) AS deaths,
               COALESCE(t.globals,0) AS globals, c.globalled_until
        FROM characters c
        JOIN users u ON u.id = c.user_id
        LEFT JOIN trophies t ON t.character_id = c.id
        WHERE c.first_game_access_completed = TRUE
        ORDER BY c.level DESC, wins DESC, kills DESC
        LIMIT 25
    `).all();
    return c.json({ data: rows.results || [] });
});

// Resolve a profile owner by account username OR a character gamertag, so
// clicking any player name (which is usually a gamertag) lands on their profile.
type ProfileUser = { id: string; username: string; shade_avatar_url: string | null; created_at: string };
async function resolveProfileUser(db: D1Database, name: string): Promise<ProfileUser | null> {
    const byName = await db
        .prepare('SELECT id, username, shade_avatar_url, created_at FROM users WHERE username = ? COLLATE NOCASE')
        .bind(name)
        .first<ProfileUser>();
    if (byName) return byName;
    return db
        .prepare(`SELECT u.id, u.username, u.shade_avatar_url, u.created_at
                  FROM characters c JOIN users u ON u.id = c.user_id
                  WHERE c.gamertag = ? COLLATE NOCASE`)
        .bind(name)
        .first<ProfileUser>();
}

// Public profile for any user: their characters with TROPHIES ONLY. Combat
// stats (atk/def/spd/hp) are intentionally never exposed here — those are
// private to the owner (see GET /game/profile for the owner's own full view).
game.get('/profile/:name', async (c) => {
    const db = c.env.DB;
    const u = await resolveProfileUser(db, c.req.param('name'));
    if (!u) {
        return c.json({ error: 'User not found' }, 404);
    }

    const characters = await db.prepare(`
        SELECT c.gamertag, c.class, c.level,
               COALESCE(t.wins,0) AS wins, COALESCE(t.losses,0) AS losses,
               COALESCE(t.kills,0) AS kills, COALESCE(t.deaths,0) AS deaths,
               COALESCE(t.globals,0) AS globals, c.globalled_until
        FROM characters c
        LEFT JOIN trophies t ON t.character_id = c.id
        WHERE c.user_id = ? AND c.first_game_access_completed = TRUE
        ORDER BY c.slot_number
    `).bind(u.id).all();

    // Who answers when this player is attacked (so opponents know who they'll face).
    const defender = await db.prepare(`
        SELECT c.gamertag FROM users usr
        JOIN characters c ON c.id = usr.defense_character_id
        WHERE usr.id = ?
    `).bind(u.id).first<{ gamertag: string }>();

    return c.json({
        data: {
            profile: {
                id: u.id,
                username: u.username,
                shade_avatar_url: u.shade_avatar_url,
                created_at: u.created_at,
                defender_gamertag: defender?.gamertag ?? null,
            },
            characters: characters.results || [],
        },
    });
});

// List comments on a profile (anyone can read).
game.get('/profile/:name/comments', async (c) => {
    const db = c.env.DB;
    const u = await resolveProfileUser(db, c.req.param('name'));
    if (!u) return c.json({ error: 'User not found' }, 404);

    const comments = await db.prepare(`
        SELECT pc.id, pc.body, pc.created_at, au.username AS author, pc.author_user_id
        FROM profile_comments pc
        JOIN users au ON au.id = pc.author_user_id
        WHERE pc.profile_user_id = ?
        ORDER BY pc.created_at DESC
        LIMIT 100
    `).bind(u.id).all();

    return c.json({ data: comments.results || [] });
});

// Post a comment on a profile (including your own).
game.post('/profile/:name/comments', zValidator('json', z.object({ body: z.string().min(1).max(500) })), async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const u = await resolveProfileUser(db, c.req.param('name'));
    if (!u) return c.json({ error: 'User not found' }, 404);

    const { body } = c.req.valid('json');
    const id = crypto.randomUUID();
    await db.prepare('INSERT INTO profile_comments (id, profile_user_id, author_user_id, body) VALUES (?, ?, ?, ?)')
        .bind(id, u.id, user.id, body)
        .run();

    return c.json({ data: { id, body, author: user.username, author_user_id: user.id, created_at: new Date().toISOString() } }, 201);
});

// Delete a comment (the author, or the profile owner, may remove it).
game.delete('/comments/:id', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const id = c.req.param('id');

    const row = await db.prepare('SELECT author_user_id, profile_user_id FROM profile_comments WHERE id = ?')
        .bind(id)
        .first<{ author_user_id: string; profile_user_id: string }>();
    if (!row) return c.json({ error: 'Comment not found' }, 404);
    if (row.author_user_id !== user.id && row.profile_user_id !== user.id) {
        return c.json({ error: 'Not allowed' }, 403);
    }

    await db.prepare('DELETE FROM profile_comments WHERE id = ?').bind(id).run();
    return c.json({ message: 'Comment deleted' });
});

// ============================================================================
// PER-CHARACTER WALLS
//
// Each character has its own comment wall and its own battle feed — a user
// with several characters no longer shares one wall across all of them. Walls
// are addressed by gamertag, which is unique (NOCASE) across characters.
// ============================================================================

/** Resolve a gamertag to the character and its owner. */
async function resolveCharacterByTag(db: D1Database, tag: string) {
    return db
        .prepare('SELECT id, user_id, gamertag FROM characters WHERE gamertag = ? COLLATE NOCASE')
        .bind((tag || '').trim())
        .first<{ id: string; user_id: string; gamertag: string }>();
}

// A character's comment wall (anyone can read).
game.get('/character/:gamertag/comments', async (c) => {
    const db = c.env.DB;
    const ch = await resolveCharacterByTag(db, c.req.param('gamertag'));
    if (!ch) return c.json({ error: 'Character not found' }, 404);

    const comments = await db.prepare(`
        SELECT pc.id, pc.body, pc.created_at, au.username AS author, pc.author_user_id,
               ac.gamertag AS author_gamertag
        FROM profile_comments pc
        JOIN users au ON au.id = pc.author_user_id
        LEFT JOIN characters ac ON ac.id = au.active_character_id
        WHERE pc.profile_character_id = ?
        ORDER BY pc.created_at DESC
        LIMIT 100
    `).bind(ch.id).all();

    return c.json({ data: comments.results || [] });
});

// Post to a character's wall (including your own).
game.post('/character/:gamertag/comments', zValidator('json', z.object({ body: z.string().min(1).max(500) })), async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const ch = await resolveCharacterByTag(db, c.req.param('gamertag'));
    if (!ch) return c.json({ error: 'Character not found' }, 404);

    const { body } = c.req.valid('json');
    const id = crypto.randomUUID();
    // profile_user_id is still written so the wall owner keeps delete rights.
    await db.prepare('INSERT INTO profile_comments (id, profile_user_id, profile_character_id, author_user_id, body) VALUES (?, ?, ?, ?, ?)')
        .bind(id, ch.user_id, ch.id, user.id, body)
        .run();

    return c.json({
        data: {
            id,
            body,
            author: user.username,
            author_user_id: user.id,
            created_at: new Date().toISOString(),
        },
    }, 201);
});

// A character's battle feed (public). Currency stolen is only shown to the
// character's owner — everything else here is already public via trophies.
game.get('/character/:gamertag/feed', async (c) => {
    const db = c.env.DB;
    const user = c.get('user');
    const ch = await resolveCharacterByTag(db, c.req.param('gamertag'));
    if (!ch) return c.json({ error: 'Character not found' }, 404);

    const isOwner = !!user && user.id === ch.user_id;

    const feed = await db.prepare(`
        SELECT bf.id, bf.attacker_won, bf.damage_dealt, bf.created_at,
               ${isOwner ? 'bf.currency_stolen' : '0 AS currency_stolen'},
               c1.gamertag AS attacker_gamertag,
               c2.gamertag AS defender_gamertag
        FROM battle_feed bf
        JOIN characters c1 ON bf.attacker_id = c1.id
        JOIN characters c2 ON bf.defender_id = c2.id
        WHERE bf.character_id = ?
        ORDER BY bf.created_at DESC
        LIMIT 50
    `).bind(ch.id).all();

    return c.json({ data: feed.results || [] });
});

// ============================================================================
// MENTIONS
//
// Comment and feed text may reference a character as "@gamertag" or a user as
// "@username". The client extracts the candidates and asks here which ones are
// real, so unknown handles render as plain text instead of dead links.
// ============================================================================

game.post('/mentions/resolve', zValidator('json', z.object({
    names: z.array(z.string().min(1).max(32)).max(50),
})), async (c) => {
    const db = c.env.DB;
    const { names } = c.req.valid('json');
    if (names.length === 0) return c.json({ data: [] });

    const unique = [...new Set(names.map((n) => n.trim().toLowerCase()))].filter(Boolean);
    if (unique.length === 0) return c.json({ data: [] });

    const placeholders = unique.map(() => '?').join(',');

    // Gamertags win over usernames: a mention points at a character when one
    // by that name exists, since that is what /shade/u/:name resolves first.
    const chars = await db.prepare(`
        SELECT gamertag AS name, 'character' AS kind FROM characters
        WHERE gamertag COLLATE NOCASE IN (${placeholders})
    `).bind(...unique).all<{ name: string; kind: string }>();

    const users = await db.prepare(`
        SELECT username AS name, 'user' AS kind FROM users
        WHERE username COLLATE NOCASE IN (${placeholders})
    `).bind(...unique).all<{ name: string; kind: string }>();

    const seen = new Set<string>();
    const resolved: { name: string; kind: string }[] = [];
    for (const row of [...(chars.results || []), ...(users.results || [])]) {
        const key = row.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        resolved.push(row);
    }

    return c.json({ data: resolved });
});

// Set the character the user is "playing as" (defaults all game actions to it).
game.post('/active-character', zValidator('json', z.object({ characterId: z.string().uuid() })), async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const { characterId } = c.req.valid('json');

    const owned = await db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
        .bind(characterId, user.id)
        .first();
    if (!owned) return c.json({ error: 'Character not found or does not belong to you.' }, 404);

    await db.prepare('UPDATE users SET active_character_id = ? WHERE id = ?').bind(characterId, user.id).run();
    return c.json({ message: 'Active character updated', active_character_id: characterId });
});

// Set the character that defends when this user is attacked.
game.post('/defense-character', zValidator('json', z.object({ characterId: z.string().uuid() })), async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const { characterId } = c.req.valid('json');

    const owned = await db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
        .bind(characterId, user.id)
        .first();
    if (!owned) return c.json({ error: 'Character not found or does not belong to you.' }, 404);

    await db.prepare('UPDATE users SET defense_character_id = ? WHERE id = ?').bind(characterId, user.id).run();
    return c.json({ message: 'Defense character updated', defense_character_id: characterId });
});

// Get all user's characters
game.get('/my-characters', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;

    // Bring health/stamina/energy current so the UI shows live values.
    await regenUserCharacters(db, user.id);

    const characters = await db.prepare(`
        SELECT c.*, t.wins, t.losses, t.kills, t.deaths, COALESCE(t.globals,0) AS globals
        FROM characters c
        LEFT JOIN trophies t ON c.id = t.character_id
        WHERE c.user_id = ?
        ORDER BY c.slot_number
    `).bind(user.id).all();

    return c.json({ data: characters.results || [] });
});

// Aggregate gamer profile: the player's game identity plus all their characters
// (with trophies). Backs the dedicated gamer profile page.
game.get('/profile', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;

    await regenUserCharacters(db, user.id);

    const profile = await db
        .prepare('SELECT id, username, avatar_url, shade_avatar_url, created_at FROM users WHERE id = ?')
        .bind(user.id)
        .first();

    const characters = await db.prepare(`
        SELECT c.*, t.wins, t.losses, t.kills, t.deaths, COALESCE(t.globals,0) AS globals
        FROM characters c
        LEFT JOIN trophies t ON c.id = t.character_id
        WHERE c.user_id = ?
        ORDER BY c.slot_number
    `).bind(user.id).all();

    return c.json({ data: { profile, characters: characters.results || [] } });
});

// Get character details (optionally by slot number)
game.get('/character', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const slotNumber = c.req.query('slot');

    let query = `
        SELECT c.*, t.wins, t.losses, t.kills, t.deaths, COALESCE(t.globals,0) AS globals
        FROM characters c
        LEFT JOIN trophies t ON c.id = t.character_id
        WHERE c.user_id = ?
    `;

    if (slotNumber) {
      query += ` AND c.slot_number = ${parseInt(slotNumber, 10)}`;
    } else {
      // Default to slot 1 if no slot specified
      query += ' ORDER BY c.slot_number LIMIT 1';
    }

    const character = await db.prepare(query).bind(user.id).first();

    if (!character) {
        return c.json({ error: 'Character not found.' }, 404);
    }

    return c.json({ data: character });
});

// Get a specific character by ID
game.get('/character/:id', async (c) => {
    const user = c.get('user');
    const characterId = c.req.param('id');
    const db = c.env.DB;

    const character = await db.prepare(`
        SELECT c.*, t.wins, t.losses, t.kills, t.deaths, COALESCE(t.globals,0) AS globals
        FROM characters c
        LEFT JOIN trophies t ON c.id = t.character_id
        WHERE c.id = ? AND c.user_id = ?
    `).bind(characterId, user.id).first();

    if (!character) {
        return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }

    return c.json({ data: character });
});

// Delete a character (keep the slot)
game.delete('/character/:id', async (c) => {
    const user = c.get('user');
    const characterId = c.req.param('id');
    const db = c.env.DB;

    const character = await db.prepare('SELECT id, slot_number FROM characters WHERE id = ? AND user_id = ?')
      .bind(characterId, user.id).first<{ id: string; slot_number: number }>();

    if (!character) {
        return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }

    // Delete character (cascades to trophies, etc.)
    await db.prepare('DELETE FROM characters WHERE id = ?').bind(characterId).run();

    return c.json({ message: 'Character deleted. Slot is now available for a new character.', slot: character.slot_number });
});

import { allocatePointsSchema, respecSchema, rebuildCharacterSchema } from '../shared/schemas/game';
import { allocateStatement, respecStatement } from '../core/stat-points';

// Allocate stat points
game.post('/character/allocate-points', zValidator('json', allocatePointsSchema), async (c) => {
    const user = c.get('user');
    const { characterId, ...pointsToAllocate } = c.req.valid('json');
    const db = c.env.DB;

    const totalPointsToSpend = Object.values(pointsToAllocate).reduce((sum, val) => sum + val, 0);

    // Target the specific character the user is editing (and verify ownership),
    // rather than whichever character happens to come back first.
    const character = await db
        .prepare('SELECT id, class, unspent_stat_points FROM characters WHERE id = ? AND user_id = ?')
        .bind(characterId, user.id)
        .first<{id: string, class: keyof typeof BASE_STATS, unspent_stat_points: number}>();

    if (!character) {
        return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }

    if (totalPointsToSpend <= 0 || totalPointsToSpend > character.unspent_stat_points) {
        return c.json({ error: 'Invalid number of points to allocate.' }, 400);
    }

    await allocateStatement(db, character, pointsToAllocate).run();

    return c.json({ message: 'Stat points allocated successfully.' });
});

// Respec: refund every allocated point and reset the character to its class
// base stats. The full lifetime point budget for the character's level is
// returned as unspent points so it can be re-allocated.
game.post('/character/respec', zValidator('json', respecSchema), async (c) => {
    const user = c.get('user');
    const { characterId } = c.req.valid('json');
    const db = c.env.DB;

    const ch = await db
        .prepare('SELECT id, class, level FROM characters WHERE id = ? AND user_id = ?')
        .bind(characterId, user.id)
        .first<{ id: string; class: keyof typeof BASE_STATS; level: number }>();

    if (!ch) {
        return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }

    const { budget, stmt } = respecStatement(db, ch);
    await stmt.run();

    return c.json({ message: 'Points reset — all stat points refunded.', unspent_stat_points: budget });
});

// Rebuild: a one-time class change for a character created on the owner's
// behalf (free_rebuild). It is a respec into the new class, so every level and
// XP point earned on autopilot is kept and the full point budget is refunded.
game.post('/character/rebuild', zValidator('json', rebuildCharacterSchema), async (c) => {
    const user = c.get('user');
    const { characterId, class: newClass, element: newElement } = c.req.valid('json');
    const db = c.env.DB;

    const ch = await db
        .prepare('SELECT id, level, free_rebuild FROM characters WHERE id = ? AND user_id = ?')
        .bind(characterId, user.id)
        .first<{ id: string; level: number; free_rebuild: number | null }>();

    if (!ch) {
        return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }
    if (!ch.free_rebuild) {
        return c.json({ error: 'This character has already been rebuilt.' }, 409);
    }

    const { budget, stmt } = respecStatement(db, { id: ch.id, class: newClass, level: ch.level, element: newElement ?? null });
    await db.batch([
        stmt,
        db.prepare('UPDATE characters SET free_rebuild = 0, autopilot = 0 WHERE id = ?').bind(ch.id),
    ]);

    return c.json({
        message: 'Character rebuilt — level and XP kept, all stat points refunded.',
        class: newClass,
        element: elementForClass(newClass, newElement),
        unspent_stat_points: budget,
    });
});


import { createBattleSchema, submitTurnSchema } from '../shared/schemas/game';
import { resolveTurn } from '../core/battle-engine';
import { bumpTrophies } from '../core/battle';
import type { ClassMods, CharacterStats } from '../core/battle-engine';
import { checkForLevelUp } from '../core/leveling';

// Create a new battle - resolves instantly without needing defender confirmation
game.post('/battles', zValidator('json', createBattleSchema), async (c) => {
    const user = c.get('user');
    const { defenderId, mode } = c.req.valid('json');
    const db = c.env.DB;

    const charQuery = 'SELECT id, hp, atk, def, class, element, xp, level FROM characters WHERE';
    // The character the player is acting as, not whichever row comes back
    // first: picking arbitrarily credited the win and the kill to the wrong
    // character on a multi-slot account.
    const acting = await db
        .prepare(`
            SELECT COALESCE(
                (SELECT c.id FROM characters c
                  JOIN users u ON u.active_character_id = c.id
                 WHERE u.id = ?1),
                (SELECT id FROM characters WHERE user_id = ?1 ORDER BY slot_number LIMIT 1)
            ) AS id
        `)
        .bind(user.id)
        .first<{ id: string | null }>();
    const attackerChar = acting?.id
        ? await db.prepare(`${charQuery} id = ?`).bind(acting.id).first<CharacterRow>()
        : null;
    if (!attackerChar) {
        return c.json({ error: 'Attacker character not found.' }, 404);
    }

    if (attackerChar.id === defenderId) {
        return c.json({ error: "You can't battle yourself." }, 400);
    }

    const defenderChar = await db.prepare(`${charQuery} id = ?`).bind(defenderId).first<CharacterRow>();
    if (!defenderChar) {
        return c.json({ error: 'Defender not found.' }, 404);
    }

    const battleId = crypto.randomUUID();
    const seed = crypto.randomUUID();
    const now = new Date().toISOString();

    // Resolve the battle immediately
    const classMods: ClassMods = JSON.parse(c.env.CLASS_MODS);
    const mitigationFactor = parseFloat(c.env.MITIGATION_FACTOR);
    const turnResult = resolveTurn(attackerChar, defenderChar, classMods, seed, mitigationFactor);

    const defenderHpAfter = defenderChar.hp - turnResult.damage;
    const turnId = crypto.randomUUID();

    const statements = [
        // Create battle record (already completed)
        db.prepare('INSERT INTO battles (id, attacker_char_id, defender_char_id, mode, state, seed, started_at, ended_at, winner_char_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(battleId, attackerChar.id, defenderId, mode, 'completed', seed, now, now, turnResult.attackerWins ? attackerChar.id : defenderChar.id),
        // Log the turn
        db.prepare('INSERT INTO battle_turns (id, battle_id, turn_index, actor_char_id, action_type, damage, hp_after_target) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(turnId, battleId, 1, attackerChar.id, 'attack', turnResult.damage, defenderHpAfter),
        // Update defender's HP
        db.prepare('UPDATE characters SET hp = ? WHERE id = ?').bind(defenderHpAfter, defenderChar.id),
        // Win/loss for both sides, upserted: a plain UPDATE silently records
        // nothing when the trophies row is missing.
        bumpTrophies(db, attackerChar.id, turnResult.attackerWins ? { wins: 1 } : { losses: 1 }),
        bumpTrophies(db, defenderChar.id, turnResult.defenderWins ? { wins: 1 } : { losses: 1 }),
    ];

    // Handle kill
    if (turnResult.killed) {
        const winXp = parseInt(c.env.WIN_XP_AWARD, 10);
        statements.push(
            // Kill/death, upserted for the same reason.
            bumpTrophies(db, attackerChar.id, { kills: 1 }),
            bumpTrophies(db, defenderChar.id, { deaths: 1 }),
            // Award XP to winner
            db.prepare('UPDATE characters SET xp = xp + ? WHERE id = ?').bind(winXp, attackerChar.id),
        );

        // Check for level up
        const newTotalXp = attackerChar.xp + winXp;
        const levelUpResult = checkForLevelUp(attackerChar.level, newTotalXp);
        if (levelUpResult) {
            statements.push(
                db.prepare('UPDATE characters SET level = ?, unspent_stat_points = unspent_stat_points + ? WHERE id = ?')
                    .bind(levelUpResult.newLevel, levelUpResult.pointsGained, attackerChar.id)
            );
        }
    }

    await db.batch(statements);

    return c.json({
        data: {
            battleId,
            result: turnResult,
            defenderHpAfter,
            battleCompleted: true
        }
    });
});

// Get battles for the current user
game.get('/battles', authMiddleware, async (c) => {
    const user = c.get('user');
    const db = c.env.DB;

    const character = await db.prepare('SELECT id FROM characters WHERE user_id = ?').bind(user.id).first<{id: string}>();
    if (!character) return c.json({ data: [] });

    // Only genuinely active battles — completed history doesn't belong here.
    const battles = await db.prepare(`
        SELECT * FROM battles
        WHERE (attacker_char_id = ? OR defender_char_id = ?)
          AND state IN ('pending', 'active')
        ORDER BY started_at DESC
    `).bind(character.id, character.id).all();

    return c.json({ data: battles.results });
});

// Get a specific battle's state
game.get('/battles/:id', async (c) => {
    const battleId = c.req.param('id');
    const db = c.env.DB;

    const battle = await db.prepare('SELECT * FROM battles WHERE id = ?').bind(battleId).first<BattleRow>();
    if (!battle) return c.json({ error: 'Battle not found' }, 404);

    const turns = await db.prepare('SELECT * FROM battle_turns WHERE battle_id = ? ORDER BY turn_index ASC').bind(battleId).all();

    // Resolve gamertags so the UI never shows raw character ids.
    const names = await db
        .prepare('SELECT id, gamertag FROM characters WHERE id IN (?, ?)')
        .bind(battle.attacker_char_id, battle.defender_char_id)
        .all<{ id: string; gamertag: string }>();
    const nameOf = (id: string | null | undefined) =>
        (id && names.results?.find((r) => r.id === id)?.gamertag) || 'Unknown';

    return c.json({
        data: {
            ...battle,
            attacker_gamertag: nameOf(battle.attacker_char_id),
            defender_gamertag: nameOf(battle.defender_char_id),
            winner_gamertag: nameOf(battle.winner_char_id),
            turns: turns.results,
        },
    });
});

// Submit a turn for a battle (DEPRECATED - battles now resolve instantly)
// Kept for backwards compatibility with any existing pending battles
game.post('/battles/:id/turn', zValidator('json', submitTurnSchema), async (c) => {
    const battleId = c.req.param('id');
    const db = c.env.DB;

    const battle = await db.prepare('SELECT * FROM battles WHERE id = ?').bind(battleId).first<BattleRow>();
    if (!battle) return c.json({ error: 'Battle not found' }, 404);

    // All new battles complete instantly, so this endpoint is deprecated
    if (battle.state === 'completed') {
        return c.json({ error: 'Battle already completed. Battles now resolve instantly when created.' }, 400);
    }

    // For any legacy pending battles, complete them now
    if (battle.state === 'pending' || battle.state === 'active') {
        const now = new Date().toISOString();
        await db.prepare('UPDATE battles SET state = ?, ended_at = ? WHERE id = ?')
            .bind('completed', now, battleId).run();
        return c.json({ error: 'Legacy battle has been auto-completed. Battles now resolve instantly.' }, 400);
    }

    return c.json({ error: 'This endpoint is deprecated. Battles resolve instantly when created.' }, 400);
});

// ============================================================================
// STORY MODE (Coming Soon)
// ============================================================================

// Get story mode status
game.get('/story', async (c) => {
    const db = c.env.DB;

    // Only chapters that are actually written. Availability is read off the data
    // rather than hardcoded, so writing the next book is a migration, not a deploy.
    const chapters = await db
      .prepare('SELECT chapter_number, title, description, unlock_level FROM story_chapters WHERE is_available = TRUE ORDER BY chapter_number')
      .all<{ chapter_number: number; title: string; description: string | null; unlock_level: number }>();

    const rows = chapters.results ?? [];
    return c.json({
      data: {
        available: rows.length > 0,
        ...(rows.length ? {} : { message: 'Story mode is coming soon! Check back later for an epic adventure.' }),
        chapters: rows,
      }
    });
});

// Get character story progress (placeholder)
game.get('/story/progress', async (c) => {
    const user = c.get('user');
    const characterId = c.req.query('characterId');
    const db = c.env.DB;

    if (!characterId) {
      return c.json({ error: 'Character ID required' }, 400);
    }

    // Verify character belongs to user
    const character = await db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
      .bind(characterId, user.id).first();

    if (!character) {
      return c.json({ error: 'Character not found' }, 404);
    }

    const progress = await db.prepare(`
      SELECT sp.*, sc.title, sc.chapter_number
      FROM character_story_progress sp
      JOIN story_chapters sc ON sp.chapter_id = sc.id
      WHERE sp.character_id = ?
      ORDER BY sc.chapter_number
    `).bind(characterId).all();

    return c.json({
      data: {
        available: false,
        message: 'Story mode is coming soon!',
        progress: progress.results || [],
      }
    });
});

// ============================================================================
// ACHIEVEMENTS
// ============================================================================

// Get all achievements
game.get('/achievements', async (c) => {
    const db = c.env.DB;

    const achievements = await db.prepare('SELECT * FROM achievements ORDER BY display_order').all();

    return c.json({ data: achievements.results || [] });
});

// Get character achievements
game.get('/achievements/:characterId', async (c) => {
    const user = c.get('user');
    const characterId = c.req.param('characterId');
    const db = c.env.DB;

    // Verify character belongs to user
    const character = await db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
      .bind(characterId, user.id).first();

    if (!character) {
      return c.json({ error: 'Character not found or does not belong to you.' }, 404);
    }

    const earned = await db.prepare(`
      SELECT a.*, ca.earned_at
      FROM character_achievements ca
      JOIN achievements a ON ca.achievement_id = a.id
      WHERE ca.character_id = ?
      ORDER BY ca.earned_at
    `).bind(characterId).all();

    return c.json({ data: earned.results || [] });
});

// ============================================================================
// MAX LEVEL INFO
// ============================================================================

// Get game constants
game.get('/constants', async (c) => {
    return c.json({
      data: {
        maxLevel: MAX_LEVEL,
        freeSlots: FREE_SLOTS,
        totalSlots: TOTAL_SLOTS,
        slotPrices: SLOT_PRICES,
        classes: Object.keys(BASE_STATS),
        // Published so the pickers aren't hardcoded in two places, and so the
        // client knows which class is barred from choosing at all.
        elements: ELEMENTS,
        elementlessClass: ELEMENTLESS_CLASS,
      }
    });
});

export default game;
