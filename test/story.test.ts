import { beforeEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { freshDb, newCharacter } from "./d1";
import { getCharacterBattleStats } from "../workers/src/core/battle";
import { BASE_STATS, CHARACTER_CLASSES, type CharacterClass } from "../workers/src/core/classes";
import { ELEMENTS } from "../workers/src/core/elements";
import { getTotalStatPointsForLevel, getXpForLevel } from "../workers/src/core/leveling";
import { allocateStatement } from "../workers/src/core/stat-points";
import { statGainFromPoints } from "../workers/src/core/abilities";
import { resolveBattle } from "../workers/src/core/storm8-battle-engine";
import {
  PART_ONE_END_LEVEL, StoryError, abilityPointsBefore, bossStats, chapterXpBudget, loadStory, parseBoss, playMission, xpPerRun,
} from "../workers/src/core/story";

let sqlite: DatabaseSync, db: D1Database, id: string;
const char = () => sqlite.prepare("SELECT * FROM characters WHERE id = ?").get(id) as Record<string, number>;
const refill = () => sqlite.prepare("UPDATE characters SET current_energy = max_energy WHERE id = ?").run(id);
const set = (sql: string) => sqlite.exec(`UPDATE characters SET ${sql} WHERE id = '${id}'`);

beforeEach(() => {
  ({ sqlite, db } = freshDb());
  ({ id } = newCharacter(sqlite));
});

/** Spend whatever points are waiting, a third each into health, attack and defense. */
async function spend() {
  const c = char();
  const third = Math.floor(c.unspent_stat_points / 3);
  if (third) await allocateStatement(db, { id, class: String(c.class) }, { hp: third, atk: third, def: third, spd: 0 }).run();
}

/** Play from wherever this character is to the end of `last`, story only, and count the energy. */
async function playThrough(last: number, each?: (chapter: number) => void) {
  let energy = 0;
  const { chapters, missions } = await loadStory(db, id);
  for (const ch of chapters.filter((c) => c.chapter_number <= last)) {
    each?.(ch.chapter_number);
    for (const m of missions.filter((x) => x.chapter_number === ch.chapter_number)) {
      for (let done = false, tries = 0; !done; ) {
        if (++tries > 30) throw new Error(`stuck on ${m.name}: 30 tries and not mastered`);
        refill();
        await spend();
        const r = await playMission(db, id, m.id);
        energy += m.energy_cost;
        done = r.mission.mastered;
      }
    }
  }
  return energy;
}

describe("the story's XP budget", () => {
  it("takes a level-1 character to exactly level 64, reaching every gate as the chapter before it ends", async () => {
    const { chapters } = await loadStory(db, id);
    const energy = await playThrough(12, (n) => {
      expect(char().level, `level on reaching chapter ${n}`).toBe(chapters[n].unlock_level);
    });
    expect(char().xp).toBe(12_755);
    expect(char().xp).toBe(getXpForLevel(PART_ONE_END_LEVEL));
    expect(char().level).toBe(64);
    expect(energy).toBeGreaterThanOrEqual(1312); // more only if a fight was lost on the way
    // Every point the levels are worth was handed out.
    const spent = char().health_skill_points * 3;
    expect(spent + char().unspent_stat_points).toBe(getTotalStatPointsForLevel(64));
    // Twelve powers learned, twelve-slot cap or not.
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM character_abilities WHERE character_id = ?").get(id)).toEqual({ n: 12 });
  });

  it("adds up, chapter by chapter", async () => {
    const { chapters } = await loadStory(db, id);
    const budgets = chapters.map((c) => chapterXpBudget(chapters, c.chapter_number));
    expect(budgets).toEqual([146, 69, 102, 114, 203, 297, 438, 642, 944, 1066, 1887, 2773, 4074]);
    expect(budgets.reduce((a, b) => a + b)).toBe(12_755);
  });

  it("pays XP for every run on the way to mastery, and none after it", async () => {
    await playThrough(0);
    const { xp, unbanked_currency } = char();
    refill();
    const again = await playMission(db, id, "story-00-01");
    expect(again.xp_gained).toBe(0);
    expect(again.currency_gained).toBeGreaterThan(0);
    expect(char().xp).toBe(xp);
    expect(char().unbanked_currency).toBe(unbanked_currency + again.currency_gained);
    const { chapters, missions } = await loadStory(db, id);
    for (const m of missions) {
      const mine = missions.filter((x) => x.chapter_number === m.chapter_number);
      expect(xpPerRun(m, mine, chapterXpBudget(chapters, m.chapter_number)), m.name).toBeGreaterThan(0);
    }
  });
});

describe("playing", () => {
  it("costs energy, and refuses when there isn't enough", async () => {
    await playMission(db, id, "story-00-01");
    expect(char().current_energy).toBe(18);
    set("current_energy = 1");
    await expect(playMission(db, id, "story-00-01")).rejects.toThrow("takes 2 energy and you have 1");
    expect(char().current_energy).toBe(1);
  });

  it("opens chapters by level and by the one before, and scenes in order", async () => {
    await expect(playMission(db, id, "story-01-01")).rejects.toThrow("Finish Prologue first");
    await playThrough(0);
    await expect(playMission(db, id, "story-01-02")).rejects.toThrow("scene before this one");
    set("level = 5");
    await expect(playMission(db, id, "story-01-01")).rejects.toThrow("Opens at level 6");
    await expect(playMission(db, id, "nope")).rejects.toThrow(StoryError);
  });

  it("can't spend the same energy, or be paid for the same run, twice at once", async () => {
    set("current_energy = 2");
    const both = await Promise.allSettled([playMission(db, id, "story-00-01"), playMission(db, id, "story-00-01")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(char().current_energy).toBe(0);

    refill();
    await Promise.allSettled(Array.from({ length: 8 }, () => playMission(db, id, "story-00-01")));
    refill();
    await playThrough(0);
    expect(char().xp).toBe(146); // the Prologue's budget, however it was reached
  });

  it("the database itself refuses to go below zero energy", () => {
    expect(() => set("current_energy = -1")).toThrow("insufficient energy");
  });

  it("grants level achievements on the way up", async () => {
    await playThrough(4); // ends at 25
    const got = sqlite.prepare("SELECT a.name FROM character_achievements ca JOIN achievements a ON a.id = ca.achievement_id WHERE ca.character_id = ?").all(id);
    expect(got.map((r) => ({ ...r }))).toEqual([{ name: "Novice" }]);
  });
});

describe("fights", () => {
  const FIGHT = "story-03-02";
  beforeEach(async () => { await playThrough(2); refill(); await spend(); await playMission(db, id, "story-03-01"); refill(); });

  it("a loss costs its energy and nothing else, and pays nothing", async () => {
    set("atk = 1, def = 1, current_health = 5, last_health_regen = '2999-01-01T00:00:00Z'");
    sqlite.exec(`DELETE FROM character_abilities WHERE character_id = '${id}'`);
    const before = char();
    const r = await playMission(db, id, FIGHT);
    expect(r).toMatchObject({ won: false, xp_gained: 0, currency_gained: 0, level_up: null });
    expect(r.text).toContain("Breathe");
    expect(r.battle?.attacker.killed).toBe(true);
    const after = char();
    expect(after.current_energy).toBe(before.current_energy - 6);
    // Being at 0 health makes a character unattackable, so a story loss must never cause it.
    for (const k of ["current_health", "xp", "level", "unbanked_currency", "current_stamina"]) expect(after[k], k).toBe(before[k]);
    expect(sqlite.prepare("SELECT 1 FROM mission_completions WHERE character_id = ? AND mission_id = ?").get(id, FIGHT)).toBeUndefined();
  });

  it("one win masters it, without touching health", async () => {
    set("atk = 900000");
    const health = char().current_health;
    const r = await playMission(db, id, FIGHT);
    expect(r).toMatchObject({ won: true, mission: { runs: 1, mastered: true, newly_mastered: true } });
    expect(r.xp_gained).toBeGreaterThan(0);
    expect(char().current_health).toBe(health);
  });

  it("needs a character who is standing", async () => {
    set("current_health = 0, last_health_regen = '2999-01-01T00:00:00Z'");
    await expect(playMission(db, id, FIGHT)).rejects.toThrow("down");
  });

  it("every boss is beatable by every class and element on story progress alone, if points are spent", async () => {
    const { chapters, missions } = await loadStory(db, id);
    const bosses = missions.filter((m) => m.boss_json);
    expect(bosses).toHaveLength(8);
    let last = 0;
    for (const m of bosses) {
      const ch = chapters.find((c) => c.chapter_number === m.chapter_number)!;
      const held = abilityPointsBefore(chapters, ch.chapter_number);
      const boss = bossStats(ch.unlock_level, parseBoss(m.boss_json)!, held);
      expect(boss.max_health).toBeGreaterThanOrEqual(last); // each is at least as tough as the last
      last = boss.max_health;
      const learned = chapters.filter((c) => c.chapter_number < ch.chapter_number);
      const atkPts = learned.reduce((s, c) => s + c.ability_attack, 0), defPts = learned.reduce((s, c) => s + c.ability_defense, 0);
      const third = Math.floor(getTotalStatPointsForLevel(ch.unlock_level) / 3);
      for (const cls of CHARACTER_CLASSES as readonly CharacterClass[]) for (const element of ELEMENTS) {
        const base = BASE_STATS[cls], hp = base.hp + third * 100;
        const me = {
          ...boss, id: "me", char_class: cls, element: cls === "kies" ? null : element, speed: base.spd,
          attack: base.atk + statGainFromPoints(third + atkPts, base.atk), defense: base.def + statGainFromPoints(third + defPts, base.def),
          current_health: hp, max_health: hp,
        };
        let wins = 0;
        for (let i = 0; i < 100; i++) if (resolveBattle(me, boss, `${m.id}${cls}${element}${i}`).attacker_won) wins++;
        expect(wins, `${boss.id} ${m.name}: ${cls}/${element}`).toBeGreaterThanOrEqual(75);
      }
    }
  });
});

describe("story abilities", () => {
  const grant = (abilityId: string) => sqlite.prepare("INSERT INTO character_abilities (character_id, ability_id, quantity) VALUES (?, ?, 1)").run(id, abilityId);

  it("count in battle like any other ability", async () => {
    const before = (await getCharacterBattleStats(db, id))!;
    grant("story-weave"); // 120 attack points and 80 defense, at 10% of class base each
    const after = (await getCharacterBattleStats(db, id))!;
    expect(after.attack - before.attack).toBe(12_000);
    expect(after.defense - before.defense).toBe(4_000);
  });

  it("don't take one of the twelve slots", () => {
    const store = sqlite.prepare("SELECT id FROM abilities WHERE kind = 'equipment' LIMIT 13").all() as { id: string }[];
    store.slice(0, 12).forEach((a) => grant(a.id));
    expect(() => grant(store[12].id)).toThrow("ability slot limit");
    grant("story-weave");
  });
});

describe("the content", () => {
  it("has a mission for all 57 scenes, in order, that a character with no extra energy can afford", async () => {
    const { chapters, missions } = await loadStory(db, id);
    expect(missions).toHaveLength(57);
    expect(chapters.map((c) => missions.filter((m) => m.chapter_number === c.chapter_number).length)).toEqual([1, 4, 3, 3, 6, 5, 6, 4, 6, 4, 4, 4, 7]);
    for (const c of chapters) {
      const mine = missions.filter((m) => m.chapter_number === c.chapter_number);
      expect(mine.map((m) => m.scene_number)).toEqual(mine.map((_, i) => i + 1));
      expect(c.library_url).toMatch(/^https:\/\/library\.hwmnbn\.me\/whobshade\/lib\/books\/book-one\/[a-z-]+$/);
      expect(!!c.ability_id).toBe(c.chapter_number > 0);
    }
    for (const m of missions) expect(m.energy_cost, m.name).toBeLessThanOrEqual(20);
    // The last two chapters are where he puts the power down. No fights.
    expect(missions.filter((m) => m.chapter_number >= 11 && m.boss_json)).toEqual([]);
  });
});
