import type { Bindings } from "../bindings";
import { hashToken } from "../lib/session";

/**
 * The form an address takes in deleted_accounts (migration 0036). cftwit hashes
 * the same way, so either side can write a row the other recognises.
 */
export function deletedEmailHash(email: string): Promise<string> {
  return hashToken(email.trim().toLowerCase());
}

/** Every deleted address, as hashes. Throws if the table can't be read: callers must not import blind. */
export async function deletedEmailHashes(env: Bindings): Promise<Set<string>> {
  const { results } = await env.DB.prepare("SELECT email_hash FROM deleted_accounts").all<{ email_hash: string }>();
  return new Set(results.map((r) => r.email_hash));
}

// Best-effort delete of an R2 object given its public URL (avatars/covers).
async function deleteMediaByUrl(env: Bindings, url: string | null | undefined): Promise<void> {
  if (!url) return;
  try {
    const key = new URL(url).pathname.replace(/^\/+/, "");
    if (key) await env.MEDIA.delete(key);
  } catch {
    // Ignore malformed URLs / delete failures — not worth blocking account deletion.
  }
}

/**
 * Permanently deletes a shade account and everything tied to it: the saved
 * voice conversation (KV), uploaded media (R2), and the user row, which
 * cascades to characters, sessions, posts, friends, etc. via ON DELETE CASCADE.
 *
 * The address is remembered as a hash first, so the 8hues sync can't recreate
 * the account on its next tick. Deleting an id that doesn't exist does nothing
 * and is not an error, so a retry after a partial failure is safe.
 */
export async function deleteAccount(env: Bindings, userId: string): Promise<void> {
  const db = env.DB;
  const row = await db
    .prepare("SELECT email, avatar_url, cover_photo_url, shade_avatar_url FROM users WHERE id = ?")
    .bind(userId)
    .first<{
      email: string | null;
      avatar_url: string | null;
      cover_photo_url: string | null;
      shade_avatar_url: string | null;
    }>();
  if (!row) return;

  await env.APP_CONFIG.delete(`voice:history:${userId}`);
  await deleteMediaByUrl(env, row.avatar_url);
  await deleteMediaByUrl(env, row.cover_photo_url);
  await deleteMediaByUrl(env, row.shade_avatar_url);

  const statements = [db.prepare("DELETE FROM users WHERE id = ?").bind(userId)];
  if (row.email) {
    statements.unshift(
      db.prepare("INSERT OR IGNORE INTO deleted_accounts (email_hash) VALUES (?)").bind(await deletedEmailHash(row.email)),
    );
  }
  await db.batch(statements);
}
