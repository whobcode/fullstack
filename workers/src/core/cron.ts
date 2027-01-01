import type { Bindings } from "../bindings";
import { applyResourceRegeneration } from "./regen";
import { runBotAttacks, runBotHitlistClaims, runBotBounties } from "./bots";
import { syncHuesMembers } from "./hues-sync";
import { matchNamesToSocial } from "./social-account";
import { cullBotsForNewMembers } from "./bot-culls";
import { runAutopilot } from "./autopilot";
import { settleSlotPayments } from "./slot-payments";
import { awardOfflineXp, trimOfflineXpLedger } from "./offline-xp";

export async function handleScheduled(env: Bindings) {
    // First and on its own, so new 8hues members get their account (and
    // their character joins the XP/regen pass below) even if the rest fails.
    try {
        const { created, pending } = await syncHuesMembers(env);
        if (created || pending) console.log(`8hues sync: created ${created}, ${pending} still pending`);
    } catch (e) {
        console.error('8hues sync error:', e);
    }

    // Usernames belong to the social side: anyone whose name differs there gets that one.
    try {
        const renamed = await matchNamesToSocial(env);
        if (renamed) console.log(`Names: brought ${renamed} into line with the social side`);
    } catch (e) {
        console.error('Name match error:', e);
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

    // Slots opened on a card hold whose charge never got an answer.
    try {
        const settled = await settleSlotPayments(env);
        if (settled) console.log(`Slot payments: settled ${settled}`);
    } catch (e) {
        console.error('Slot payment error:', e);
    }

    const db = env.DB;
    const now = new Date();

    // Each step below stands alone: one failing must not stop the rest.
    try {
        const trimmed = await trimOfflineXpLedger(db, now);
        if (trimmed) console.log(`Offline XP: trimmed ${trimmed} old ledger rows`);
    } catch (e) {
        console.error('Offline XP trim error:', e);
    }

    try {
        const paid = await awardOfflineXp(db, now, parseInt(env.XP_RATE_PER_HOUR, 10), parseInt(env.DAILY_XP_CAP, 10));
        console.log(`Offline XP: paid ${paid} characters`);
    } catch (e) {
        console.error('Offline XP error:', e);
    }

    // Tick health/stamina/energy regeneration for every character so it
    // advances even while players are offline.
    try {
        const { results } = await db.prepare('SELECT id FROM characters').all<{ id: string }>();
        for (const { id } of results) await applyResourceRegeneration(db, id);
        console.log(`Cron job: regenerated ${results.length} characters`);
    } catch (e) {
        console.error('Regeneration error:', e);
    }

    // Keep the world alive: bots attack on their own each tick.
    try {
        console.log('Cron job: running bot attacks');
        await runBotAttacks(env);
        // Bots work the hitlist too: they hunt open bounties and put new ones up
        // on players and bots alike, so it is not a board only humans touch.
        await runBotHitlistClaims(env);
        await runBotBounties(env);
    } catch (e) {
        console.error('Bot activity error:', e);
    }
}
