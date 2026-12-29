/**
 * Signing up on the game itself, without going through hwmnbn.me.
 *
 * It is still one account, and the social side owns it: it is opened there first, under the
 * same id, name and password, and the game's row hangs off it. It stays hidden there until
 * the person signs in on that side, so someone who only wants the game never shows up on it.
 */
import type { Bindings } from '../bindings';
import { buildInitialCharacter, SPECIAL_USERNAMES } from '../api/auth';
import { deletedEmailHash } from './account-deletion';
import { nameIsFree, openSocialAccount, undoSocialAccount } from './social-account';
import { hashPassword } from '../lib/auth';
import type { RegisterInput } from '../shared/schemas/auth';

export type SignUpResult =
  | { ok: true; userId: string }
  | { ok: false; field: 'email' | 'username'; error: string };

const EMAIL_TAKEN: SignUpResult = { ok: false, field: 'email', error: 'That email already has an account. Log in instead.' };
const NAME_TAKEN: SignUpResult = { ok: false, field: 'username', error: 'That name is taken.' };

/**
 * An 8hues member the sync hasn't brought over yet. Their account is about to be created
 * from 8hues, and hwmnbn.me would match it to whoever holds the address here first. Nothing
 * at sign-up proves the address belongs to the person typing it, so that has to be refused.
 * The conditions are the sync's own (core/hues-sync.ts): anyone it would skip can sign up.
 */
async function arrivingFrom8hues(env: Bindings, email: string): Promise<boolean> {
  const member = await env.HUES_DB.prepare('SELECT 1 FROM users WHERE lower(trim(email)) = ? AND coalesce(banned, 0) = 0').bind(email).first();
  if (!member) return false;
  return !(await env.DB.prepare('SELECT 1 FROM deleted_accounts WHERE email_hash = ?').bind(await deletedEmailHash(email)).first());
}

/** Open the account on both sides, with its first character and trophies, or say which field is the problem. */
export async function signUp(env: Bindings, { email, username, password }: RegisterInput): Promise<SignUpResult> {
  const db = env.DB;
  if (await db.prepare('SELECT 1 FROM users WHERE lower(trim(email)) = ?').bind(email).first()) return EMAIL_TAKEN;
  if (!(await nameIsFree(env, username))) return NAME_TAKEN;
  if (await arrivingFrom8hues(env, email)) return EMAIL_TAKEN;

  const userId = crypto.randomUUID();
  const characterId = crypto.randomUUID();
  const passwordHash = await hashPassword(password);
  const opened = await openSocialAccount(env, { id: userId, email, username, passwordHash });
  if (!opened.ok) return opened.field === 'email' ? EMAIL_TAKEN : NAME_TAKEN;
  try {
    await db.batch([
      db.prepare('INSERT INTO users (id, email, username, password_hash) VALUES (?, ?, ?, ?)').bind(userId, email, username, passwordHash),
      await buildInitialCharacter(db, characterId, userId, username, SPECIAL_USERNAMES.includes(username.toLowerCase())),
      db.prepare('INSERT INTO trophies (character_id) VALUES (?)').bind(characterId),
    ]);
  } catch (e) {
    await undoSocialAccount(env, userId);
    // Two people can ask for the same thing at once. The database settles it.
    const message = String(e);
    if (message.includes('users.email')) return EMAIL_TAKEN;
    if (message.includes('users.username')) return NAME_TAKEN;
    throw e;
  }
  return { ok: true, userId };
}
