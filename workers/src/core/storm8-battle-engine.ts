/**
 * Storm8-Inspired Battle Engine
 *
 * Implements the probabilistic multi-factor battle system from Vampires Live / Zombies Live
 *
 * Key mechanics:
 * - Stat scaling: Attack/Defense contribution = skill_points × player_level
 * - Equipment multiplied across usable clan members (5 × level)
 * - Probabilistic outcomes with variance (higher stats = better odds, not guaranteed)
 * - Health threshold protection (26 HP for normal attacks, lifted for hitlist)
 * - Currency stealing from unbanked funds
 */

import { elementMultiplier, type Element } from './elements';

export type CharacterBattleStats = {
  id: string;
  level: number;
  char_class: string; // phoenix | dphoenix | dragon | ddragon | kies

  // The one element this character conjures. NULL for a kies warrior, who
  // conjures nothing, and NULL for anyone who has not chosen yet.
  element: Element | null;

  // Core character stats (from the character sheet: atk / def / spd).
  attack: number;
  defense: number;
  speed: number;

  // Skill points (scaling multiplier)
  attack_skill_points: number;
  defense_skill_points: number;
  health_skill_points: number;

  // Current resources
  current_health: number;
  max_health: number;
  current_stamina: number;

  // Equipment power (will be multiplied by usable clan members)
  equipment_attack: number;
  equipment_defense: number;

  // Usable clan members (5 × level)
  usable_clan_members: number;

  // Economy. Only held currency matters here — banked currency is safe from
  // theft and lives in bank_accounts, not on the character.
  unbanked_currency: number;
};

export type BattleResult = {
  attacker_won: boolean;
  damage_dealt: number;          // Damage the attacker dealt to the defender
  damage_to_attacker: number;    // Counterattack damage the defender dealt back
  currency_stolen: number;
  defender_health_after: number;
  attacker_health_after: number;
  defender_killed: boolean;
  attacker_killed: boolean;      // The attacker can die to the counterattack
  first_striker: 'attacker' | 'defender'; // Decided by speed (initiative)
  attacker_hits: number;         // How many times the attacker struck (speed → multi-hit)
  defender_hits: number;         // How many times the defender struck back
  // For the battle animation: the size of one hit from each side (every hit in a
  // chain is the same size; the last may overkill), whether the faster fighter's
  // chain ended on a missed extra-hit roll, and each side's element multiplier.
  attacker_hit_damage: number;
  defender_hit_damage: number;
  extra_hit_missed: boolean;
  attacker_element_multiplier: number;
  defender_element_multiplier: number;
  variance_applied: number; // For debugging/display
  attacker_effective_power: number;
  defender_effective_power: number;
};

export type BattleConfig = {
  variance_percentage: number; // Default: 15 (means ±15%)
  health_protection_threshold: number; // Default: 26
  currency_steal_percentage: number; // Default: 10 (10% of unbanked)
};

const DEFAULT_CONFIG: BattleConfig = {
  variance_percentage: 15,
  // No low-health "escape" — every hit lands so health visibly ticks down to 0.
  health_protection_threshold: 0,
  currency_steal_percentage: 10,
};

// Damage with mitigation: defense reduces damage but never blocks it entirely,
// so a landed attack always chips at least some health (you can see HP drop).
function computeHit(attackValue: number, defenseValue: number): number {
  if (attackValue <= 0) return 0;
  return Math.max(1, Math.round((attackValue * attackValue) / (attackValue + defenseValue + 1)));
}

/**
 * Calculate total attack power using Storm8 formula:
 * Total Attack = (equipment_attack × usable_clan_members) + (attack_skill_points × level)
 */
// Dragon classes are bruisers: they convert their defensive/mobility stats into
// offense, so their damage scales off DEF + SPD on top of raw ATK.
function classAttackBonus(stats: CharacterBattleStats): number {
  if (stats.char_class === 'dragon' || stats.char_class === 'ddragon') {
    return (stats.defense || 0) + (stats.speed || 0);
  }
  return 0;
}

export function calculateAttackPower(stats: CharacterBattleStats): number {
  // Equipment is wielded by you plus your clan; solo players still get it once.
  const equipmentPower = stats.equipment_attack * Math.max(1, stats.usable_clan_members);
  const skillPower = stats.attack_skill_points * stats.level;
  // The character's ATK stat contributes directly to attack power, plus any
  // class-specific bonus (dragons gain from DEF + SPD).
  return equipmentPower + skillPower + (stats.attack || 0) + classAttackBonus(stats);
}

/**
 * Calculate total defense power using Storm8 formula:
 * Total Defense = (equipment_defense × usable_clan_members) + (defense_skill_points × level)
 */
export function calculateDefensePower(stats: CharacterBattleStats): number {
  // Equipment is wielded by you plus your clan; solo players still get it once.
  const equipmentPower = stats.equipment_defense * Math.max(1, stats.usable_clan_members);
  const skillPower = stats.defense_skill_points * stats.level;
  // The character's DEF stat contributes directly to defense power.
  return equipmentPower + skillPower + (stats.defense || 0);
}

/**
 * Advanced deterministic PRNG using multiple hash chains
 * Combines MurmurHash3, xorshift128+, and chaos factors for near-impossible reverse engineering
 *
 * The algorithm:
 * 1. Seeds multiple hash chains with battle metadata
 * 2. Applies stat-based perturbations (making identical stats produce same results)
 * 3. Uses multiple mixing functions to obscure the relationship
 * 4. Generates numbers that appear probabilistic but are fully deterministic
 */
function seededRandom(seed: string): () => number {
  // Initialize multiple hash states using different primes
  let h1 = 0x9e3779b9; // Golden ratio prime
  let h2 = 0x85ebca6b; // Another large prime
  let h3 = 0xc2b2ae35; // Third independent prime

  // Seed initialization with chaos mixing
  for (let i = 0; i < seed.length; i++) {
    const char = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ char, 0x85ebca77);
    h2 = Math.imul(h2 ^ (char << 8), 0xc2b2ae3d);
    h3 = Math.imul(h3 ^ (char >> 4), 0x27d4eb2f);

    // Cross-contaminate states
    h1 ^= h2 >>> 13;
    h2 ^= h3 >>> 17;
    h3 ^= h1 >>> 11;
  }

  // Final avalanche mixing
  h1 = Math.imul(h1 ^ h1 >>> 16, 0x85ebca6b);
  h2 = Math.imul(h2 ^ h2 >>> 16, 0xc2b2ae35);
  h3 = Math.imul(h3 ^ h3 >>> 16, 0x9e3779b9);

  // Generator state (xorshift128+ style with triple state)
  let state0 = h1 >>> 0;
  let state1 = h2 >>> 0;
  let state2 = h3 >>> 0;

  return () => {
    // Triple xorshift with mixed rotation amounts
    let s0 = state0;
    let s1 = state1;
    let s2 = state2;

    // First transform
    s1 ^= s1 << 23;
    s1 ^= s1 >>> 17;
    s1 ^= s0;
    s1 ^= s0 >>> 26;

    // Second transform with different shifts
    s2 ^= s2 << 19;
    s2 ^= s2 >>> 11;
    s2 ^= s1;
    s2 ^= s1 >>> 13;

    // Third transform mixing back
    s0 ^= s0 << 17;
    s0 ^= s0 >>> 21;
    s0 ^= s2;
    s0 ^= s2 >>> 7;

    // Update states
    state0 = s1 >>> 0;
    state1 = s2 >>> 0;
    state2 = s0 >>> 0;

    // Combine all three states with non-linear mixing
    const result = (s0 + s1 + s2) >>> 0;
    const mixed = Math.imul(result ^ (result >>> 16), 0x45d9f3b);
    const final = Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b);

    return (final >>> 0) / 4294967296;
  };
}

/**
 * Apply variance to a power value
 * Storm8 used randomness so higher stats improved odds but didn't guarantee victory
 */
function applyVariance(
  basePower: number,
  variancePercent: number,
  random: () => number
): { value: number; variance: number } {
  const varianceRange = basePower * (variancePercent / 100);
  const variance = (random() * 2 - 1) * varianceRange; // Random between -range and +range
  return {
    value: Math.max(0, basePower + variance),
    variance: variance,
  };
}

/**
 * Calculate currency stolen based on damage differential
 * Higher damage = more currency stolen
 */
function calculateCurrencyStolen(
  damageDealt: number,
  defenderUnbanked: number,
  stealPercentage: number
): number {
  if (damageDealt <= 0) return 0;

  // Base steal is a percentage of unbanked funds
  const baseSteal = Math.floor(defenderUnbanked * (stealPercentage / 100));

  // Bonus scaling: higher damage = slightly higher steal
  // Cap at 50% of unbanked to prevent total wipeout
  const damageMultiplier = Math.min(1.5, 1 + (damageDealt / 1000));
  const totalSteal = Math.floor(baseSteal * damageMultiplier);

  return Math.min(totalSteal, Math.floor(defenderUnbanked * 0.5));
}

/**
 * Main battle resolution function.
 *
 * Speed decides initiative: the faster combatant strikes first. If the first
 * strike is lethal, the slower one dies before they can hit back. Otherwise the
 * other side lands a counterattack — so a faster, harder-hitting opponent can
 * kill you when you attack them.
 *
 * @param attacker - Attacker's battle stats
 * @param defender - Defender's battle stats
 * @param seed - Random seed for deterministic results
 * @param config - Battle configuration (optional)
 * @param isHitlistBattle - If true, ignores health protection threshold
 * @param allowCounter - If false, the defender does not strike back (ambush/hitlist)
 * @returns Battle result
 */
export function resolveBattle(
  attacker: CharacterBattleStats,
  defender: CharacterBattleStats,
  seed: string,
  config: Partial<BattleConfig> = {},
  isHitlistBattle: boolean = false,
  allowCounter: boolean = true
): BattleResult {
  const finalConfig = { ...DEFAULT_CONFIG, ...config };
  const random = seededRandom(seed);

  // Each side's effective powers (with variance).
  const attackerAtk = applyVariance(calculateAttackPower(attacker), finalConfig.variance_percentage, random);
  const defenderDef = applyVariance(calculateDefensePower(defender), finalConfig.variance_percentage, random);
  const defenderAtk = applyVariance(calculateAttackPower(defender), finalConfig.variance_percentage, random);
  const attackerDef = applyVariance(calculateDefensePower(attacker), finalConfig.variance_percentage, random);

  // Potential damage each would deal to the other (mitigation, never 0 if you hit).
  //
  // The element multiplier lands on the finished hit, not on attack power: this
  // engine mitigates with atk² / (atk + def + 1), so scaling the input would turn
  // a 2× advantage into 2.4×–3.8× depending on the target's defense.
  //
  // It is computed twice, with attacker and defender swapped. The counterattack is
  // the defender swinging back, so it runs off THEIR element against the
  // attacker's — threading one multiplier through both would hand the attacker's
  // advantage to the blow being aimed at them.
  const attackerAdvantage = elementMultiplier(attacker, defender);
  const defenderAdvantage = elementMultiplier(defender, attacker);
  const attackerHit = Math.round(computeHit(attackerAtk.value, defenderDef.value) * attackerAdvantage);
  const counterHit = allowCounter ? Math.round(computeHit(defenderAtk.value, attackerDef.value) * defenderAdvantage) : 0;

  const baseResult = {
    attacker_hit_damage: attackerHit,
    defender_hit_damage: counterHit,
    attacker_element_multiplier: attackerAdvantage,
    defender_element_multiplier: allowCounter ? defenderAdvantage : 1,
    variance_applied: attackerAtk.variance,
    attacker_effective_power: attackerAtk.value,
    defender_effective_power: defenderDef.value,
  };

  // Defender protection (normal battles only): low-health defenders escape.
  const defenderProtected = !isHitlistBattle &&
                           defender.current_health <= finalConfig.health_protection_threshold &&
                           defender.current_health > 0;

  if (defenderProtected) {
    return {
      attacker_won: false,
      damage_dealt: 0,
      damage_to_attacker: 0,
      currency_stolen: 0,
      defender_health_after: defender.current_health,
      attacker_health_after: attacker.current_health,
      defender_killed: false,
      attacker_killed: false,
      first_striker: 'attacker',
      attacker_hits: 0,
      defender_hits: 0,
      extra_hit_missed: false,
      ...baseResult,
    };
  }

  // Speed decides initiative, and the size of the lead sets the odds of striking
  // again before the slower fighter's turn. The first hit always lands; each extra
  // one (up to MAX_HITS in all) lands with chance 1 - slower / faster, and the
  // chain stops at the first miss. Twice as fast: 50% for a 2nd hit, ~6% for all
  // five. Equal speed: one hit each. The slower fighter gets a single retaliation
  // if still standing. Rolls come from the battle's seed, so a battle replays.
  const aSpd = attacker.speed || 0;
  const dSpd = defender.speed || 0;
  const attackerFirst = aSpd >= dSpd;
  const MAX_HITS = 5;
  // Set when a real extra-hit roll (chance above zero) fails, so the arena can
  // show the chain breaking. Reading the flag uses no randomness, so battles
  // replay exactly as before.
  let extraHitMissed = false;
  const multiHits = (fast: number, slow: number) => {
    const chance = fast > 0 ? Math.max(0, 1 - Math.max(1, slow) / fast) : 0;
    let hits = 1;
    while (hits < MAX_HITS && random() < chance) hits++;
    if (hits < MAX_HITS && chance > 0) extraHitMissed = true;
    return hits;
  };

  const attackerHitCount = attackerFirst ? multiHits(aSpd, dSpd) : 1;
  const defenderHitCount = !allowCounter ? 0 : (attackerFirst ? 1 : multiHits(dSpd, aSpd));

  let attackerHealthAfter = attacker.current_health;
  let defenderHealthAfter = defender.current_health;
  let attackerKilled = false;
  let defenderKilled = false;
  let attackerHitsLanded = 0;
  let defenderHitsLanded = 0;

  const attackerStrike = () => {
    defenderHealthAfter = Math.max(0, defenderHealthAfter - attackerHit * attackerHitCount);
    attackerHitsLanded = attackerHitCount;
    defenderKilled = defenderHealthAfter === 0;
  };
  const defenderStrike = () => {
    attackerHealthAfter = Math.max(0, attackerHealthAfter - counterHit * defenderHitCount);
    defenderHitsLanded = defenderHitCount;
    attackerKilled = attackerHealthAfter === 0;
  };

  // The faster fighter unloads all their hits first; the slower only retaliates
  // if they survive.
  if (attackerFirst) {
    attackerStrike();
    if (!defenderKilled && defenderHitCount > 0) defenderStrike();
  } else {
    if (defenderHitCount > 0) defenderStrike();
    if (!attackerKilled) attackerStrike();
  }

  const damageDealt = defender.current_health - defenderHealthAfter;
  const damageToAttacker = attacker.current_health - attackerHealthAfter;

  // The attacker wins if they kill the defender, or (both survive) out-damage them.
  const attackerWon = defenderKilled || (!attackerKilled && damageDealt > damageToAttacker);

  const currencyStolen = (defenderKilled || (attackerWon && damageDealt > 0))
    ? calculateCurrencyStolen(damageDealt, defender.unbanked_currency, finalConfig.currency_steal_percentage)
    : 0;

  return {
    attacker_won: attackerWon,
    damage_dealt: damageDealt,
    damage_to_attacker: damageToAttacker,
    currency_stolen: currencyStolen,
    defender_health_after: defenderHealthAfter,
    attacker_health_after: attackerHealthAfter,
    defender_killed: defenderKilled,
    attacker_killed: attackerKilled,
    first_striker: attackerFirst ? 'attacker' : 'defender',
    attacker_hits: attackerHitsLanded,
    defender_hits: defenderHitsLanded,
    extra_hit_missed: extraHitMissed,
    ...baseResult,
  };
}

/**
 * Calculate maximum health based on skill points
 * Base: 100 HP + (10 × health_skill_points)
 */
export function calculateMaxHealth(healthSkillPoints: number): number {
  return 100 + (healthSkillPoints * 10);
}

/**
 * Calculate maximum energy based on skill points
 * Base: 20 + skill points
 */
export function calculateMaxEnergy(energySkillPoints: number): number {
  return 20 + energySkillPoints;
}

/**
 * Calculate maximum stamina based on skill points
 * Base: 5 + skill points
 */
export function calculateMaxStamina(staminaSkillPoints: number): number {
  return 5 + staminaSkillPoints;
}

/**
 * Determine clan member bracket based on total clan size
 * Returns the bracket number (4, 9, 14, 19, etc.)
 */
export function getClanBracket(totalClanMembers: number): number {
  const brackets = [4, 9, 14, 19, 24, 29, 34, 39, 44, 49, 54, 59, 64, 69, 74, 79, 84, 89, 94, 99];

  for (const bracket of brackets) {
    if (totalClanMembers <= bracket) {
      return bracket;
    }
  }

  // High level brackets "merge together"
  return Math.ceil(totalClanMembers / 100) * 100;
}

/**
 * Check if two players can see/attack each other based on bracket
 */
export function areInSameBracket(clanSize1: number, clanSize2: number): boolean {
  return getClanBracket(clanSize1) === getClanBracket(clanSize2);
}

// ============================================================================
// LEVEL-BASED BRACKET SYSTEM (25-level increments)
// ============================================================================

const MAX_LEVEL = 300;
const LEVEL_BRACKET_SIZE = 25;

/**
 * Get the level bracket for a given level (1-25 = bracket 1, 26-50 = bracket 2, etc.)
 */
export function getLevelBracket(level: number): number {
  return Math.ceil(level / LEVEL_BRACKET_SIZE);
}

/**
 * Check if an attacker can attack a defender based on level brackets.
 *
 * Rules:
 * - Lower levels can ALWAYS attack higher levels (no restrictions attacking up)
 * - Higher levels CANNOT attack lower brackets (restricted from attacking down)
 * - Level 300 players can attack ANYONE without restriction
 *
 * @param attackerLevel - The attacker's level
 * @param defenderLevel - The defender's level
 * @returns Object with canAttack boolean and reason string
 */
export function canAttackByLevel(
  attackerLevel: number,
  defenderLevel: number
): { canAttack: boolean; reason: string } {
  // Level 300 can attack anyone
  if (attackerLevel >= MAX_LEVEL) {
    return { canAttack: true, reason: 'Max level - no restrictions' };
  }

  const attackerBracket = getLevelBracket(attackerLevel);
  const defenderBracket = getLevelBracket(defenderLevel);

  // Can always attack same bracket or higher
  if (defenderBracket >= attackerBracket) {
    return { canAttack: true, reason: 'Target is in same or higher bracket' };
  }

  // Cannot attack lower brackets
  return {
    canAttack: false,
    reason: `Cannot attack lower level brackets. You are bracket ${attackerBracket} (${(attackerBracket - 1) * LEVEL_BRACKET_SIZE + 1}-${attackerBracket * LEVEL_BRACKET_SIZE}), target is bracket ${defenderBracket} (${(defenderBracket - 1) * LEVEL_BRACKET_SIZE + 1}-${defenderBracket * LEVEL_BRACKET_SIZE})`,
  };
}

/**
 * Calculate XP multiplier for attacking higher level players.
 * Higher level difference = more bonus XP to incentivize attacking up.
 *
 * Formula: Base 1.0x + 0.1x per bracket above attacker (max 3.0x)
 *
 * @param attackerLevel - The attacker's level
 * @param defenderLevel - The defender's level
 * @returns XP multiplier (1.0 to 3.0)
 */
export function getAttackXpMultiplier(attackerLevel: number, defenderLevel: number): number {
  const attackerBracket = getLevelBracket(attackerLevel);
  const defenderBracket = getLevelBracket(defenderLevel);

  // No bonus for attacking same or lower brackets
  if (defenderBracket <= attackerBracket) {
    return 1.0;
  }

  // +0.1x per bracket above, max 3.0x total (20 brackets above = 2.0 bonus)
  const bracketDifference = defenderBracket - attackerBracket;
  const bonus = bracketDifference * 0.1;

  return Math.min(3.0, 1.0 + bonus);
}

/**
 * Get the base XP reward for a successful attack.
 *
 * @param defenderLevel - The defender's level
 * @param attackerWon - Whether the attacker won
 * @returns Base XP reward
 */
export function getBaseAttackXp(defenderLevel: number, attackerWon: boolean): number {
  if (!attackerWon) {
    return 5; // Small consolation XP for trying
  }

  // Base XP scales with defender level
  return Math.floor(10 + (defenderLevel * 0.5));
}

/**
 * Calculate usable clan members in battle
 * Storm8 formula: 5 × level
 */
export function calculateUsableClanMembers(level: number, totalClanMembers: number): number {
  const maxUsable = 5 * level;
  return Math.min(maxUsable, totalClanMembers);
}

/**
 * Calculate time-based resource regeneration
 *
 * @param lastRegenTime - ISO timestamp of last regeneration
 * @param currentAmount - Current resource amount
 * @param maxAmount - Maximum resource amount
 * @param regenRateMinutes - Minutes per point regeneration
 * @returns New amount and updated timestamp
 */
export function calculateRegeneration(
  lastRegenTime: string,
  currentAmount: number,
  maxAmount: number,
  regenRateMinutes: number
): { newAmount: number; newTimestamp: string } {
  const now = new Date();
  const lastRegen = new Date(lastRegenTime);
  const minutesPassed = (now.getTime() - lastRegen.getTime()) / (1000 * 60);

  const pointsRegened = Math.floor(minutesPassed / regenRateMinutes);
  const newAmount = Math.min(maxAmount, currentAmount + pointsRegened);

  // Update timestamp to account for used regeneration time
  const regeneratedMinutes = pointsRegened * regenRateMinutes;
  const newTimestamp = new Date(lastRegen.getTime() + regeneratedMinutes * 60 * 1000).toISOString();

  return {
    newAmount,
    newTimestamp,
  };
}
