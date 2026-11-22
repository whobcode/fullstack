import type { MiddlewareHandler } from "hono";
import type { Bindings } from "../bindings";
import type { AuthenticatedUser } from "../api/middleware/auth";
import { allocateStatement, type StatPoints } from "./stat-points";

// Characters created on someone's behalf (the 8hues sync) play themselves
// until their owner shows up: offline XP already accrues for every human
// character, and this spends the stat points it earns so the character can
// hold its own in fights. The owner can rebuild it later (see
// /character/rebuild), so nothing spent here is locked in.

const STATS: (keyof StatPoints)[] = ['hp', 'atk', 'def', 'spd'];

// A stable build per character, read from its id: each one leans its own way
// (a glass cannon, a tank, ...) rather than every autopilot spreading evenly.
function buildWeights(characterId: string): number[] {
    let h = 2166136261;
    for (let i = 0; i < characterId.length; i++) h = Math.imul(h ^ characterId.charCodeAt(i), 16777619) >>> 0;
    return STATS.map((_, i) => 1 + ((h >>> (i * 8)) & 0xff) % 10);
}

function randomSpend(characterId: string, points: number): StatPoints {
    const w = buildWeights(characterId);
    const sum = w.reduce((a, b) => a + b, 0);
    const out: StatPoints = { hp: 0, atk: 0, def: 0, spd: 0 };
    for (let p = 0; p < points; p++) {
        let r = Math.random() * sum;
        let i = 0;
        while (r >= w[i]) r -= w[i++];
        out[STATS[i]] += 1;
    }
    return out;
}

export async function runAutopilot(env: Bindings): Promise<number> {
    const db = env.DB;
    const chars = await db.prepare(
        'SELECT id, class, unspent_stat_points FROM characters WHERE autopilot = 1 AND unspent_stat_points > 0'
    ).all<{ id: string; class: string; unspent_stat_points: number }>();

    if (!chars.results.length) return 0;
    await db.batch(chars.results.map(ch => allocateStatement(db, ch, randomSpend(ch.id, ch.unspent_stat_points))));
    return chars.results.length;
}

// The first time the owner uses the game, the character is theirs again.
// Runs on every game request, so it is a single indexed no-op UPDATE once
// cleared, and done after the response so it adds no latency.
export const endAutopilot: MiddlewareHandler<{ Bindings: Bindings; Variables: { user: AuthenticatedUser } }> = async (c, next) => {
    await next();
    const user = c.get('user');
    if (!user) return;
    c.executionCtx.waitUntil(
        c.env.DB.prepare('UPDATE characters SET autopilot = 0 WHERE user_id = ? AND autopilot = 1')
            .bind(user.id).run()
            .catch((e: unknown) => console.error('endAutopilot error:', e))
    );
};
