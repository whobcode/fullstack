/**
 * The account behind a player is the social one, on hwmnbn.me (cftwit's database). The
 * game's users row is what hangs off it: same id, same name, same password.
 *
 * - An account opened from the game is opened there first, and here second.
 * - The name is whatever it is there. Any that differ here are brought into line each
 *   quarter hour, which also covers people who arrive from 8hues or another site.
 * - A password set here is set there in the same request. cftwit does the reverse.
 *
 * An account opened from here stays hidden there (activated = 0) until the person signs in
 * on that side, so somebody who only wants the game never shows up on it.
 */
import type { Bindings } from '../bindings';
import { hashPassword } from '../lib/auth';

/** The social side's own rule for a username. Names are unique there whatever the case. */
export const SOCIAL_NAME = { min: 3, max: 15 };

// ---------- names ----------

/** Who used to go by this name in the game. Null too while migration 0041 is still landing. */
export async function formerOwner(db: D1Database, name: string): Promise<string | null> {
  try {
    const row = await db.prepare('SELECT user_id FROM former_usernames WHERE username = ?').bind(name).first<{ user_id: string }>();
    return row?.user_id ?? null;
  } catch (e) {
    console.error('Former usernames unavailable:', e);
    return null;
  }
}

/** Whether a name is free on both sides, and was never anyone else's here. */
export async function nameIsFree(env: Bindings, name: string): Promise<boolean> {
  if (await env.DB.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').bind(name).first()) return false;
  if (await formerOwner(env.DB, name)) return false;
  return !(await env.SOCIAL_DB.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').bind(name).first());
}

/** The first free name built on `base`, for sign-ins that don't ask for one. */
async function freeName(env: Bindings, base: string): Promise<string> {
  let stem = base.replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);
  while (stem.length < SOCIAL_NAME.min) stem += '0';
  for (let n = 0; n < 1000; n++) {
    const name = n ? `${stem}${n}` : stem;
    if (await nameIsFree(env, name)) return name;
  }
  return `m${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

// ---------- opening an account ----------

/** "salt.bytes:hash.bytes" in decimal, the form lib/auth.ts makes, as the hex pair cftwit keeps. */
function toSocialPassword(stored: string): { salt: string; hash: string } {
  const [salt, hash] = stored.split(':').map((part) =>
    part.split('.').map((n) => Number(n).toString(16).padStart(2, '0')).join(''));
  return { salt, hash };
}

export type Opened = { ok: true } | { ok: false; field: 'email' | 'username' };

/** Open the social account a new player's game account will belong to. */
export async function openSocialAccount(
  env: Bindings,
  { id, email, username, passwordHash }: { id: string; email: string; username: string; passwordHash: string | null },
): Promise<Opened> {
  // The columns a member copied across by cftwit's own sync has, so that sync recognises
  // this as the copy of the game account with this id and leaves it be. Without a password
  // it gets one nobody knows; "Email me a sign-in link" there replaces it.
  const { salt, hash } = toSocialPassword(passwordHash ?? (await hashPassword(crypto.randomUUID())));
  try {
    await env.SOCIAL_DB.prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, password_salt, pw_synced, source, source_id, activated)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, 'shade', ?1, 0)`,
    ).bind(id, username, email.trim().toLowerCase(), hash, salt, passwordHash ? 1 : 0).run();
    return { ok: true };
  } catch (e) {
    const message = String(e);
    if (message.includes('users.email')) return { ok: false, field: 'email' };
    if (message.includes('users.username')) return { ok: false, field: 'username' };
    throw e;
  }
}

/** Take back an account openSocialAccount has only just made, for a sign-up that then failed here. */
export async function undoSocialAccount(env: Bindings, id: string): Promise<void> {
  try {
    await env.SOCIAL_DB.prepare('DELETE FROM users WHERE id = ? AND activated = 0').bind(id).run();
  } catch (e) {
    console.error('Social account undo failed for', id, e);
  }
}

/**
 * The account for somebody who proved who they are without choosing a name (Google, another
 * provider, an emailed link, a phone code) and has no game account yet.
 *
 * If the social side already has this address, that account is theirs and the game account
 * joins it, but only when the address was proven. Otherwise anyone could type a member's
 * address and be handed their id.
 *
 * `write` makes the game's own rows. If it fails, nothing is left behind on either side.
 */
export async function openAccountFor(
  env: Bindings,
  { email, emailProven, base }: { email: string; emailProven: boolean; base: string },
  write: (id: string, username: string) => Promise<unknown>,
): Promise<{ id: string; username: string }> {
  const theirs = await env.SOCIAL_DB
    .prepare("SELECT id, username FROM users WHERE email = ? AND kind = 'human'")
    .bind(email.trim().toLowerCase())
    .first<{ id: string; username: string }>();
  if (theirs) {
    if (!emailProven) throw new Error('That address belongs to an account, and nothing proves it is this person');
    // The name is theirs on the social side. If someone here has it, the next tick of
    // matchNamesToSocial sorts it out; until then they go by a free one.
    const taken = await env.DB.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').bind(theirs.username).first();
    const username = taken ? await freeName(env, theirs.username) : theirs.username;
    await write(theirs.id, username);
    return { id: theirs.id, username };
  }

  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const username = await freeName(env, base);
    const opened = await openSocialAccount(env, { id, email, username, passwordHash: null });
    if (!opened.ok) {
      if (opened.field === 'username') continue; // taken since we looked
      throw new Error('That address was claimed while signing in');
    }
    try {
      await write(id, username);
    } catch (e) {
      await undoSocialAccount(env, id);
      throw e;
    }
    return { id, username };
  }
  throw new Error('Could not find a free username');
}

// ---------- keeping them together ----------

/**
 * Put a password just set in the game on the social account too, and sign that side out.
 * It runs before the game's own write and throws if it fails: one account can't have two
 * passwords. pw_synced = 0 stops cftwit from putting the 8hues password back.
 */
export async function setSocialPassword(env: Bindings, userId: string, passwordHash: string): Promise<void> {
  const { salt, hash } = toSocialPassword(passwordHash);
  await env.SOCIAL_DB.batch([
    env.SOCIAL_DB.prepare('UPDATE users SET password_hash = ?, password_salt = ?, pw_synced = 0 WHERE id = ?').bind(hash, salt, userId),
    env.SOCIAL_DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    env.SOCIAL_DB.prepare('DELETE FROM password_setups WHERE user_id = ?').bind(userId),
    env.SOCIAL_DB.prepare('DELETE FROM login_handoffs WHERE user_id = ?').bind(userId),
  ]);
}

/**
 * Give every player the name they have on the social side. The old one is remembered, so
 * they can still log in with it. Returns how many changed.
 *
 * A bot in the way moves aside. A person in the way who isn't moving too can only be someone
 * with no social account yet, so that rename waits until they have one.
 */
export async function matchNamesToSocial(env: Bindings): Promise<number> {
  const [social, game] = await Promise.all([
    env.SOCIAL_DB.prepare("SELECT id, username FROM users WHERE kind = 'human'").all<{ id: string; username: string }>(),
    env.DB.prepare('SELECT id, username, coalesce(is_bot, 0) AS is_bot FROM users').all<{ id: string; username: string; is_bot: number }>(),
  ]);
  const wanted = new Map(social.results.map((u) => [u.id, u.username]));
  const byId = new Map(game.results.map((u) => [u.id, u]));
  const holder = new Map(game.results.map((u) => [u.username.toLowerCase(), u]));

  const moves = new Map<string, string>();
  for (const u of game.results) {
    const name = wanted.get(u.id);
    if (!u.is_bot && name && name !== u.username) moves.set(u.id, name);
  }
  if (!moves.size) return 0;

  // Dropping one move can block another that was counting on it, so go until nothing drops.
  for (let dropped = true; dropped; ) {
    dropped = false;
    for (const [id, name] of moves) {
      const other = holder.get(name.toLowerCase());
      if (!other || other.id === id || other.is_bot || moves.has(other.id)) continue;
      console.error(`Names: ${id} can't take its social name yet, ${other.id} still has it`);
      moves.delete(id);
      dropped = true;
    }
  }

  const people = moves.size;
  const spoken = new Set([...holder.keys(), ...[...moves.values()].map((n) => n.toLowerCase())]);
  for (const name of [...moves.values()]) {
    const bot = holder.get(name.toLowerCase());
    if (!bot?.is_bot) continue;
    let n = 1;
    while (spoken.has(`${bot.username.slice(0, 16)}${n}`.toLowerCase())) n++;
    const aside = `${bot.username.slice(0, 16)}${n}`;
    spoken.add(aside.toLowerCase());
    moves.set(bot.id, aside);
  }
  if (!people) return 0;

  const rows = JSON.stringify([...moves].map(([id, name]) => {
    const { username, is_bot } = byId.get(id)!;
    // Nobody logs in as a bot, and a change of case leaves nothing to remember.
    return { id, name, old: is_bot || username.toLowerCase() === name.toLowerCase() ? null : username };
  }));
  // Two steps, so people can swap names, or pass them along, without colliding on the way.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR REPLACE INTO former_usernames (username, user_id)
       SELECT j.value ->> 'old', j.value ->> 'id' FROM json_each(?) AS j WHERE j.value ->> 'old' IS NOT NULL`,
    ).bind(rows),
    env.DB.prepare(`UPDATE users SET username = '~' || id WHERE id IN (SELECT j.value ->> 'id' FROM json_each(?) AS j)`).bind(rows),
    env.DB.prepare(`UPDATE users SET username = j.value ->> 'name' FROM json_each(?) AS j WHERE users.id = j.value ->> 'id'`).bind(rows),
    // A name someone goes by now is theirs, not a former name of anybody's.
    env.DB.prepare('DELETE FROM former_usernames WHERE username IN (SELECT username FROM users)'),
  ]);
  return people;
}
