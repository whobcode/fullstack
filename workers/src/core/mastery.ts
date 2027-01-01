/**
 * Masteries: a few characters of the story carry their one element further
 * than anyone else ever has.
 *
 * Caspian is a water weaver, like every other water weaver: there are no ice
 * weavers. But his water is so refined, and so cold, that he conjures ice and
 * shapes it at will, well enough that you'd swear ice weavers exist. He is the
 * only one who can.
 *
 * A mastery changes how a power looks, never how the element chart scores it:
 * for every matchup Caspian is water. It is keyed by character id, not by
 * gamertag, because a gamertag can be changed and the story's characters
 * can't. It only holds while the character still carries the element it
 * refines.
 */
import type { Element } from './elements';

export const MASTERIES = ['ice'] as const;
export type Mastery = (typeof MASTERIES)[number];

const MASTERED: Record<string, { element: Element; mastery: Mastery }> = {
  // Caspian: water, refined into ice.
  'fda63793-7d12-4f9c-aac4-8a17757294b8': { element: 'water', mastery: 'ice' },
};

/** The mastery this character's element shows, or null for everyone else. */
export function masteryFor(characterId: string | null | undefined, element: string | null | undefined): Mastery | null {
  const m = characterId ? MASTERED[characterId] : undefined;
  return m && m.element === element ? m.mastery : null;
}
