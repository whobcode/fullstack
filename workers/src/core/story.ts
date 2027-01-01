/**
 * Story mode: Shadow & Light. Part One is played as Mercy and Part Two as Levi. In Part
 * Three the player picks one of them, and every scene is told from that side.
 *
 * Every scene of the book is a mission. A mission spends energy and pays XP and
 * currency; run it `mastery_runs` times and it is mastered. Some are fights, mastered
 * by a single win. Mastering every mission in a chapter teaches the character a power
 * and opens the next chapter. Progress is per character, and fights use that
 * character's own stats.
 *
 * The chapters, missions, bosses and rewards are data (migrations 0039 and 0040). The
 * rules are here.
 */
import { HP_PER_POINT } from './stat-points';
import { statGainFromPoints } from './abilities';
import { BASE_STATS } from './classes';
import { getCharacterBattleStats } from './battle';
import { elementForClass, isElement } from './elements';
import type { Mastery } from './mastery';
import { checkForLevelUp, getTotalStatPointsForLevel, getXpForLevel } from './leveling';
import { applyResourceRegeneration } from './regen';
import { resolveBattle, type BattleResult, type CharacterBattleStats } from './storm8-battle-engine';

/** From this level the whole story is open: no gate is higher, and no chapter waits for the one before. */
export const STORY_OPEN_LEVEL = 100;

/** Who a character can be in Part Three. */
export const STORY_SIDES = ['levi', 'mercy'] as const;
export type StorySide = (typeof STORY_SIDES)[number];
export const isStorySide = (v: unknown): v is StorySide => (STORY_SIDES as readonly unknown[]).includes(v);

/** The book's three parts. `plays` is null where the player chooses. */
export const STORY_PARTS: { part: number; title: string; plays: StorySide | null }[] = [
  { part: 1, title: 'Mercy, Lord Mercy', plays: 'mercy' },
  { part: 2, title: 'Levi, the Hero', plays: 'levi' },
  { part: 3, title: 'Love & Hate', plays: null },
];

/** Energy comes back one point at a time, this often (see core/regen.ts). */
const ENERGY_REGEN_MINUTES = 5;

export type StoryChapter = {
  id: string;
  chapter_number: number;
  part: number;
  title: string;
  description: string | null;
  unlock_level: number;
  library_url: string | null;
  /** What finishing it teaches this character. Once it's finished, what it did teach. */
  ability_id: string | null;
  ability_name: string | null;
  ability_description: string | null;
  ability_attack: number;
  ability_defense: number;
  /** 1 if Levi and Mercy learn different things here. */
  by_side: number;
  completed: number; // by this character
};

export type StoryMission = {
  id: string;
  chapter_number: number;
  scene_number: number;
  name: string;
  description: string;
  energy_cost: number;
  currency_reward_min: number;
  currency_reward_max: number;
  mastery_runs: number;
  boss_json: string | null;
  mercy_json: string | null;
  runs: number; // by this character
};

/** A fight's enemy, as stored in missions.boss_json. */
export type Boss = {
  name: string;
  element?: string;
  /** Share of the chapter's point budget in each stat. 1 = all of it; health can go past that. */
  hp: number;
  atk: number;
  def: number;
  win: string;
  lose: string;
};

/** A refusal the player should read, with the status to send it under. */
export class StoryError extends Error {
  constructor(message: string, public status: 400 | 404 | 409 = 400) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// XP
//
// The story is a fixed XP budget, not a farm. A chapter is worth exactly the XP
// between the level it starts at and the level the next one does, so the gates and the
// rewards cannot drift apart: finishing one chapter is what reaches the next. XP is paid
// only on the way to mastery. After that a mission still pays currency.
// ---------------------------------------------------------------------------

type ChapterGate = Pick<StoryChapter, 'chapter_number' | 'unlock_level'>;

/**
 * The level a story-only character is at when each chapter starts, in order. That is its
 * gate, and where several chapters share a gate (Part Three, all at 100) each is one
 * level on from the last. The final entry is where the story leaves them: the last
 * chapter is worth one level.
 */
export function chapterStartLevels(chapters: ChapterGate[]): number[] {
  const levels: number[] = [];
  for (const ch of [...chapters].sort((a, b) => a.chapter_number - b.chapter_number)) {
    levels.push(Math.max(ch.unlock_level, levels.length ? levels[levels.length - 1] + 1 : 0));
  }
  if (levels.length) levels.push(levels[levels.length - 1] + 1);
  return levels;
}

/** XP for mastering everything in a chapter. */
export function chapterXpBudget(chapters: ChapterGate[], chapterNumber: number): number {
  const i = [...chapters].sort((a, b) => a.chapter_number - b.chapter_number).findIndex((ch) => ch.chapter_number === chapterNumber);
  if (i < 0) return 0;
  const levels = chapterStartLevels(chapters);
  return getXpForLevel(levels[i + 1]) - getXpForLevel(levels[i]);
}

type XpMission = Pick<StoryMission, 'energy_cost' | 'mastery_runs'>;

/** XP for one unmastered run: the mission's share of the budget, by energy spent. */
export function xpPerRun(mission: XpMission, chapterMissions: XpMission[], budget: number): number {
  const energy = chapterMissions.reduce((sum, m) => sum + m.energy_cost * m.mastery_runs, 0);
  return energy > 0 ? Math.floor((budget * mission.energy_cost) / energy) : 0;
}

/** What rounding left over, paid with the run that finishes the chapter so it sums exactly. */
export function xpRemainder(chapterMissions: XpMission[], budget: number): number {
  return budget - chapterMissions.reduce((sum, m) => sum + xpPerRun(m, chapterMissions, budget) * m.mastery_runs, 0);
}

// ---------------------------------------------------------------------------
// What is open
// ---------------------------------------------------------------------------

export const isMastered = (m: Pick<StoryMission, 'runs' | 'mastery_runs'>): boolean => m.runs >= m.mastery_runs;

/** Why a chapter is closed to this character, or null if it is open. At STORY_OPEN_LEVEL they all are. */
export function chapterLock(chapters: StoryChapter[], chapterNumber: number, level: number): string | null {
  const ordered = [...chapters].sort((a, b) => a.chapter_number - b.chapter_number);
  const i = ordered.findIndex((ch) => ch.chapter_number === chapterNumber);
  if (i < 0) return 'No such chapter.';
  if (level >= STORY_OPEN_LEVEL) return null;
  const prev = ordered[i - 1];
  if (prev && !prev.completed) return `Finish ${prev.title} first`;
  if (level < ordered[i].unlock_level) return `Opens at level ${ordered[i].unlock_level}`;
  return null;
}

/** Scenes are played in order: each opens once the one before it has been done at least once. */
export function missionOpen(chapterMissions: StoryMission[], mission: StoryMission): boolean {
  const prev = chapterMissions.filter((m) => m.scene_number < mission.scene_number).sort((a, b) => b.scene_number - a.scene_number)[0];
  return !prev || prev.runs > 0;
}

// ---------------------------------------------------------------------------
// Levi or Mercy
//
// A scene in Part Three is told twice. The mission is Levi's telling and mercy_json holds
// Mercy's. Only the words differ: cost, rewards and the strength of a fight are the same,
// and so is what happens, because it's what happens in the book.
// ---------------------------------------------------------------------------

/** Whether a scene waits on the player choosing who they are. */
export const needsSide = (m: Pick<StoryMission, 'mercy_json'>, side: StorySide | null): boolean => m.mercy_json !== null && side === null;

/** The mission as this side has it. */
export function missionAs(mission: StoryMission, side: StorySide | null): StoryMission {
  if (side !== 'mercy' || !mission.mercy_json) return mission;
  const { boss, ...telling } = JSON.parse(mission.mercy_json) as Pick<StoryMission, 'name' | 'description'> & { boss?: Pick<Boss, 'name' | 'win' | 'lose'> };
  const fight = parseBoss(mission.boss_json);
  return { ...mission, ...telling, boss_json: fight ? JSON.stringify({ ...fight, ...boss }) : null };
}

/** Choose, or change your mind. Open to a character as soon as Part Three is. */
export async function chooseSide(db: D1Database, characterId: string, side: unknown): Promise<StorySide> {
  if (!isStorySide(side)) throw new StoryError('Choose Levi or Mercy.');
  const { character, chapters } = await loadStory(db, characterId);
  if (!character) throw new StoryError('Character not found', 404);
  const choosing = STORY_PARTS.filter((p) => p.plays === null).map((p) => p.part);
  const first = chapters.find((ch) => choosing.includes(ch.part));
  if (!first) throw new StoryError('No such chapter.', 404);
  const lock = chapterLock(chapters, first.chapter_number, character.level);
  if (lock) throw new StoryError(`Part Three isn't open yet. ${lock}.`);
  await db.prepare('UPDATE characters SET story_side = ? WHERE id = ?').bind(side, characterId).run();
  return side;
}

// ---------------------------------------------------------------------------
// Fights
// ---------------------------------------------------------------------------

export function parseBoss(json: string | null): Boss | null {
  return json ? (JSON.parse(json) as Boss) : null;
}

/**
 * The enemy as the battle engine sees one. It has no row in the database.
 *
 * It is built the way a character is, from points: the ones levelling to this chapter
 * gives, plus the ones the abilities from earlier chapters are worth. That is what a
 * character who has only played the story brings, so a boss keeps pace with them, and
 * its weights say how it spends the same budget. Points convert at the usual rates.
 */
export function bossStats(level: number, boss: Boss, abilityPoints: number): CharacterBattleStats {
  const base = BASE_STATS.phoenix; // the balanced class; the dragons' DEF-to-attack bonus would skew the weights
  const budget = getTotalStatPointsForLevel(level) + abilityPoints;
  const health = base.hp + Math.round(budget * boss.hp) * HP_PER_POINT;
  return {
    id: 'story-boss',
    level,
    char_class: 'phoenix',
    element: isElement(boss.element) ? boss.element : null,
    attack: base.atk + statGainFromPoints(budget * boss.atk, base.atk),
    defense: base.def + statGainFromPoints(budget * boss.def, base.def),
    speed: base.spd,
    attack_skill_points: 0,
    defense_skill_points: 0,
    health_skill_points: 0,
    current_health: health,
    max_health: health,
    current_stamina: 0,
    equipment_attack: 0,
    equipment_defense: 0,
    unbanked_currency: 0, // nothing to steal: the mission's reward is the reward
  };
}

/** Points in the abilities a character holds on reaching a chapter: one from each before it. */
export function abilityPointsBefore(chapters: StoryChapter[], chapterNumber: number): number {
  return chapters
    .filter((ch) => ch.chapter_number < chapterNumber)
    .reduce((sum, ch) => sum + ch.ability_attack + ch.ability_defense, 0);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export type StoryCharacter = {
  id: string;
  gamertag: string | null;
  level: number;
  xp: number;
  current_energy: number;
  max_energy: number;
  current_health: number;
  max_health: number;
  last_energy_regen: string | null;
  story_side: StorySide | null;
  class: string | null;
  element: string | null;
};

/** Everything about the story as one character has it. Regenerate the character first. */
export async function loadStory(db: D1Database, characterId: string) {
  const [character, chapters, missions] = await db.batch([
    db.prepare(`
      SELECT id, gamertag, level, xp, current_energy, max_energy, current_health, max_health, last_energy_regen, story_side, class, element
      FROM characters WHERE id = ?
    `).bind(characterId),
    db.prepare(`
      SELECT sc.id, sc.chapter_number, sc.part, sc.title, sc.description, sc.unlock_level, sc.library_url, a.id AS ability_id,
             a.name AS ability_name, a.description AS ability_description,
             COALESCE(a.attack_value, 0) AS ability_attack, COALESCE(a.defense_value, 0) AS ability_defense,
             sc.mercy_ability_id IS NOT NULL AS by_side,
             COALESCE(sp.completed, 0) AS completed
      FROM story_chapters sc
      JOIN characters c ON c.id = ?
      LEFT JOIN character_story_progress sp ON sp.chapter_id = sc.id AND sp.character_id = c.id
      -- A finished chapter shows the power it taught, whichever side the player is on now.
      LEFT JOIN character_abilities held ON held.character_id = c.id AND held.ability_id = sc.mercy_ability_id
      LEFT JOIN abilities a ON a.id = CASE
        WHEN sc.mercy_ability_id IS NULL THEN sc.ability_id
        WHEN sp.completed THEN COALESCE(held.ability_id, sc.ability_id)
        WHEN c.story_side = 'mercy' THEN sc.mercy_ability_id
        ELSE sc.ability_id END
      WHERE sc.is_available = TRUE
      ORDER BY sc.chapter_number
    `).bind(characterId),
    db.prepare(`
      SELECT m.id, m.chapter_number, m.scene_number, m.name, m.description, m.energy_cost,
             m.currency_reward_min, m.currency_reward_max, m.mastery_runs, m.boss_json, m.mercy_json,
             COALESCE(mc.completion_count, 0) AS runs
      FROM missions m
      LEFT JOIN mission_completions mc ON mc.mission_id = m.id AND mc.character_id = ?
      WHERE m.chapter_number IS NOT NULL
      ORDER BY m.chapter_number, m.scene_number
    `).bind(characterId),
  ]);
  const me = (character.results[0] as StoryCharacter | undefined) ?? null;
  return {
    character: me,
    chapters: chapters.results as StoryChapter[],
    missions: (missions.results as StoryMission[]).map((m) => missionAs(m, me?.story_side ?? null)),
  };
}

/** Energy for the meter, with when the next point lands (null when full). */
export function energyOf(ch: StoryCharacter) {
  const full = ch.current_energy >= ch.max_energy;
  const from = ch.last_energy_regen ? new Date(ch.last_energy_regen).getTime() : Date.now();
  return {
    current: ch.current_energy,
    max: ch.max_energy,
    next_at: full ? null : new Date(from + ENERGY_REGEN_MINUTES * 60_000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

export type MissionOutcome = {
  mission: { id: string; name: string; runs: number; mastery_runs: number; mastered: boolean; newly_mastered: boolean };
  won: boolean;
  text: string | null;
  xp_gained: number;
  currency_gained: number;
  level_up: { new_level: number; stat_points_gained: number } | null;
  chapter_mastered: { title: string; ability: { name: string; description: string; attack: number; defense: number } | null } | null;
  /** For a fight: the exchange, in the shape the battle arena draws. */
  battle: {
    attacker: { gamertag: string; health_before: number; health_after: number; max_health: number; killed: boolean; element: string | null; mastery: Mastery | null };
    defender: { gamertag: string; health_before: number; health_after: number; max_health: number; killed: boolean; element: string | null };
    first_striker: BattleResult['first_striker'];
    attacker_hits: number;
    defender_hits: number;
    attacker_hit_damage: number;
    defender_hit_damage: number;
    extra_hit_missed: boolean;
    attacker_element_multiplier: number;
    defender_element_multiplier: number;
    damage_dealt: number;
    damage_to_attacker: number;
  } | null;
};

const MAX_ATTEMPTS = 3;

/**
 * Run a mission, or fight its boss, as this character.
 *
 * Everything commits in one batch or not at all. The first statement carries every
 * assumption the rewards were worked out from (XP, level, how many runs so far); if
 * another request got there first it asks for negative energy, which the
 * characters_no_negative_energy trigger turns into an abort. So two taps at once can
 * neither spend the same energy twice nor be paid twice for the same run.
 */
export async function playMission(db: D1Database, characterId: string, missionId: string): Promise<MissionOutcome> {
  for (let attempt = 1; ; attempt++) {
    await applyResourceRegeneration(db, characterId);
    const { character, chapters, missions } = await loadStory(db, characterId);
    if (!character) throw new StoryError('Character not found', 404);

    const mission = missions.find((m) => m.id === missionId);
    const chapter = mission && chapters.find((ch) => ch.chapter_number === mission.chapter_number);
    if (!mission || !chapter) throw new StoryError('No such mission.', 404);

    const siblings = missions.filter((m) => m.chapter_number === mission.chapter_number);
    const lock = chapterLock(chapters, chapter.chapter_number, character.level);
    if (lock) throw new StoryError(`${chapter.title} isn't open yet. ${lock}.`);
    if (needsSide(mission, character.story_side)) throw new StoryError('Choose who you are first: Levi or Mercy.');
    if (!missionOpen(siblings, mission)) throw new StoryError('Play the scene before this one first.');
    if (character.current_energy < mission.energy_cost) {
      throw new StoryError(`That takes ${mission.energy_cost} energy and you have ${character.current_energy}.`);
    }

    // The fight, if it is one. Health is read but never written back: a character at
    // 0 can't be attacked, so losing here on purpose would be a way to hide from PvP.
    const boss = parseBoss(mission.boss_json);
    let battle: MissionOutcome['battle'] = null;
    let won = true;
    if (boss) {
      const me = await getCharacterBattleStats(db, characterId);
      if (!me) throw new StoryError('Character not found', 404);
      if (me.current_health <= 0) {
        throw new StoryError('Your character is down. Heal at the hospital, or give it time, before fighting.');
      }
      const enemy = bossStats(chapter.unlock_level, boss, abilityPointsBefore(chapters, chapter.chapter_number));
      const r = resolveBattle(me, enemy, crypto.randomUUID());
      won = r.attacker_won;
      battle = {
        attacker: {
          gamertag: character.gamertag ?? 'You', health_before: me.current_health,
          health_after: r.attacker_health_after, max_health: me.max_health, killed: r.attacker_killed,
          element: me.element,
          // Caspian isn't in the story yet: here his water is plain water, with no ice.
          mastery: null,
        },
        defender: {
          gamertag: boss.name, health_before: enemy.current_health,
          health_after: r.defender_health_after, max_health: enemy.max_health, killed: r.defender_killed,
          element: enemy.element,
        },
        first_striker: r.first_striker,
        attacker_hits: r.attacker_hits,
        defender_hits: r.defender_hits,
        attacker_hit_damage: r.attacker_hit_damage,
        defender_hit_damage: r.defender_hit_damage,
        extra_hit_missed: r.extra_hit_missed,
        attacker_element_multiplier: r.attacker_element_multiplier,
        defender_element_multiplier: r.defender_element_multiplier,
        damage_dealt: r.damage_dealt,
        damage_to_attacker: r.damage_to_attacker,
      };
    }

    // Rewards. A lost fight costs its energy and pays nothing.
    const wasMastered = isMastered(mission);
    const runs = mission.runs + (won ? 1 : 0);
    const nowMastered = runs >= mission.mastery_runs;
    const finishesChapter = won && !wasMastered && nowMastered && !chapter.completed
      && siblings.every((m) => m.id === mission.id || isMastered(m));

    const budget = chapterXpBudget(chapters, chapter.chapter_number);
    const xp = !won || wasMastered ? 0
      : xpPerRun(mission, siblings, budget) + (finishesChapter ? xpRemainder(siblings, budget) : 0);
    const spread = mission.currency_reward_max - mission.currency_reward_min + 1;
    const currency = won ? mission.currency_reward_min + Math.floor(Math.random() * spread) : 0;
    const levelUp = xp > 0 ? checkForLevelUp(character.level, character.xp + xp) : null;

    const statements = [
      db.prepare(`
        UPDATE characters SET
          current_energy = CASE
            WHEN xp = ? AND level = ? AND COALESCE((
              SELECT completion_count FROM mission_completions WHERE character_id = characters.id AND mission_id = ?
            ), 0) = ? THEN current_energy - ?
            ELSE -1 END,
          xp = xp + ?,
          level = ?,
          unspent_stat_points = unspent_stat_points + ?,
          unbanked_currency = unbanked_currency + ?
        WHERE id = ?
      `).bind(
        character.xp, character.level, mission.id, mission.runs, mission.energy_cost,
        xp, levelUp?.newLevel ?? character.level, levelUp?.pointsGained ?? 0, currency, characterId,
      ),
    ];
    if (won) {
      statements.push(db.prepare(`
        INSERT INTO mission_completions (character_id, mission_id, completion_count, mastered, first_completed_at, last_completed_at)
        VALUES (?, ?, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(character_id, mission_id) DO UPDATE SET
          completion_count = completion_count + 1, mastered = excluded.mastered, last_completed_at = CURRENT_TIMESTAMP
      `).bind(characterId, mission.id, nowMastered ? 1 : 0));
    }
    for (const milestone of levelUp?.achievementsEarned ?? []) {
      statements.push(db.prepare(`
        INSERT OR IGNORE INTO character_achievements (character_id, achievement_id)
        SELECT ?, id FROM achievements WHERE category = 'level' AND json_extract(requirement_json, '$.value') = ?
      `).bind(characterId, milestone));
    }
    if (finishesChapter) {
      statements.push(db.prepare(`
        INSERT INTO character_story_progress (character_id, chapter_id, completed, completed_at)
        VALUES (?, ?, TRUE, CURRENT_TIMESTAMP)
        ON CONFLICT(character_id, chapter_id) DO UPDATE SET completed = TRUE, completed_at = CURRENT_TIMESTAMP
      `).bind(characterId, chapter.id));
      if (chapter.ability_id) {
        statements.push(db.prepare('INSERT OR IGNORE INTO character_abilities (character_id, ability_id, quantity) VALUES (?, ?, 1)')
          .bind(characterId, chapter.ability_id));
      }
    }

    try {
      await db.batch(statements);
    } catch (e: any) {
      // Something changed between reading and writing. Look again: the next pass
      // either goes through or says plainly why it can't.
      if (!String(e?.message ?? '').includes('insufficient energy')) throw e;
      if (attempt >= MAX_ATTEMPTS) throw new StoryError('Too much at once. Try that again.', 409);
      continue;
    }

    return {
      mission: {
        id: mission.id, name: mission.name, runs, mastery_runs: mission.mastery_runs,
        mastered: wasMastered || nowMastered, newly_mastered: !wasMastered && nowMastered,
      },
      won,
      text: boss ? (won ? boss.win : boss.lose) : null,
      xp_gained: xp,
      currency_gained: currency,
      level_up: levelUp ? { new_level: levelUp.newLevel, stat_points_gained: levelUp.pointsGained } : null,
      chapter_mastered: finishesChapter ? {
        title: chapter.title,
        ability: chapter.ability_id ? {
          name: chapter.ability_name ?? '', description: chapter.ability_description ?? '',
          attack: chapter.ability_attack, defense: chapter.ability_defense,
        } : null,
      } : null,
      battle,
    };
  }
}

/**
 * What a character conjures, as the story's scenes draw it: NULL for a kies warrior.
 * No mastery: Caspian isn't in the story yet, so in Story Mode his water is drawn
 * as anyone's water. His ice stays in regular battles.
 */
export function storyElement(ch: Pick<StoryCharacter, 'id' | 'class' | 'element'>): { element: string | null; mastery: Mastery | null } {
  return { element: elementForClass(ch.class, ch.element), mastery: null };
}
