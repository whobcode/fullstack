/**
 * The element and class choice for players who made a character before
 * elements existed (migration 0043).
 *
 * Those characters were given a random element to carry until their player's
 * next visit. On that visit the game asks them to choose: keep what they have,
 * pick another element, or change class too.
 *
 * Changing class is the same as the one-time rebuild: level, XP and every
 * ability bought are kept, and every stat point spent comes back to be spent
 * again, because points placed for one class's stats don't fit another's.
 * Keeping the class changes nothing but the element, so nothing is refunded
 * and nothing is lost.
 */
import { CHARACTER_CLASSES, type CharacterClass } from './classes';
import { ELEMENTLESS_CLASS, elementForClass, isElement } from './elements';
import { respecStatement } from './stat-points';

export class ElementChoiceError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
  }
}

export type PendingChoice = { id: string; gamertag: string | null; class: string; element: string | null; level: number };

const missingTable = (e: unknown) => /no such table/i.test(String((e as Error)?.message ?? e));

/** The account's characters still waiting to choose. Empty until migration 0043 has run. */
export async function pendingChoices(db: D1Database, userId: string): Promise<PendingChoice[]> {
  try {
    const r = await db.prepare(`
      SELECT c.id, c.gamertag, c.class, c.element, c.level
      FROM element_choices ec JOIN characters c ON c.id = ec.character_id
      WHERE c.user_id = ?
      ORDER BY c.slot_number
    `).bind(userId).all<PendingChoice>();
    return r.results ?? [];
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
}

/**
 * Settle one character's choice. The same class just sets the element; another
 * class is a respec into it. Either way the character stops waiting.
 */
export async function settleChoice(
  db: D1Database, userId: string, characterId: string, choice: { class: unknown; element: unknown },
) {
  const newClass = choice.class;
  if (typeof newClass !== 'string' || !(CHARACTER_CLASSES as readonly string[]).includes(newClass)) {
    throw new ElementChoiceError('Choose a class.');
  }
  if (newClass === ELEMENTLESS_CLASS ? choice.element != null : !isElement(choice.element)) {
    throw new ElementChoiceError(newClass === ELEMENTLESS_CLASS ? 'A kies warrior conjures nothing. Leave the element unset.' : 'Choose one element.');
  }

  const waiting = (await pendingChoices(db, userId)).find((p) => p.id === characterId);
  if (!waiting) throw new ElementChoiceError('That character has nothing waiting to choose.', 404);

  const element = elementForClass(newClass, choice.element);
  const sameClass = newClass === waiting.class;
  const change = sameClass
    ? db.prepare('UPDATE characters SET element = ? WHERE id = ? AND user_id = ?').bind(element, characterId, userId)
    : respecStatement(db, { id: characterId, class: newClass as CharacterClass, level: waiting.level, element }).stmt;
  await db.batch([
    change,
    db.prepare('DELETE FROM element_choices WHERE character_id = ?').bind(characterId),
  ]);
  return { id: characterId, class: newClass, element, respecced: !sameClass };
}
