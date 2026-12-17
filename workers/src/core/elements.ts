/**
 * Elements.
 *
 * Ten crystals fell into the core and ten roots grew back up out of it, but only
 * eight of them ever answered to a hand: Light, Darkness, Air, Fire, Water,
 * Earth, Energy, Ice. One element to each being, never more. The twins — Love
 * and Hate — rose with the rest and answer to nobody, so they are not here;
 * they are not something a character can be.
 *
 * A kies warrior conjures nothing at all. They carry no element, and the chart
 * does not touch them in either direction: they deal no advantage and suffer
 * none. `element` is NULL for them, which is the invariant every write path
 * enforces, and `elementMultiplier` double-checks the class in case data drifts.
 *
 * Everything about the matchups lives in STRONG_AGAINST and ADVANTAGE. Retuning
 * the game is editing those two, not hunting through the battle engines.
 */

export const ELEMENTS = ['light', 'darkness', 'air', 'fire', 'water', 'earth', 'energy', 'ice'] as const;
export type Element = (typeof ELEMENTS)[number];

/** The one class that stands outside the chart. */
export const ELEMENTLESS_CLASS = 'kies';

/** Damage multiplier when the attacker's element beats the defender's. */
export const ADVANTAGE = 2;

/**
 * Who each element deals double to.
 *
 * The six physical elements form a closed ring: each beats exactly two, is beaten
 * by exactly two, and is neutral with exactly one (fire/energy, water/air,
 * ice/earth are the three neutral pairs). Light and Darkness sit apart from that
 * ring — neutral both ways against all six — and trade double only with each
 * other.
 *
 * A mirror match (fire vs fire, light vs light) is neutral: an element has no
 * advantage over itself.
 */
const STRONG_AGAINST: Record<Element, readonly Element[]> = {
  fire: ['ice', 'air'],
  water: ['fire', 'earth'],
  ice: ['water', 'energy'],
  earth: ['energy', 'fire'],
  air: ['earth', 'ice'],
  energy: ['air', 'water'],
  light: ['darkness'],
  darkness: ['light'],
};

export function isElement(value: unknown): value is Element {
  return typeof value === 'string' && (ELEMENTS as readonly string[]).includes(value);
}

/** A class that conjures nothing can never hold an element. */
export function canHoldElement(charClass: string | null | undefined): boolean {
  return charClass !== ELEMENTLESS_CLASS;
}

/** The element to store for a character of this class — NULL for kies, whatever they picked otherwise. */
export function elementForClass(charClass: string | null | undefined, picked: unknown): Element | null {
  if (!canHoldElement(charClass)) return null;
  return isElement(picked) ? picked : null;
}

type Combatant = { element?: Element | string | null; char_class?: string | null; class?: string | null };

/**
 * How much the attacker's element multiplies damage against the defender's.
 *
 * Apply this to FINAL damage, never to attack power. The storm8 engine mitigates
 * with atk² / (atk + def + 1), so doubling attack power there yields 2.4×–3.8×
 * depending on the target's defense rather than the 2× written above — and it
 * would scale with the defender's DEF, punishing high-defense classes hardest.
 */
export function elementMultiplier(attacker: Combatant, defender: Combatant): number {
  const aClass = attacker.char_class ?? attacker.class;
  const dClass = defender.char_class ?? defender.class;
  if (!canHoldElement(aClass) || !canHoldElement(dClass)) return 1;

  const a = attacker.element;
  const d = defender.element;
  if (!isElement(a) || !isElement(d)) return 1; // nobody has chosen yet
  if (a === d) return 1; // a mirror has no edge

  return STRONG_AGAINST[a].includes(d) ? ADVANTAGE : 1;
}

/** For the battle log and the UI: what the multiplier should be called. */
export function effectiveness(multiplier: number): 'strong' | 'neutral' | 'weak' {
  if (multiplier > 1) return 'strong';
  if (multiplier < 1) return 'weak';
  return 'neutral';
}
