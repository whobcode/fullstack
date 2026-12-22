/**
 * Which of the user's characters is acting. An explicit ?character_id= wins;
 * otherwise the user's chosen active character; otherwise slot 1. Returns null if
 * a character_id was provided that the user doesn't own.
 *
 * Shared by the battle API and story mode so "playing as" means one thing.
 */
export async function actingCharId(
  db: D1Database,
  c: { req: { query: (name: string) => string | undefined } },
  userId: string,
): Promise<string | null> {
  const requested = c.req.query('character_id');
  if (requested) {
    const owned = await db
      .prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
      .bind(requested, userId)
      .first<{ id: string }>();
    return owned ? owned.id : null;
  }
  // Default to the user's active ("playing as") character if it's still theirs.
  const u = await db
    .prepare('SELECT active_character_id FROM users WHERE id = ?')
    .bind(userId)
    .first<{ active_character_id: string | null }>();
  if (u?.active_character_id) {
    const ok = await db
      .prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?')
      .bind(u.active_character_id, userId)
      .first<{ id: string }>();
    if (ok) return ok.id;
  }
  const first = await db
    .prepare('SELECT id FROM characters WHERE user_id = ? ORDER BY slot_number LIMIT 1')
    .bind(userId)
    .first<{ id: string }>();
  return first ? first.id : null;
}
