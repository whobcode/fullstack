import { z } from 'zod';
import { ELEMENTS, ELEMENTLESS_CLASS } from '../../core/elements';

// The eight that answer to a hand. Imported rather than retyped so the API, the
// client and the battle engines cannot drift apart on what an element is.
const elementField = z.enum(ELEMENTS, { message: 'Invalid element selected' });

// Everyone picks one element at the start — everyone except a kies warrior, who
// conjures nothing and must not send one at all.
const elementMatchesClass = (d: { class?: string | null; element?: string | null }) =>
  d.class === ELEMENTLESS_CLASS ? !d.element : !!d.element;

const ELEMENT_RULE = {
  message: 'Choose one element. Only kies warriors conjure nothing.',
  path: ['element'],
};

export const firstAccessSchema = z
  .object({
    gamertag: z
      .string()
      .min(3, { message: 'Gamertag must be at least 3 characters long' })
      .max(20, { message: 'Gamertag must be no more than 20 characters long' })
      .regex(/^[a-zA-Z0-9_.-]+$/, {
        message: 'Gamertag can only contain letters, numbers, underscores, dots, and hyphens',
      }),
    class: z.enum(['phoenix', 'dphoenix', 'dragon', 'ddragon', 'kies'], {
      message: 'Invalid class selected',
    }),
    element: elementField.nullish(),
  })
  .refine(elementMatchesClass, ELEMENT_RULE);

export const respecSchema = z.object({
    characterId: z.string().uuid({ message: 'Invalid character ID' }),
});

export const allocatePointsSchema = z.object({
    characterId: z.string().uuid({ message: 'Invalid character ID' }),
    hp: z.number().int().min(0).default(0),
    atk: z.number().int().min(0).default(0),
    def: z.number().int().min(0).default(0),
    spd: z.number().int().min(0).default(0),
});


export type FirstAccessInput = z.infer<typeof firstAccessSchema>;

export const customizeCharacterSchema = z
  .object({
    gamertag: z
      .string()
      .min(3, { message: 'Gamertag must be at least 3 characters long' })
      .max(20, { message: 'Gamertag must be no more than 20 characters long' })
      .regex(/^[a-zA-Z0-9_.-]+$/, { message: 'Gamertag can only contain letters, numbers, underscores, dots, and hyphens' })
      .optional(),
    class: z.enum(['phoenix', 'dphoenix', 'dragon', 'ddragon', 'kies']).optional(),
    // Customize only runs while the character is still level 1 with 0 XP, so it
    // is still "the beginning" and the element may still be set here.
    element: elementField.nullish(),
  })
  .refine((d) => d.gamertag || d.class || d.element, { message: 'Provide a gamertag, class and/or element to change' })
  .refine((d) => !(d.class === ELEMENTLESS_CLASS && d.element), {
    message: 'A kies warrior conjures nothing — leave the element unset.',
    path: ['element'],
  });

export type CustomizeCharacterInput = z.infer<typeof customizeCharacterSchema>;

export const rebuildCharacterSchema = z
  .object({
    characterId: z.string().uuid({ message: 'Invalid character ID' }),
    class: z.enum(['phoenix', 'dphoenix', 'dragon', 'ddragon', 'kies']),
    // A rebuild changes the class, so the element has to be settled again: into
    // kies clears it, out of kies requires a fresh pick.
    element: elementField.nullish(),
  })
  .refine(elementMatchesClass, ELEMENT_RULE);

export type AllocatePointsInput = z.infer<typeof allocatePointsSchema>;

export const createBattleSchema = z.object({
    defenderId: z.string().uuid({ message: 'Invalid character ID' }),
    mode: z.enum(['async', 'realtime']),
});

export const submitTurnSchema = z.object({
    action: z.enum(['attack']), // For now, only attack is supported
});

export type CreateBattleInput = z.infer<typeof createBattleSchema>;
export type SubmitTurnInput = z.infer<typeof submitTurnSchema>;

