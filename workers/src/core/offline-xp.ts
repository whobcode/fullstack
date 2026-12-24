/**
 * XP for time passing. Every character with a person behind it earns XP_RATE_PER_HOUR
 * whether or not they are playing, paid by the cron and capped at DAILY_XP_CAP a day.
 *
 * offline_xp_ledger records each payment. Only two things are ever read back: when a
 * character was last paid, and what it was paid in the last 24 hours. Every character
 * adds a row on every tick, so the ledger is trimmed as it goes. Left alone it reached
 * 750,000 rows, and reading it took longer than D1 allows, which stopped the whole job.
 */
import { checkForLevelUp } from './leveling';

const HOUR_MS = 60 * 60 * 1000;
/** Nobody is paid for more than this at once, so a row older than it says nothing. */
const MAX_HOURS = 24;
/** Twice what is read, to be safely past it. */
const KEEP_MS = 2 * MAX_HOURS * HOUR_MS;

const TRIM_ROWS = 5_000;
const TRIM_STEPS = 40;
/** Characters paid in one db.batch(). */
const PAY_AT_ONCE = 25;

/**
 * Drop ledger rows too old to matter, a few thousand at a time so that no single
 * statement is slow. Returns how many went. One tick clears up to TRIM_ROWS * TRIM_STEPS;
 * anything left goes on the next.
 *
 * Rows are added in time order, so the oldest have the lowest rowids and this never has
 * to look past the ones it is about to delete.
 */
export async function trimOfflineXpLedger(db: D1Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_MS).toISOString();
  let trimmed = 0;
  for (let step = 0; step < TRIM_STEPS; step++) {
    const { meta } = await db.prepare(`
      DELETE FROM offline_xp_ledger WHERE rowid IN (
        SELECT r FROM (SELECT rowid AS r, to_ts FROM offline_xp_ledger ORDER BY rowid LIMIT ?)
        WHERE to_ts < ?
      )
    `).bind(TRIM_ROWS, cutoff).run();
    const gone = meta.changes ?? 0;
    trimmed += gone;
    if (gone < TRIM_ROWS) break;
  }
  return trimmed;
}

type Earner = { id: string; xp: number; level: number; created_at: string; last_paid: string | null; paid_today: number };

/** Pay everyone what they are owed. Returns how many characters were paid. */
export async function awardOfflineXp(db: D1Database, now: Date, xpPerHour: number, dailyCap: number): Promise<number> {
  const dayAgo = new Date(now.getTime() - 24 * HOUR_MS).toISOString();
  // Bots stay at the level they were seeded with.
  const { results } = await db.prepare(`
    SELECT c.id, c.xp, c.level, c.created_at,
           (SELECT MAX(l.to_ts) FROM offline_xp_ledger l WHERE l.character_id = c.id) AS last_paid,
           (SELECT COALESCE(SUM(l.xp_awarded), 0) FROM offline_xp_ledger l WHERE l.character_id = c.id AND l.to_ts > ?) AS paid_today
    FROM characters c
    JOIN users u ON u.id = c.user_id
    WHERE COALESCE(u.is_bot, 0) = 0
  `).bind(dayAgo).all<Earner>();

  const payments: D1PreparedStatement[][] = [];
  for (const c of results) {
    const since = new Date(c.last_paid ?? c.created_at);
    const hours = Math.min((now.getTime() - since.getTime()) / HOUR_MS, MAX_HOURS);
    const owed = Math.floor(hours * xpPerHour);
    const xp = Math.min(owed, dailyCap - c.paid_today);
    if (!(xp > 0)) continue;
    // Paid up to the moment this XP covers, not up to now, or the part of a point left
    // over on every tick would be lost: 2.5 due each quarter hour would only ever pay 2.
    const capped = xp < owed || hours >= MAX_HOURS;
    const paidTo = capped ? now : new Date(since.getTime() + (xp / xpPerHour) * HOUR_MS);

    const levelUp = checkForLevelUp(c.level, c.xp + xp);
    // Both only happen if the character is still as it was read. Someone who earned XP
    // or levelled in the meantime would otherwise be put back to the level worked out
    // here. They are skipped instead, and paid for the whole gap on the next tick.
    payments.push([
      db.prepare(`
        INSERT INTO offline_xp_ledger (character_id, from_ts, to_ts, xp_awarded)
        SELECT id, ?, ?, ? FROM characters WHERE id = ? AND xp = ? AND level = ?
      `).bind(since.toISOString(), paidTo.toISOString(), xp, c.id, c.xp, c.level),
      db.prepare(`
        UPDATE characters SET xp = xp + ?, level = ?, unspent_stat_points = unspent_stat_points + ?
        WHERE id = ? AND xp = ? AND level = ?
      `).bind(xp, levelUp?.newLevel ?? c.level, levelUp?.pointsGained ?? 0, c.id, c.xp, c.level),
    ]);
  }
  for (let i = 0; i < payments.length; i += PAY_AT_ONCE) {
    await db.batch(payments.slice(i, i + PAY_AT_ONCE).flat());
  }
  return payments.length;
}
