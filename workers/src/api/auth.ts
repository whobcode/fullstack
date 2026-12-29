import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { setCookie } from 'hono/cookie';
import type { Bindings } from '../bindings';
import { loginSchema, registerSchema } from '../shared/schemas/auth';
import { googleAuthSchema } from '../shared/schemas/google';
import { magicLinkRequestSchema, magicLinkVerifySchema } from '../shared/schemas/magic-link';
import { passwordResetRequestSchema, passwordResetSchema, passwordChangeSchema } from '../shared/schemas/password-reset';
import { phoneCodeRequestSchema, phoneCodeVerifySchema } from '../shared/schemas/phone';
import { normalizePhone, hashPhone, generateOtp, maskPhone } from '../lib/phone';
import { sendSms, isSmsConfigured } from '../lib/sms';
import { hashPassword, verifyPassword } from '../lib/auth';
import { createSession } from '../lib/session';
import { rollInitialCharacter, sanitizeGamertag } from '../core/classes';
import { signUp } from '../core/signup';
import { formerOwner, openAccountFor, setSocialPassword } from '../core/social-account';

const auth = new Hono<{ Bindings: Bindings }>();

/** Send back a form's first problem as a sentence, where the page looks for one. */
const firstProblem = (result: { success: boolean; error?: { issues: readonly { message: string; path: PropertyKey[] }[] } }, c: Context) => {
  const issue = result.success ? undefined : result.error?.issues[0];
  if (issue) return c.json({ error: issue.message, field: issue.path[0] }, 400);
};

// Build the INSERT for a brand-new, immediately-playable character (gamertag + class + base stats).
export async function buildInitialCharacter(db: D1Database, characterId: string, userId: string, seedUsername: string, founder: boolean) {
  const gamertag = await generateUniqueGamertag(db, sanitizeGamertag(seedUsername));
  const c = rollInitialCharacter({ seed: userId, autoMax: founder });
  return db.prepare(
    `INSERT INTO characters (id, user_id, slot_number, gamertag, class, level, xp, hp, atk, def, mp, spd, unspent_stat_points, first_game_access_completed)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`
  ).bind(characterId, userId, gamertag, c.cls, c.level, c.xp, c.hp, c.atk, c.def, c.mp, c.spd, c.unspentStatPoints);
}

async function generateUniqueGamertag(db: D1Database, base: string): Promise<string> {
  let candidate = base || 'player';
  let suffix = 0;
  while (suffix < 10000) {
    // NOCASE to match idx_characters_gamertag_nocase, or "Kayla" passes this
    // check against an existing "kayla" and then fails the insert.
    const exists = await db.prepare('SELECT 1 FROM characters WHERE gamertag = ? COLLATE NOCASE').bind(candidate).first();
    if (!exists) return candidate.slice(0, 20);
    suffix += 1;
    candidate = `${base}${suffix}`.slice(0, 20);
  }
  return `${base.slice(0, 8)}_${Date.now()}`.slice(0, 20);
}


// These are open to anyone, and each one costs something: an account and a character,
// a password hash, or an email sent. Counted per address across all of them.
const authLimiter: MiddlewareHandler<{ Bindings: Bindings }> = async (c, next) => {
  const { success } = (await c.env.AUTH_LIMITER?.limit({ key: c.req.header('cf-connecting-ip') ?? 'unknown' })) ?? { success: true };
  if (!success) return c.json({ error: 'Too many tries. Wait a minute, then try again.' }, 429);
  await next();
};
for (const path of ['/register', '/login', '/magic-link/request', '/password-reset/request']) auth.use(path, authLimiter);

auth.post('/register', zValidator('json', registerSchema, firstProblem), async (c) => {
  try {
    const result = await signUp(c.env, c.req.valid('json'));
    if (!result.ok) return c.json({ error: result.error, field: result.field }, 409);

    // Check and grant special account status if applicable
    await checkAndGrantSpecialAccount(c.env.DB, result.userId, c.req.valid('json').username);

    // Create session
    const sessionToken = await createSession(c.env.DB, result.userId);
    setCookie(c, 'session_token', sessionToken, {
      httpOnly: true,
      secure: c.req.url.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7, // 7 days
    });

    return c.json({ message: 'User registered successfully' }, 201);
  } catch (error) {
    console.error('Registration error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

auth.post('/login', zValidator('json', loginSchema, firstProblem), async (c) => {
    const { email: identifier, password } = c.req.valid('json');
    const db = c.env.DB;

    try {
        // The identifier is an email address, a phone number or a username.
        // Anything with an "@" is an email; anything that normalizes to E.164 is
        // matched against the phone column; the rest is a username.
        const isEmail = identifier.includes('@');
        const phone = isEmail ? null : normalizePhone(identifier);
        const [match, value] = isEmail ? ['u.email = ?', identifier.toLowerCase()]
            : phone ? ['u.phone = ? AND u.phone_verified = TRUE', phone]
            : ['u.username = ? COLLATE NOCASE', identifier];

        const find = (where: string, bound: string) => db
            .prepare(`
                SELECT u.id, u.email, u.username, u.password_hash, c.id as characterId
                FROM users u
                LEFT JOIN characters c ON u.id = c.user_id
                WHERE ${where}
            `)
            .bind(bound)
            .first<{ id: string; email: string; username: string; password_hash: string; characterId: string }>();
        let userQuery: Awaited<ReturnType<typeof find>> = null;

        try {
            userQuery = await find(match, value);
            // The name they had before it was matched to hwmnbn.me still gets them in.
            if (!userQuery && !isEmail && !phone) {
                const formerly = await formerOwner(db, identifier);
                if (formerly) userQuery = await find('u.id = ?', formerly);
            }
        } catch (lookupError) {
            // The phone columns arrive with migration 0018. If this release is
            // running ahead of it, treat a phone identifier as simply unknown
            // rather than surfacing a 500 on the login form.
            if (!phone) throw lookupError;
            console.error('Phone lookup unavailable (migration 0018 not applied?):', lookupError);
            return c.json({ error: 'Invalid credentials' }, 401);
        }

        if (!userQuery || !userQuery.password_hash) {
            return c.json({ error: 'Invalid credentials' }, 401);
        }

        const isPasswordValid = await verifyPassword(password, userQuery.password_hash);

        if (!isPasswordValid) {
            return c.json({ error: 'Invalid credentials' }, 401);
        }

        // Check and grant special account status if applicable
        await checkAndGrantSpecialAccount(db, userQuery.id, userQuery.username);

        // Create session
        const sessionToken = await createSession(db, userQuery.id);
        setCookie(c, 'session_token', sessionToken, {
            httpOnly: true,
            secure: c.req.url.startsWith('https://'),
            sameSite: 'Lax',
            path: '/',
            maxAge: 60 * 60 * 24 * 7, // 7 days
        });

        const { password_hash, ...userData } = userQuery;
        return c.json({ data: userData });
    } catch (error) {
        console.error('Login error:', error);
        return c.json({ error: 'An internal error occurred' }, 500);
    }
});

// We need to import the auth middleware to protect the logout route
import { authMiddleware } from './middleware/auth';
import { deleteCookie, getCookie } from 'hono/cookie';
import { hashToken } from '../lib/session';
import { deleteAccount } from '../core/account-deletion';

// Google ID Token payload (decoded JWT)
type GoogleTokenPayload = {
  iss: string;
  azp: string;
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  given_name?: string;
  family_name?: string;
  iat: number;
  exp: number;
};

// Decode and verify Google ID token
// Google's signing keys, cached per isolate. They rotate, so a miss on `kid`
// refetches rather than trusting a stale set.
let googleKeys: { fetchedAt: number; keys: JsonWebKey[] } | null = null;

async function googleSigningKeys(force = false): Promise<JsonWebKey[]> {
  const ONE_HOUR = 3_600_000;
  if (!force && googleKeys && Date.now() - googleKeys.fetchedAt < ONE_HOUR) {
    return googleKeys.keys;
  }
  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) throw new Error('Could not fetch Google signing keys');
  const { keys } = await res.json<{ keys: JsonWebKey[] }>();
  googleKeys = { fetchedAt: Date.now(), keys };
  return keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * Verifies a Google ID token: signature first, then claims.
 *
 * The signature check is the part that matters. Without it the payload is just
 * base64 that anyone can author, and `aud` is no defence because the client id
 * is public — it ships to every browser in VITE_GOOGLE_CLIENT_ID. Checking only
 * the claims let anyone mint a token for any Google account and be signed in as
 * them.
 */
async function verifyGoogleToken(credential: string, clientId?: string): Promise<GoogleTokenPayload> {
  const parts = credential.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid token format');
  }

  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]))) as { kid?: string; alg?: string };
  if (header.alg !== 'RS256') {
    throw new Error('Unexpected token algorithm');
  }

  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = b64urlToBytes(parts[2]);

  let verified = false;
  for (const force of [false, true]) {
    const keys = await googleSigningKeys(force);
    const jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid);
    if (!jwk) continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data);
    break;
  }
  if (!verified) {
    throw new Error('Invalid token signature');
  }

  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as GoogleTokenPayload;

  if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
    throw new Error('Invalid token issuer');
  }

  if (clientId && payload.aud !== clientId) {
    throw new Error('Token audience mismatch');
  }

  if (payload.exp * 1000 < Date.now()) {
    throw new Error('Token expired');
  }

  return payload;
}

type GoogleUserResult = {
  id: string;
  email: string;
  username: string;
  characterId: string | null;
  needs_username_confirmation: boolean;
  avatar_url?: string;
};

async function ensureUserFromGoogle(env: Bindings, profile: GoogleTokenPayload): Promise<GoogleUserResult> {
  const db = env.DB;
  const avatarUrl = profile.picture ?? null;
  const rawProfileJson = JSON.stringify(profile);

  const existing = await db
    .prepare(`SELECT u.id, u.email, u.username, u.avatar_url, c.id as characterId
              FROM oauth_accounts oa
              JOIN users u ON oa.user_id = u.id
              LEFT JOIN characters c ON c.user_id = u.id
              WHERE oa.provider = 'google' AND oa.provider_account_id = ?`)
    .bind(profile.sub)
    .first<{ id: string; email: string; username: string; avatar_url: string | null; characterId: string | null }>();

  if (existing) {
    await db.prepare(`
      UPDATE users SET
        avatar_url = COALESCE(?, avatar_url)
      WHERE id = ?
    `).bind(avatarUrl, existing.id).run();

    await db.prepare(`
      UPDATE oauth_accounts SET
        raw_profile_json = ?
      WHERE provider = 'google' AND provider_account_id = ?
    `).bind(rawProfileJson, profile.sub).run();

    return {
      ...existing,
      avatar_url: avatarUrl || existing.avatar_url || undefined,
      needs_username_confirmation: existing.username.startsWith('g_') || existing.username.startsWith('guser')
    };
  }

  const email = profile.email ?? `g_${profile.sub}@google.local`;

  // No Google link yet, but the address may already have an account — someone
  // who registered with a password, or whose link was made under a different
  // Google client (the `sub` is not stable across projects). Without this the
  // code goes straight to INSERT, and users.email is NOT NULL UNIQUE, so the
  // batch fails the constraint and the person gets a 500 instead of a login.
  // Gated on email_verified so an unverified address cannot claim an account.
  if (profile.email && profile.email_verified) {
    const byEmail = await db
      .prepare(`SELECT u.id, u.email, u.username, u.avatar_url, c.id as characterId
                FROM users u LEFT JOIN characters c ON c.user_id = u.id
                WHERE u.email = ?`)
      .bind(profile.email)
      .first<{ id: string; email: string; username: string; avatar_url: string | null; characterId: string | null }>();
    if (byEmail) {
      await db
        .prepare(`INSERT INTO oauth_accounts (id, user_id, provider, provider_account_id, scope, raw_profile_json)
                  VALUES (?, ?, 'google', ?, ?, ?)`)
        .bind(crypto.randomUUID(), byEmail.id, profile.sub, 'openid email profile', rawProfileJson)
        .run();
      return {
        id: byEmail.id,
        email: byEmail.email,
        username: byEmail.username,
        characterId: byEmail.characterId,
        needs_username_confirmation: false,
        avatar_url: byEmail.avatar_url ?? undefined,
      };
    }
  }

  const characterId = crypto.randomUUID();
  const base = (profile.name || profile.given_name || 'g_user').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'guser';
  const { id: userId, username } = await openAccountFor(env, { email, emailProven: !!profile.email_verified, base }, async (id, name) => db.batch([
    db.prepare(`INSERT INTO users (id, email, username, email_verified, avatar_url)
                VALUES (?, ?, ?, ?, ?)`)
      .bind(id, email, name, !!profile.email_verified, avatarUrl),
    db.prepare(`INSERT INTO oauth_accounts (id, user_id, provider, provider_account_id, scope, raw_profile_json)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(crypto.randomUUID(), id, 'google', profile.sub, 'openid email profile', rawProfileJson),
    await buildInitialCharacter(db, characterId, id, name, SPECIAL_USERNAMES.includes(name.toLowerCase())),
    db.prepare('INSERT INTO trophies (character_id) VALUES (?)')
      .bind(characterId),
  ]));
  return {
    id: userId,
    email,
    username,
    characterId,
    needs_username_confirmation: true,
    avatar_url: avatarUrl || undefined
  };
}

export async function generateUniqueUsername(db: D1Database, base: string): Promise<string> {
  let candidate = base || 'player';
  let suffix = 0;
  const MAX_ATTEMPTS = 10000;
  while (suffix < MAX_ATTEMPTS) {
    const exists = await db.prepare('SELECT 1 FROM users WHERE username = ?').bind(candidate).first();
    if (!exists) return candidate;
    suffix += 1;
    candidate = `${base}${suffix}`;
  }
  // Fallback: use timestamp if we exhausted attempts
  return `${base}_${Date.now()}`;
}

// Usernames granted elevated privileges (all 7 slots, characters created at
// max level) on signup. Emptied deliberately: trubone's founder flag was
// removed in migration 0023, and listing the name here would re-grant it on
// the next login. The mechanism is kept so a future account can be flagged.
export const SPECIAL_USERNAMES: string[] = [];

// Helper to check and grant special account status
export async function checkAndGrantSpecialAccount(db: D1Database, userId: string, username: string): Promise<void> {
  // Check if this is a special username
  if (!SPECIAL_USERNAMES.includes(username.toLowerCase())) {
    return;
  }

  // Check if already has special account status
  const existing = await db.prepare('SELECT id FROM special_accounts WHERE user_id = ?').bind(userId).first();
  if (existing) {
    return;
  }

  // Grant special account status
  try {
    await db.prepare(`
      INSERT INTO special_accounts (user_id, flag_type, all_slots_unlocked, auto_max_level, notes)
      VALUES (?, 'founder', TRUE, TRUE, 'Auto-granted to founder account')
    `).bind(userId).run();
    console.log(`Granted special account status to ${username} (${userId})`);
  } catch (err) {
    // Table might not exist yet if migration hasn't run
    console.warn('Could not grant special account status:', err);
  }
}

auth.post('/logout', authMiddleware, async (c) => {
    const sessionToken = getCookie(c, 'session_token');
    const db = c.env.DB;

    if (sessionToken) {
        const tokenHash = await hashToken(sessionToken);
        await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }

    deleteCookie(c, 'session_token');
    return c.json({ message: 'Logged out successfully' });
});

// Google Sign-In token exchange
auth.post('/google', zValidator('json', googleAuthSchema), async (c) => {
  const { credential } = c.req.valid('json');
  const db = c.env.DB;
  try {
    const profile = await verifyGoogleToken(credential, c.env.GOOGLE_CLIENT_ID);
    const user = await ensureUserFromGoogle(c.env, profile);

    // Check and grant special account status if applicable
    await checkAndGrantSpecialAccount(db, user.id, user.username);

    const sessionToken = await createSession(db, user.id);
    setCookie(c, 'session_token', sessionToken, {
      httpOnly: true,
      secure: c.req.url.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return c.json({
      data: {
        id: user.id,
        email: user.email,
        username: user.username,
        characterId: user.characterId,
        needs_username_confirmation: user.needs_username_confirmation,
        avatar_url: user.avatar_url,
      }
    });
  } catch (err: any) {
    console.error('Google auth failed:', err?.message || err);
    return c.json({ error: err?.message || 'Google authentication failed' }, 401);
  }
});

// Magic Link - Request
auth.post('/magic-link/request', zValidator('json', magicLinkRequestSchema), async (c) => {
  const { email } = c.req.valid('json');
  const db = c.env.DB;
  const resendApiKey = c.env.RESEND_API_KEY;
  const appUrl = c.env.APP_URL || 'https://shade.hwmnbn.me';

  if (!resendApiKey) {
    console.error('RESEND_API_KEY not configured');
    return c.json({ error: 'Email service not configured' }, 500);
  }

  try {
    // Generate a secure token
    const token = crypto.randomUUID() + '-' + crypto.randomUUID();
    const tokenHash = await hashToken(token);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 minutes

    // Clean up old tokens for this email
    await db.prepare('DELETE FROM magic_link_tokens WHERE email = ? OR expires_at < CURRENT_TIMESTAMP')
      .bind(email)
      .run();

    // Store the token
    await db.prepare(
      'INSERT INTO magic_link_tokens (id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), email, tokenHash, expiresAt).run();

    // Send the email via Resend
    const magicLink = `${appUrl}/auth/magic-link?token=${encodeURIComponent(token)}`;

    const emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Me <noreply@hwmnbn.me>',
        to: [email],
        subject: 'Your login link',
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
            <h1 style="color: #2d5a27; font-size: 48px; margin: 0 0 24px;">me</h1>
            <p style="color: #374151; font-size: 16px; line-height: 1.5; margin: 0 0 24px;">
              Click the button below to sign in to your account. This link expires in 15 minutes.
            </p>
            <a href="${magicLink}" style="display: inline-block; background-color: #2d5a27; color: white; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: 600; font-size: 16px;">
              Sign In
            </a>
            <p style="color: #6b7280; font-size: 14px; margin: 24px 0 0;">
              If you didn't request this email, you can safely ignore it.
            </p>
          </div>
        `,
      }),
    });

    if (!emailResponse.ok) {
      const errorData = await emailResponse.json();
      console.error('Resend API error:', errorData);
      return c.json({ error: 'Failed to send email' }, 500);
    }

    return c.json({ message: 'Magic link sent! Check your email.' });
  } catch (error) {
    console.error('Magic link request error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Magic Link - Verify
auth.post('/magic-link/verify', zValidator('json', magicLinkVerifySchema), async (c) => {
  const { token } = c.req.valid('json');
  const db = c.env.DB;

  try {
    const tokenHash = await hashToken(token);

    // Find the token
    const tokenRecord = await db.prepare(`
      SELECT id, email, expires_at, used_at
      FROM magic_link_tokens
      WHERE token_hash = ?
    `).bind(tokenHash).first<{ id: string; email: string; expires_at: string; used_at: string | null }>();

    if (!tokenRecord) {
      return c.json({ error: 'Invalid or expired link' }, 401);
    }

    if (tokenRecord.used_at) {
      return c.json({ error: 'This link has already been used' }, 401);
    }

    if (new Date(tokenRecord.expires_at) < new Date()) {
      return c.json({ error: 'This link has expired' }, 401);
    }

    // Mark token as used
    await db.prepare('UPDATE magic_link_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(tokenRecord.id)
      .run();

    // Find or create user
    let user = await db.prepare(`
      SELECT u.id, u.email, u.username, c.id as characterId
      FROM users u
      LEFT JOIN characters c ON u.id = c.user_id
      WHERE u.email = ?
    `).bind(tokenRecord.email).first<{ id: string; email: string; username: string; characterId: string | null }>();

    let needsUsername = false;

    if (!user) {
      // Create new user
      const characterId = crypto.randomUUID();
      const base = tokenRecord.email.split('@')[0].toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'user';
      // Opening the link proves the address, so an account it already has on hwmnbn.me is theirs.
      const { id: userId, username } = await openAccountFor(c.env, { email: tokenRecord.email, emailProven: true, base }, async (id, name) => db.batch([
        db.prepare('INSERT INTO users (id, email, username, email_verified) VALUES (?, ?, ?, ?)')
          .bind(id, tokenRecord.email, name, true),
        await buildInitialCharacter(db, characterId, id, name, SPECIAL_USERNAMES.includes(name.toLowerCase())),
        db.prepare('INSERT INTO trophies (character_id) VALUES (?)')
          .bind(characterId),
      ]));

      user = { id: userId, email: tokenRecord.email, username, characterId };
      needsUsername = true;
    }

    // Check and grant special account status if applicable
    await checkAndGrantSpecialAccount(db, user.id, user.username);

    // Create session
    const sessionToken = await createSession(db, user.id);
    setCookie(c, 'session_token', sessionToken, {
      httpOnly: true,
      secure: c.req.url.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return c.json({
      data: {
        id: user.id,
        email: user.email,
        username: user.username,
        characterId: user.characterId,
        needs_username_confirmation: needsUsername || user.username.startsWith('user'),
      }
    });
  } catch (error) {
    console.error('Magic link verify error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Cross-site handoff: trade a one-time token minted by cftwit for a shade
// session.
//
// cftwit owns the hwmnbn.me apex and creates the shade users row on signup,
// but it never sets a shade password — so those accounts cannot use /login,
// and the magic link needs a real address, which a cftwit signup may not have.
// Instead cftwit writes a row into auth_handoffs (migration 0035) for a user
// it has already authenticated and sends the person here.
//
// The browser follows this as a plain navigation, so there is nobody to read a
// JSON error: every outcome is a redirect, and every failure is the same
// redirect, because the reason would only ever help someone guessing tokens.
auth.get('/handoff', async (c) => {
  const db = c.env.DB;
  const base = c.env.APP_URL || 'https://shade.hwmnbn.me';
  const token = c.req.query('token');
  const fail = () => c.redirect(`${base}/login?error=handoff`, 302);

  if (!token) return fail();

  try {
    // The raw token stops here: the hash is what the table holds and the only
    // form of it that may appear in a query or a log line.
    const tokenHash = await hashToken(token);

    // One statement claims the token and tells us whose it is. Single use and
    // expiry are both in the WHERE, so two requests racing on one token cannot
    // both win: D1 serializes them and only the first finds used_at IS NULL.
    //
    // Expiry is compared in SQL rather than parsed here on purpose. cftwit
    // writes expires_at with datetime('now', '+60 seconds'), SQLite's bare
    // 'YYYY-MM-DD HH:MM:SS'. An ISO-8601 string from JS does not compare
    // against that: the column is TEXT, so it is a BINARY comparison, and at
    // index 10 a space (0x20) always sorts below ISO's 'T' (0x54) whatever the
    // real instant is. CURRENT_TIMESTAMP is the same bare format, so the two
    // are comparable.
    const claimed = await db.prepare(`
      UPDATE auth_handoffs SET used_at = CURRENT_TIMESTAMP
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
      RETURNING user_id
    `).bind(tokenHash).first<{ user_id: string }>();

    if (!claimed) return fail();

    const sessionToken = await createSession(db, claimed.user_id);
    setCookie(c, 'session_token', sessionToken, {
      httpOnly: true,
      secure: c.req.url.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    // Nothing ever reads a spent row again, and on a 60-second TTL every row
    // here is garbage within the minute, so sweep the table from the one
    // endpoint that touches it instead of giving it a cron. Off the response
    // path: a failed sweep must not cost this person their login.
    c.executionCtx.waitUntil(
      db.prepare('DELETE FROM auth_handoffs WHERE used_at IS NOT NULL OR expires_at <= CURRENT_TIMESTAMP')
        .run()
        .then(() => {}, (err) => console.error('Handoff cleanup failed:', err)),
    );

    return c.redirect(`${base}/shade`, 302);
  } catch (error) {
    console.error('Handoff redemption error:', error);
    return fail();
  }
});

// Account deletion asked for on hwmnbn.me, where the account settings live now.
//
// cftwit calls this server to server (a service binding) with a handoff token
// it has just minted for the person deleting their account, after checking
// their password. The token is the same proof /handoff accepts and is spent the
// same way, so this grants nothing new: anyone holding one could already sign
// in as that person and DELETE /api/users/me.
auth.post('/handoff/delete-account', async (c) => {
  const body = await c.req.json<{ token?: unknown }>().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!token) return c.json({ error: 'Missing token' }, 400);

  try {
    const claimed = await c.env.DB.prepare(`
      UPDATE auth_handoffs SET used_at = CURRENT_TIMESTAMP
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
      RETURNING user_id
    `).bind(await hashToken(token)).first<{ user_id: string }>();
    if (!claimed) return c.json({ error: 'Invalid or expired token' }, 401);

    await deleteAccount(c.env, claimed.user_id);
    return c.json({ message: 'Account deleted' });
  } catch (error) {
    console.error('Handoff account deletion error:', error);
    return c.json({ error: 'Failed to delete account' }, 500);
  }
});

// Password Reset - Request
auth.post('/password-reset/request', zValidator('json', passwordResetRequestSchema), async (c) => {
  const { email } = c.req.valid('json');
  const db = c.env.DB;
  const resendApiKey = c.env.RESEND_API_KEY;
  const appUrl = c.env.APP_URL || 'https://shade.hwmnbn.me';

  if (!resendApiKey) {
    console.error('RESEND_API_KEY not configured');
    return c.json({ error: 'Email service not configured' }, 500);
  }

  try {
    // Check if user exists
    const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();

    // Always return success to prevent email enumeration
    if (!user) {
      return c.json({ message: 'If an account exists with that email, you will receive a password reset link.' });
    }

    // Generate a secure token
    const token = crypto.randomUUID() + '-' + crypto.randomUUID();
    const tokenHash = await hashToken(token);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour

    // Clean up old tokens for this email
    await db.prepare('DELETE FROM magic_link_tokens WHERE email = ?')
      .bind(email)
      .run();

    // Store the token (reusing magic_link_tokens table)
    await db.prepare(
      'INSERT INTO magic_link_tokens (id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), email, tokenHash, expiresAt).run();

    // Send the email via Resend
    const resetLink = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;

    const emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Me <noreply@hwmnbn.me>',
        to: [email],
        subject: 'Reset your password',
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
            <h1 style="color: #2d5a27; font-size: 48px; margin: 0 0 24px;">me</h1>
            <p style="color: #374151; font-size: 16px; line-height: 1.5; margin: 0 0 24px;">
              You requested to reset your password. Click the button below to set a new password. This link expires in 1 hour.
            </p>
            <a href="${resetLink}" style="display: inline-block; background-color: #2d5a27; color: white; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: 600; font-size: 16px;">
              Reset Password
            </a>
            <p style="color: #6b7280; font-size: 14px; margin: 24px 0 0;">
              If you didn't request this, you can safely ignore this email. Your password will remain unchanged.
            </p>
          </div>
        `,
      }),
    });

    if (!emailResponse.ok) {
      const errorData = await emailResponse.json();
      console.error('Resend API error:', errorData);
      return c.json({ error: 'Failed to send email' }, 500);
    }

    return c.json({ message: 'If an account exists with that email, you will receive a password reset link.' });
  } catch (error) {
    console.error('Password reset request error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Password Reset - Complete
auth.post('/password-reset/reset', zValidator('json', passwordResetSchema), async (c) => {
  const { token, password } = c.req.valid('json');
  const db = c.env.DB;

  try {
    const tokenHash = await hashToken(token);

    // Find the token
    const tokenRecord = await db.prepare(`
      SELECT id, email, expires_at, used_at
      FROM magic_link_tokens
      WHERE token_hash = ?
    `).bind(tokenHash).first<{ id: string; email: string; expires_at: string; used_at: string | null }>();

    if (!tokenRecord) {
      return c.json({ error: 'Invalid or expired reset link' }, 401);
    }

    if (tokenRecord.used_at) {
      return c.json({ error: 'This reset link has already been used' }, 401);
    }

    if (new Date(tokenRecord.expires_at) < new Date()) {
      return c.json({ error: 'This reset link has expired' }, 401);
    }

    // Mark token as used
    await db.prepare('UPDATE magic_link_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(tokenRecord.id)
      .run();

    // Find user and update password
    const user = await db.prepare('SELECT id FROM users WHERE email = ?')
      .bind(tokenRecord.email)
      .first<{ id: string }>();

    if (!user) {
      return c.json({ error: 'User not found' }, 404);
    }

    // Hash and update password, on the account it belongs to first
    const passwordHash = await hashPassword(password);
    await setSocialPassword(c.env, user.id, passwordHash);
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(passwordHash, user.id)
      .run();

    // Invalidate all existing sessions for security
    await db.prepare('DELETE FROM sessions WHERE user_id = ?')
      .bind(user.id)
      .run();

    return c.json({ message: 'Password reset successfully. Please log in with your new password.' });
  } catch (error) {
    console.error('Password reset error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Change the current user's password, here and on the hwmnbn.me account it belongs to.
// It always takes the current one: a session left open in the game must not be enough to
// lock someone out of both sites. Anyone without a password (Google, emailed link, phone)
// makes one at hwmnbn.me/forgot, which sends a link to their address and sets it for both.
auth.post('/password/change', authMiddleware, zValidator('json', passwordChangeSchema), async (c) => {
  const authUser = c.get('user') as { id: string };
  const { currentPassword, newPassword } = c.req.valid('json');
  const db = c.env.DB;

  try {
    const row = await db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .bind(authUser.id)
      .first<{ password_hash: string | null }>();

    if (!row) {
      return c.json({ error: 'User not found' }, 404);
    }

    if (!row.password_hash) {
      return c.json({ error: "You don't have a password yet. Make one at hwmnbn.me/forgot." }, 409);
    }
    if (!currentPassword) {
      return c.json({ error: 'Current password is required' }, 400);
    }
    if (!(await verifyPassword(currentPassword, row.password_hash))) {
      return c.json({ error: 'Current password is incorrect' }, 401);
    }

    const newHash = await hashPassword(newPassword);
    await setSocialPassword(c.env, authUser.id, newHash);
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(newHash, authUser.id)
      .run();

    // Invalidate other sessions for security, but keep the caller logged in.
    const currentToken = getCookie(c, 'session_token');
    if (currentToken) {
      const keepHash = await hashToken(currentToken);
      await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .bind(authUser.id, keepHash)
        .run();
    }

    return c.json({ message: 'Password changed successfully' });
  } catch (error) {
    console.error('Password change error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Phone login - request a one-time code.
//
// Always answers the same way whether or not the number belongs to an account,
// so this endpoint cannot be used to test which phone numbers are registered.
auth.post('/phone/request', zValidator('json', phoneCodeRequestSchema), async (c) => {
  const { phone: rawPhone } = c.req.valid('json');
  const db = c.env.DB;

  const smsConfig = {
    accountSid: c.env.TWILIO_ACCOUNT_SID,
    authToken: c.env.TWILIO_AUTH_TOKEN,
    fromNumber: c.env.TWILIO_FROM_NUMBER,
  };

  if (!isSmsConfigured(smsConfig)) {
    console.error('Twilio credentials not configured');
    return c.json({ error: 'SMS service not configured' }, 503);
  }

  const phone = normalizePhone(rawPhone);
  if (!phone) {
    return c.json({ error: 'Enter a valid phone number' }, 400);
  }

  try {
    // One live code per number, and clear out anything expired while we are here.
    await db
      .prepare('DELETE FROM phone_verification_codes WHERE phone = ? OR expires_at < CURRENT_TIMESTAMP')
      .bind(phone)
      .run();

    const code = generateOtp(6);
    const codeHash = await hashToken(code + ':' + phone);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await db
      .prepare('INSERT INTO phone_verification_codes (id, phone, code_hash, expires_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), phone, codeHash, expiresAt)
      .run();

    const sent = await sendSms(smsConfig, phone, `${code} is your code. It expires in 10 minutes.`);
    if (!sent.ok) {
      return c.json({ error: sent.error }, sent.status as 502 | 503);
    }

    return c.json({ message: `Code sent to ${maskPhone(phone)}`, phone });
  } catch (error) {
    console.error('Phone code request error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

// Phone login - verify the code and sign in, creating the account on first use.
auth.post('/phone/verify', zValidator('json', phoneCodeVerifySchema), async (c) => {
  const { phone: rawPhone, code } = c.req.valid('json');
  const db = c.env.DB;

  const phone = normalizePhone(rawPhone);
  if (!phone) {
    return c.json({ error: 'Invalid code' }, 401);
  }

  const MAX_ATTEMPTS = 5;

  try {
    const record = await db
      .prepare(`SELECT id, code_hash, attempts FROM phone_verification_codes
                WHERE phone = ? AND expires_at > CURRENT_TIMESTAMP`)
      .bind(phone)
      .first<{ id: string; code_hash: string; attempts: number }>();

    if (!record) {
      return c.json({ error: 'Invalid code' }, 401);
    }

    // A 6-digit code is only safe with an attempt ceiling.
    if (record.attempts >= MAX_ATTEMPTS) {
      await db.prepare('DELETE FROM phone_verification_codes WHERE id = ?').bind(record.id).run();
      return c.json({ error: 'Too many attempts. Request a new code.' }, 429);
    }

    const codeHash = await hashToken(code + ':' + phone);
    if (codeHash !== record.code_hash) {
      await db
        .prepare('UPDATE phone_verification_codes SET attempts = attempts + 1 WHERE id = ?')
        .bind(record.id)
        .run();
      return c.json({ error: 'Invalid code' }, 401);
    }

    // Code is good and single-use.
    await db.prepare('DELETE FROM phone_verification_codes WHERE id = ?').bind(record.id).run();

    const pepper = c.env.PHONE_HASH_PEPPER;

    // If the caller is already signed in, this is "add my phone number to my
    // account", not "sign in" - attach it rather than creating a second account.
    const sessionCookie = getCookie(c, 'session_token');
    if (sessionCookie) {
      const session = await db
        .prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > CURRENT_TIMESTAMP')
        .bind(await hashToken(sessionCookie))
        .first<{ user_id: string }>();

      if (session) {
        const takenBy = await db
          .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
          .bind(phone, session.user_id)
          .first();
        if (takenBy) {
          return c.json({ error: 'That number is already on another account' }, 409);
        }

        const phoneHash = pepper ? await hashPhone(phone, pepper) : null;
        await db
          .prepare('UPDATE users SET phone = ?, phone_verified = TRUE, phone_hash = ? WHERE id = ?')
          .bind(phone, phoneHash, session.user_id)
          .run();

        const me = await db
          .prepare(`SELECT u.id, u.email, u.username, c.id as characterId
                    FROM users u LEFT JOIN characters c ON c.user_id = u.id
                    WHERE u.id = ?`)
          .bind(session.user_id)
          .first<{ id: string; email: string; username: string; characterId: string | null }>();

        return c.json({ data: { ...me, phone, needs_username_confirmation: false } });
      }
    }

    const existing = await db
      .prepare(`SELECT u.id, u.email, u.username, c.id as characterId
                FROM users u
                LEFT JOIN characters c ON c.user_id = u.id
                WHERE u.phone = ?`)
      .bind(phone)
      .first<{ id: string; email: string; username: string; characterId: string | null }>();

    let userId: string;
    let userData: { id: string; email: string; username: string; characterId: string | null; needs_username_confirmation: boolean };

    if (existing) {
      userId = existing.id;
      // Reaching here proves control of the number.
      await db.prepare('UPDATE users SET phone_verified = TRUE WHERE id = ?').bind(userId).run();
      userData = { ...existing, needs_username_confirmation: existing.username.startsWith('user') };
    } else {
      // First sign-in from this number: create the account the same way the
      // OAuth paths do, with a generated username the user is asked to confirm.
      const characterId = crypto.randomUUID();
      const email = `${crypto.randomUUID()}@phone.local`;
      const phoneHash = pepper ? await hashPhone(phone, pepper) : null;

      const opened = await openAccountFor(c.env, { email, emailProven: false, base: 'user' + phone.slice(-4) }, async (id, name) => db.batch([
        db.prepare(`INSERT INTO users (id, email, username, phone, phone_verified, phone_hash)
                    VALUES (?, ?, ?, ?, TRUE, ?)`)
          .bind(id, email, name, phone, phoneHash),
        await buildInitialCharacter(db, characterId, id, name, false),
        db.prepare('INSERT INTO trophies (character_id) VALUES (?)').bind(characterId),
      ]));
      userId = opened.id;
      const username = opened.username;

      userData = { id: userId, email, username, characterId, needs_username_confirmation: true };
    }

    const sessionToken = await createSession(db, userId);
    setCookie(c, 'session_token', sessionToken, {
      httpOnly: true,
      secure: c.req.url.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return c.json({ data: userData });
  } catch (error) {
    console.error('Phone verify error:', error);
    return c.json({ error: 'An internal error occurred' }, 500);
  }
});

export default auth;
