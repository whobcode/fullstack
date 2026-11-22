import type { Bindings } from "../bindings";

// Every new human account makes room for itself by removing one bot, weakest
// first. A member "owes" a bot until bot_culls has a row for them; accounts
// from before culling were given a NULL-bot row by migration 0033.

// Bots at or above this level are the endgame and are never removed.
const PROTECTED_BOT_LEVEL = 250;
const MAX_PER_TICK = 50;

export async function cullBotsForNewMembers(env: Bindings): Promise<number> {
    const db = env.DB;
    const members = await db.prepare(`
        SELECT u.id FROM users u
        LEFT JOIN bot_culls b ON b.member_user_id = u.id
        WHERE coalesce(u.is_bot, 0) = 0 AND b.member_user_id IS NULL
        ORDER BY u.created_at
        LIMIT ?
    `).bind(MAX_PER_TICK).all<{ id: string }>();

    let culled = 0;
    for (const m of members.results) {
        // Weakest = lowest level, then lowest combined stats among equals.
        const bot = await db.prepare(`
            SELECT u.id, c.gamertag, c.level FROM users u
            JOIN characters c ON c.user_id = u.id
            WHERE u.is_bot = 1
            GROUP BY u.id
            HAVING max(c.level) < ?
            ORDER BY max(c.level), sum(c.hp + c.atk + c.def + c.spd)
            LIMIT 1
        `).bind(PROTECTED_BOT_LEVEL).first<{ id: string; gamertag: string; level: number }>();

        if (!bot) {
            // Only protected bots left. Members stay owed, so a future
            // lower-level bot would still be replaced.
            console.log('Bot cull: no bots left under level', PROTECTED_BOT_LEVEL);
            break;
        }

        // Deleting the user cascades to the character and everything that
        // references it (battles, feed, hitlist, bank, ...).
        await db.batch([
            db.prepare('INSERT INTO bot_culls (member_user_id, bot_user_id, bot_gamertag, bot_level) VALUES (?, ?, ?, ?)')
                .bind(m.id, bot.id, bot.gamertag, bot.level),
            db.prepare('DELETE FROM users WHERE id = ? AND is_bot = 1').bind(bot.id),
        ]);
        culled += 1;
        console.log(`Bot cull: removed ${bot.gamertag} (Lv.${bot.level}) for member ${m.id}`);
    }
    return culled;
}
