import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { freshDb, newCharacter } from "./d1";
import { getXpForLevel } from "../workers/src/core/leveling";
import { awardOfflineXp, trimOfflineXpLedger } from "../workers/src/core/offline-xp";

const START = Date.parse("2026-12-20T00:00:00Z"), MINUTE = 60_000, HOUR = 60 * MINUTE;
const at = (ms: number) => new Date(START + ms);
const sqlTime = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

let sqlite: DatabaseSync, db: D1Database, id: string;
const char = (who = id) => sqlite.prepare("SELECT xp, level, unspent_stat_points AS points FROM characters WHERE id = ?").get(who) as { xp: number; level: number; points: number };
const ledger = () => sqlite.prepare("SELECT COUNT(*) AS rows, COALESCE(SUM(xp_awarded), 0) AS xp FROM offline_xp_ledger WHERE character_id = ?").get(id) as { rows: number; xp: number };
const pay = (ms: number, on = db) => awardOfflineXp(on, at(ms), 10, 240);
const add = (who: string, d: Date, xp = 2) => sqlite.prepare("INSERT INTO offline_xp_ledger (character_id, from_ts, to_ts, xp_awarded) VALUES (?, ?, ?, ?)").run(who, d.toISOString(), d.toISOString(), xp);

beforeEach(() => {
  ({ sqlite, db } = freshDb());
  sqlite.exec("DELETE FROM characters");
  ({ id } = newCharacter(sqlite, { created_at: sqlTime(at(0)), level: 50, xp: getXpForLevel(50) }));
});

describe("offline XP", () => {
  it("pays the full hourly rate, however often it runs", async () => {
    const xp = char().xp;
    for (let t = 15; t <= 24 * 60; t += 15) await pay(t * MINUTE);
    expect(char().xp - xp).toBe(240); // 10 an hour, in quarter hours worth 2.5 each
    expect(ledger().xp).toBe(240);
  });

  it("pays the same when most runs are missed, up to a day at once", async () => {
    const xp = char().xp;
    await pay(5 * HOUR);
    expect(char().xp - xp).toBe(50);
    await pay(5 * HOUR); // twice at the same moment pays once
    expect(char().xp - xp).toBe(50);
    await pay(100 * HOUR);
    expect(char().xp - xp).toBe(50 + 240);
  });

  it("never pays more than the daily cap", async () => {
    const xp = char().xp;
    for (let t = 1; t <= 72; t++) await awardOfflineXp(db, at(t * HOUR), 20, 240); // 480 a day due, 240 allowed
    expect(char().xp - xp).toBeLessThanOrEqual(3 * 240 + 20);
    expect(char().xp - xp).toBeGreaterThanOrEqual(3 * 240 - 20);
  });

  it("levels up, with the points", async () => {
    sqlite.prepare("UPDATE characters SET xp = ? WHERE id = ?").run(getXpForLevel(51) - 3, id);
    await pay(HOUR);
    expect(char()).toMatchObject({ level: 51, points: 5, xp: getXpForLevel(51) + 7 });
  });

  it("leaves bots alone", async () => {
    sqlite.exec("UPDATE users SET is_bot = 1");
    expect(await pay(5 * HOUR)).toBe(0);
    expect(ledger().rows).toBe(0);
  });

  it("doesn't undo a level gained while it was working, and pays that character next time", async () => {
    // Someone finishes a story chapter between the read and the write.
    const racing = { ...db, batch: async (s: D1PreparedStatement[]) => {
      sqlite.prepare("UPDATE characters SET level = 60, xp = ? WHERE id = ?").run(getXpForLevel(60), id);
      return db.batch(s);
    } } as D1Database;
    await pay(5 * HOUR, racing);
    expect(char()).toMatchObject({ level: 60, xp: getXpForLevel(60) });
    expect(ledger().rows).toBe(0);
    await pay(6 * HOUR);
    expect(char()).toMatchObject({ level: 60, xp: getXpForLevel(60) + 60 });
  });

  it("pays everyone when there are more than fit in one batch", async () => {
    const others = Array.from({ length: 60 }, () => newCharacter(sqlite, { created_at: sqlTime(at(0)) }).id);
    expect(await pay(2 * HOUR)).toBe(61);
    for (const o of others) expect(char(o).xp).toBe(20);
  });
});

describe("trimming the ledger", () => {
  it("drops what is too old to matter and keeps the rest", async () => {
    for (let h = 0; h < 100; h++) add(id, at(h * HOUR));
    expect(await trimOfflineXpLedger(db, at(100 * HOUR))).toBe(52);
    expect(ledger().rows).toBe(48);
    expect(await trimOfflineXpLedger(db, at(100 * HOUR))).toBe(0);
  });

  it("changes nothing about what anyone is paid", async () => {
    const run = async (trim: boolean) => {
      const one = freshDb();
      const c = newCharacter(one.sqlite, { created_at: sqlTime(at(0)), level: 50, xp: getXpForLevel(50) });
      for (const h of [1, 2, 3, 30, 31, 90, 91, 91.5, 200]) {
        if (trim) await trimOfflineXpLedger(one.db, at(h * HOUR));
        await awardOfflineXp(one.db, at(h * HOUR), 10, 240);
      }
      return (one.sqlite.prepare("SELECT xp FROM characters WHERE id = ?").get(c.id) as { xp: number }).xp;
    };
    expect(await run(true)).toBe(await run(false));
  });

  it("works through a big backlog in steps, and picks up where it left off", async () => {
    sqlite.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 210000)
      INSERT INTO offline_xp_ledger (character_id, from_ts, to_ts, xp_awarded) SELECT '${id}', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', 2 FROM n
    `);
    add(id, at(0));
    expect(await trimOfflineXpLedger(db, at(HOUR))).toBe(200_000);
    expect(await trimOfflineXpLedger(db, at(HOUR))).toBe(10_000);
    expect(ledger().rows).toBe(1);
  });
});

describe("the scheduled job", () => {
  it("carries on with the rest when paying XP fails", async () => {
    vi.resetModules();
    vi.doMock("../workers/src/core/bots", () => ({ runBotAttacks: vi.fn(), runBotHitlistClaims: vi.fn(), runBotBounties: vi.fn() }));
    vi.doMock("../workers/src/core/hues-sync", () => ({ syncHuesMembers: async () => ({ created: 0, pending: 0 }) }));
    vi.doMock("../workers/src/core/social-account", () => ({ matchNamesToSocial: async () => 0 }));
    vi.doMock("../workers/src/core/bot-culls", () => ({ cullBotsForNewMembers: async () => 0 }));
    vi.doMock("../workers/src/core/autopilot", () => ({ runAutopilot: async () => 0 }));
    vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { handleScheduled } = await import("../workers/src/core/cron");
    const bots = await import("../workers/src/core/bots");
    sqlite.prepare("UPDATE characters SET current_energy = 0, max_energy = 20, last_energy_regen = ? WHERE id = ?").run(new Date(Date.now() - HOUR).toISOString(), id);
    const broken = { ...db, prepare: (sql: string) => { if (sql.includes("AS last_paid")) throw new Error("D1 was reset"); return db.prepare(sql); } };
    await handleScheduled({ DB: broken, XP_RATE_PER_HOUR: "10", DAILY_XP_CAP: "240" } as never);
    expect(errors.mock.calls.map((c) => c[0])).toEqual(["Offline XP error:"]);
    expect(sqlite.prepare("SELECT current_energy AS e FROM characters WHERE id = ?").get(id)).toEqual({ e: 12 });
    expect(bots.runBotAttacks).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });
});
