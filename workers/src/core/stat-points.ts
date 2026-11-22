import { BASE_STATS, type CharacterClass } from './classes';
import { getTotalStatPointsForLevel } from './leveling';
import { STAMINA_BONUS_SUBQUERY, statGainFromPoints } from './abilities';

// Spending and refunding stat points, shared by the character sheet's
// endpoints and by autopilot so a point is worth the same however it is spent.

export interface StatPoints { hp: number; atk: number; def: number; spd: number; }

// Per-point gains:
//   HP  = +100 each
//   SPD = +2 each
//   ATK/DEF = PCT_PER_STAT_POINT of the class BASE stat each
const HP_PER_POINT = 100;
const SPD_PER_POINT = 2;

export function allocateStatement(db: D1Database, ch: { id: string; class: string }, pts: StatPoints) {
    const base = BASE_STATS[ch.class as CharacterClass] ?? BASE_STATS.phoenix;
    const total = pts.hp + pts.atk + pts.def + pts.spd;
    const hpGain = pts.hp * HP_PER_POINT;
    // PCT_PER_STAT_POINT of the class base per point (raised from 1% to 10%),
    // the same rate ability attack/defence converts at, so a point bought with
    // currency and a point earned by levelling are worth the same.
    const atkGain = statGainFromPoints(pts.atk, base.atk);
    const defGain = statGainFromPoints(pts.def, base.def);
    return db.prepare(`
        UPDATE characters
        SET
            hp = hp + ?,
            atk = atk + ?,
            def = def + ?,
            spd = spd + ?,
            -- Recorded as points too: the pool has to be recomputable, because
            -- the max-level bonus changes it when another character hits 300.
            health_skill_points = health_skill_points + ?,
            max_health = max_health + ?,
            current_health = current_health + ?,
            unspent_stat_points = unspent_stat_points - ?
        WHERE id = ? AND unspent_stat_points >= ?
    `).bind(
        hpGain,
        atkGain,
        defGain,
        pts.spd * SPD_PER_POINT,
        pts.hp,   // health_skill_points: the count, not the gain
        hpGain,
        hpGain,
        total,
        ch.id,
        total
    );
}

// Respec: reset the character to its class base stats and return the full
// lifetime point budget for its level as unspent points. Level and XP stay.
export function respecStatement(db: D1Database, ch: { id: string; class: string; level: number }) {
    const base = BASE_STATS[ch.class as CharacterClass] ?? BASE_STATS.phoenix;
    const budget = getTotalStatPointsForLevel(ch.level);
    return {
        budget,
        stmt: db.prepare(`
            UPDATE characters
            SET
                class = ?,
                hp = ?, atk = ?, def = ?, mp = ?, spd = ?,
                attack_skill_points = 0, defense_skill_points = 0, health_skill_points = 0,
                energy_skill_points = 0, stamina_skill_points = 0,
                max_health = ?, current_health = ?,
                max_energy = 20, current_energy = 20,
                -- Respec refunds stat points; it must not confiscate bought
                -- abilities, so the Stamina Stone bonus is added back.
                max_stamina = 5 + ${STAMINA_BONUS_SUBQUERY},
                current_stamina = 5 + ${STAMINA_BONUS_SUBQUERY},
                unspent_stat_points = ?
            WHERE id = ?
        `).bind(
            ch.class,
            base.hp, base.atk, base.def, base.mp, base.spd,
            base.hp, base.hp,
            budget,
            ch.id
        ),
    };
}
