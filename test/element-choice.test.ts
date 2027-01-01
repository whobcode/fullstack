import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asD1, freshDb, newCharacter } from "./d1";
import { ELEMENTS } from "../workers/src/core/elements";
import { ElementChoiceError, pendingChoices, settleChoice } from "../workers/src/core/element-choice";
import { getTotalStatPointsForLevel } from "../workers/src/core/leveling";
import { DatabaseSync } from "node:sqlite";

const migration = readFileSync(new URL("../migrations/0043_element_choices.sql", import.meta.url), "utf8");

/** A database as it stood when elements arrived: players who had finished first access with no element. */
function before() {
  const { sqlite, db } = freshDb();
  sqlite.exec("DELETE FROM element_choices");
  const old = newCharacter(sqlite, { element: null, class: "dragon", level: 50, xp: 5000, atk: 2000, unspent_stat_points: 3 });
  const kies = newCharacter(sqlite, { element: null, class: "kies" });
  const chose = newCharacter(sqlite, { element: "earth" });
  const fresh = newCharacter(sqlite, { element: null, class: null, first_game_access_completed: 0 });
  const bot = newCharacter(sqlite, { element: null });
  sqlite.prepare("UPDATE users SET is_bot = 1 WHERE id = ?").run(bot.userId);
  sqlite.exec(migration);
  return { sqlite, db, old, kies, chose, fresh, bot };
}
const row = (sqlite: DatabaseSync, id: string) => sqlite.prepare("SELECT * FROM characters WHERE id = ?").get(id) as Record<string, any>;

describe("older players' elements", () => {
  it("gives every older player's character a random element to carry, and asks them to choose", async () => {
    const { sqlite, db, old, kies, chose, fresh, bot } = before();
    expect(ELEMENTS).toContain(row(sqlite, old.id).element);
    expect(await pendingChoices(db, old.userId)).toHaveLength(1);
    // A kies gets the choice of class, but never an element.
    expect(row(sqlite, kies.id).element).toBeNull();
    expect(await pendingChoices(db, kies.userId)).toHaveLength(1);
    // Someone who already chose, someone who hasn't started and the bots are left alone.
    expect(row(sqlite, chose.id).element).toBe("earth");
    expect(await pendingChoices(db, chose.userId)).toHaveLength(0);
    expect(row(sqlite, fresh.id).element).toBeNull();
    expect(await pendingChoices(db, fresh.userId)).toHaveLength(0);
    expect(await pendingChoices(db, bot.userId)).toHaveLength(0);
  });

  it("reads as nobody waiting before the migration has run", async () => {
    const { sqlite } = freshDb();
    sqlite.exec("DROP TABLE element_choices");
    const { userId } = newCharacter(sqlite);
    expect(await pendingChoices(asD1(sqlite), userId)).toEqual([]);
  });

  it("keeping the class changes only the element: nothing refunded, nothing lost", async () => {
    const { sqlite, db, old } = before();
    const was = row(sqlite, old.id);
    const out = await settleChoice(db, old.userId, old.id, { class: "dragon", element: "ice" });
    expect(out.respecced).toBe(false);
    const now = row(sqlite, old.id);
    expect(now.element).toBe("ice");
    for (const k of ["class", "level", "xp", "atk", "def", "hp", "unspent_stat_points"]) expect(now[k]).toBe(was[k]);
    expect(await pendingChoices(db, old.userId)).toHaveLength(0);
  });

  it("changing class keeps level, XP and abilities, and gives every stat point back", async () => {
    const { sqlite, db, old } = before();
    sqlite.prepare("INSERT INTO character_abilities (character_id, ability_id, quantity) SELECT ?, id, 2 FROM abilities LIMIT 1").run(old.id);
    const abilities = () => (sqlite.prepare("SELECT COUNT(*) AS n FROM character_abilities WHERE character_id = ?").get(old.id) as { n: number }).n;
    const had = abilities();
    const out = await settleChoice(db, old.userId, old.id, { class: "phoenix", element: "fire" });
    expect(out.respecced).toBe(true);
    const now = row(sqlite, old.id);
    expect(now).toMatchObject({ class: "phoenix", element: "fire", level: 50, xp: 5000, unspent_stat_points: getTotalStatPointsForLevel(50) });
    expect(abilities()).toBe(had);
  });

  it("asks once, then never again", async () => {
    const { db, old } = before();
    await settleChoice(db, old.userId, old.id, { class: "dragon", element: "air" });
    await expect(settleChoice(db, old.userId, old.id, { class: "dragon", element: "fire" })).rejects.toThrow(ElementChoiceError);
  });

  it("only lets the owner choose, and keeps kies without an element", async () => {
    const { db, old, kies } = before();
    await expect(settleChoice(db, kies.userId, old.id, { class: "dragon", element: "fire" })).rejects.toThrow("nothing waiting");
    await expect(settleChoice(db, kies.userId, kies.id, { class: "kies", element: "fire" })).rejects.toThrow("conjures nothing");
    await expect(settleChoice(db, old.userId, old.id, { class: "dragon", element: null })).rejects.toThrow("Choose one element");
    await expect(settleChoice(db, old.userId, old.id, { class: "wizard", element: "fire" })).rejects.toThrow("Choose a class");
    const out = await settleChoice(db, kies.userId, kies.id, { class: "kies", element: null });
    expect(out.element).toBeNull();
  });
});
