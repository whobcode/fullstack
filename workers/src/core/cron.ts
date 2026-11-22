import type { Bindings } from "../bindings";
import { checkForLevelUp } from "./leveling";
import { applyResourceRegeneration } from "./regen";
import { runBotAttacks, runBotHitlistClaims, runBotBounties } from "./bots";
import { syncHuesMembers } from "./hues-sync";
import { cullBotsForNewMembers } from "./bot-culls";
import { runAutopilot } from "./autopilot";

interface CharacterWithLedger {
    id: string;
    xp: number;
    level: number;
    created_at: string;
    last_updated: string | null;
    is_bot: number;
}

export async function handleScheduled(env: Bindings) {
    // First and on its own, so new 8hues members get their account (and
    // their character joins the XP/regen pass below) even if the rest fails.
    try {
        const { created, pending } = await syncHuesMembers(env);
        if (created || pending) console.log(`8hues sync: created ${created}, ${pending} still pending`);
    } catch (e) {
        console.error('8hues sync error:', e);
    }

    // Each new human account replaces one bot, weakest first.
    try {
        const culled = await cullBotsForNewMembers(env);
        if (culled) console.log(`Bot cull: removed ${culled} bots`);
    } catch (e) {
        console.error('Bot cull error:', e);
    }

    // Characters whose owner has not shown up yet spend their own points.
    try {
        const n = await runAutopilot(env);
        if (n) console.log(`Autopilot: spent points for ${n} characters`);
    } catch (e) {
        console.error('Autopilot error:', e);
    }

    console.log('Cron job started: Awarding offline XP');
    const db = env.DB;
    const now = new Date();

    try {
        // This query finds all characters and the timestamp of their last XP award.
        const charactersToUpdate = await db.prepare(`
            SELECT c.id, c.xp, c.level, c.created_at, u.is_bot, MAX(l.to_ts) as last_updated
            FROM characters c
            JOIN users u ON u.id = c.user_id
            LEFT JOIN offline_xp_ledger l ON c.id = l.character_id
            GROUP BY c.id
        `).all<CharacterWithLedger>();

        if (!charactersToUpdate.results) {
            console.log('No characters to update.');
            return;
        }

        const xpRatePerHour = parseInt(env.XP_RATE_PER_HOUR, 10);
        const dailyCap = parseInt(env.DAILY_XP_CAP, 10);

        for (const char of charactersToUpdate.results) {
            // Bots stay at their seeded level (no offline XP), but still regen below.
            if (char.is_bot) continue;

            const lastUpdated = char.last_updated ? new Date(char.last_updated) : new Date(char.created_at);
            const hoursPassed = Math.min((now.getTime() - lastUpdated.getTime()) / (1000 * 60 * 60), 24);

            if (hoursPassed <= 0) continue;

            const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
            const xpEarnedTodayResult = await db.prepare(
                'SELECT SUM(xp_awarded) as total FROM offline_xp_ledger WHERE character_id = ? AND created_at > ?'
            ).bind(char.id, twentyFourHoursAgo).first<{total: number | null}>();

            const xpEarnedToday = xpEarnedTodayResult?.total || 0;

            if (xpEarnedToday >= dailyCap) {
                continue; // Already at or over the daily cap
            }

            const potentialXp = Math.floor(hoursPassed * xpRatePerHour);
            const xpToAward = Math.min(potentialXp, dailyCap - xpEarnedToday);

            if (xpToAward > 0) {
                console.log(`Awarding ${xpToAward} XP to character ${char.id}`);
                const statements = [
                    db.prepare('UPDATE characters SET xp = xp + ? WHERE id = ?').bind(xpToAward, char.id),
                    db.prepare('INSERT INTO offline_xp_ledger (character_id, from_ts, to_ts, xp_awarded) VALUES (?, ?, ?, ?)')
                        .bind(char.id, lastUpdated.toISOString(), now.toISOString(), xpToAward)
                ];

                // Check for level up
                const newTotalXp = char.xp + xpToAward;
                const levelUpResult = checkForLevelUp(char.level, newTotalXp);
                if (levelUpResult) {
                    console.log(`Character ${char.id} leveled up to ${levelUpResult.newLevel}!`);
                    statements.push(
                        db.prepare('UPDATE characters SET level = ?, unspent_stat_points = unspent_stat_points + ? WHERE id = ?')
                            .bind(levelUpResult.newLevel, levelUpResult.pointsGained, char.id)
                    );
                }

                await db.batch(statements);
            }
        }

        // Tick health/stamina/energy regeneration for every character so it
        // advances even while players are offline.
        console.log('Cron job: regenerating resources');
        for (const char of charactersToUpdate.results) {
            await applyResourceRegeneration(db, char.id);
        }

        // Keep the world alive: bots attack on their own each tick.
        console.log('Cron job: running bot attacks');
        await runBotAttacks(env);
        // Bots work the hitlist too: they hunt open bounties and put new ones up
        // on players and bots alike, so it is not a board only humans touch.
        await runBotHitlistClaims(env);
        await runBotBounties(env);
    } catch (e) {
        console.error('Cron job error:', e);
    }
}
