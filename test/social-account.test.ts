import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asD1, freshDb, socialDb } from "./d1";
import auth from "../workers/src/api/auth";
import game from "../workers/src/api/game";
import users from "../workers/src/api/users";
import type { Bindings } from "../workers/src/bindings";
import { matchNamesToSocial, openAccountFor } from "../workers/src/core/social-account";
import { hashToken } from "../workers/src/lib/session";
import { verifyPassword as socialVerify } from "../social/src/auth";
import { syncMembers } from "../social/src/sync";

// Workers has this and Node doesn't; social/src/auth.ts compares with it.
(crypto.subtle as unknown as { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => boolean }).timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));

let g: DatabaseSync, s: DatabaseSync, env: Bindings;
const ME = { username: "Nightjar", email: "nightjar@example.test", password: "long enough" };

beforeEach(() => {
  const fresh = freshDb();
  g = fresh.sqlite;
  s = socialDb();
  const hues = new DatabaseSync(":memory:");
  hues.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, banned INTEGER)");
  env = { DB: fresh.db, HUES_DB: asD1(hues), SOCIAL_DB: asD1(s) } as unknown as Bindings;
});

type Row = Record<string, unknown>;
const one = (db: DatabaseSync, sql: string, ...args: string[]) => ({ ...(db.prepare(sql).get(...args) as Row) });
const inGame = (email = ME.email) => one(g, "SELECT id, username, password_hash FROM users WHERE email = ?", email);
const onSocial = (email = ME.email) => one(s, "SELECT * FROM users WHERE email = ?", email);
const addGame = (id: string, username: string, bot = 0) => g.prepare("INSERT INTO users (id, email, username, is_bot) VALUES (?, ?, ?, ?)").run(id, `${id}@example.test`, username, bot);
const addSocial = (id: string, username: string, kind = "human") => s.prepare("INSERT INTO users (id, username, display_name, email, kind) VALUES (?, ?, ?, ?, ?)").run(id, username, username, `${id}@example.test`, kind);
const nameOf = (id: string) => one(g, "SELECT username FROM users WHERE id = ?", id).username;
const post = (path: string, body: unknown, cookie = "") =>
  auth.request(path, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) }, env);
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
const magicLink = async (email: string, token = "tok") =>
  g.prepare("INSERT INTO magic_link_tokens (id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)").run(token, email, await hashToken(token), new Date(Date.now() + 6e4).toISOString());
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("opening an account from the game", () => {
  it("opens the social one under the same id, name and password, hidden until they sign in there", async () => {
    expect((await post("/register", ME)).status).toBe(201);
    const social = onSocial();
    expect(social).toMatchObject({ id: inGame().id, username: "Nightjar", source: "shade", source_id: inGame().id, activated: 0, kind: "human" });
    expect(await socialVerify(ME.password, social.password_hash as string, social.password_salt as string)).toBe(true);
    expect(await socialVerify("not this one", social.password_hash as string, social.password_salt as string)).toBe(false);
  });

  it("won't take a name or address the social side already has", async () => {
    addSocial("a", "Taken");
    expect(await (await post("/register", { ...ME, username: "taken" })).json()).toMatchObject({ field: "username" });
    expect(await (await post("/register", { ...ME, email: "a@example.test" })).json()).toMatchObject({ field: "email" });
    expect(await (await post("/register", { ...ME, username: "sixteen_letters_" })).json()).toMatchObject({ field: "username" });
    expect(onSocial()).toEqual({});
  });

  it("leaves nothing on either side if one of them fails", async () => {
    quiet();
    g.exec("CREATE TRIGGER no BEFORE INSERT ON trophies BEGIN SELECT RAISE(ABORT, 'no'); END");
    expect((await post("/register", ME)).status).toBe(500);
    expect([inGame(), onSocial()]).toEqual([{}, {}]);
    g.exec("DROP TRIGGER no");
    s.exec("DROP TABLE users");
    expect((await post("/register", ME)).status).toBe(500);
    expect(inGame()).toEqual({});
  });

  it("an emailed link opens both, or joins the social account that address already has", async () => {
    await magicLink("new.person@example.test");
    const r = await (await post("/magic-link/verify", { token: "tok" })).json() as { data: { id: string; username: string } };
    expect(onSocial("new.person@example.test")).toMatchObject({ id: r.data.id, username: "newperson", activated: 0 });

    addSocial("mine", "Wren");
    await magicLink("mine@example.test", "tok2");
    expect((await (await post("/magic-link/verify", { token: "tok2" })).json() as { data: object }).data).toMatchObject({ id: "mine", username: "Wren" });
    expect(g.prepare("SELECT COUNT(*) AS n FROM characters WHERE user_id = 'mine'").get()).toEqual({ n: 1 });
  });

  it("is left alone by the social side's own member sync", async () => {
    await post("/register", ME);
    await magicLink("nopass@example.test");
    await post("/magic-link/verify", { token: "tok" });
    const before = s.prepare("SELECT * FROM users ORDER BY id").all();
    const hues = new DatabaseSync(":memory:");
    hues.exec("CREATE TABLE users (id TEXT, email TEXT, handle TEXT, pass_hash TEXT, pass_salt TEXT, passkey_only INTEGER, banned INTEGER, created_at INTEGER)");
    // A finished sync has no work to do, and this one has never heard of either of them.
    const ran = await syncMembers({ DB: asD1(s), SHADE_DB: env.DB, HUES_DB: asD1(hues) } as never);
    expect(ran).toMatchObject({ imported: 0, removed: 0, passwordsUpdated: 0, failedSources: [] });
    expect(s.prepare("SELECT * FROM users ORDER BY id").all()).toEqual(before);
  });

  it("never hands over a social account on an address nobody proved", async () => {
    addSocial("theirs", "Wren");
    const write = vi.fn();
    await expect(openAccountFor(env, { email: "theirs@example.test", emailProven: false, base: "x" }, write)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("names", () => {
  it("become the social one, and the old one still logs in and finds the profile", async () => {
    await post("/register", ME);
    const id = inGame().id as string;
    s.prepare("UPDATE users SET username = 'Wren' WHERE id = ?").run(id);
    expect(await matchNamesToSocial(env)).toBe(1);
    expect(nameOf(id)).toBe("Wren");
    expect(await matchNamesToSocial(env)).toBe(0);
    for (const who of ["wren", "Nightjar", "nightjar", ME.email]) expect((await post("/login", { email: who, password: ME.password })).status, who).toBe(200);
    // The gamertag is the character's, so it stays. The old account name is looked up last.
    g.prepare("UPDATE characters SET gamertag = 'truest' WHERE user_id = ?").run(id);
    const cookie = cookieOf(await post("/login", { email: "wren", password: ME.password }));
    const profile = await game.request("/profile/nightjar", { headers: { Cookie: cookie } }, env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(JSON.stringify(await profile.json())).toContain("Wren");
    expect(g.prepare("SELECT gamertag FROM characters WHERE user_id = ?").get(id)).toEqual({ gamertag: "truest" });
    // Nobody else can become them.
    expect(await (await post("/register", { ...ME, email: "b@example.test" })).json()).toMatchObject({ field: "username" });
  });

  it("can be swapped or passed along, a bot steps aside, and a stranger is left alone", async () => {
    quiet();
    for (const [id, name, social] of [["a", "Ann", "Bob"], ["b", "Bob", "Ann"], ["c", "Cal", "Dee"], ["e", "Eve", "Roy"], ["f", "Fay", "FAY"], ["h", "Hal", "Ivy"], ["j", "Jen", "Hal"]]) { addGame(id, name); addSocial(id, social); }
    addGame("bot", "Dee", 1);
    addGame("loner", "Roy");
    addGame("ivy", "Ivy");
    expect(await matchNamesToSocial(env)).toBe(4);
    // Hal waits for Ivy, so Jen has to wait for Hal.
    expect(Object.fromEntries(["a", "b", "c", "bot", "e", "loner", "f", "h", "j"].map((id) => [id, nameOf(id)]))).toEqual({ a: "Bob", b: "Ann", c: "Dee", bot: "Dee1", e: "Eve", loner: "Roy", f: "FAY", h: "Hal", j: "Jen" });
    expect(g.prepare("SELECT username, user_id FROM former_usernames").all().map((r) => ({ ...r }))).toEqual([{ username: "Cal", user_id: "c" }]);
  });

  it("ignores the social side's own bots, and can't be changed in the game", async () => {
    const r = await post("/register", ME);
    addSocial("news", "worldnews", "news");
    expect(await matchNamesToSocial(env)).toBe(0);
    const put = await users.request("/me", { method: "PUT", headers: { "Content-Type": "application/json", Cookie: cookieOf(r) }, body: JSON.stringify({ username: "Other" }) }, env);
    expect(put.status).toBe(409);
    expect(inGame().username).toBe("Nightjar");
  });

  it("logs in as before while the table of old names is still landing", async () => {
    quiet();
    await post("/register", ME);
    g.exec("DROP TABLE former_usernames");
    expect((await post("/login", { email: "Nightjar", password: ME.password })).status).toBe(200);
    expect((await post("/login", { email: "nobody", password: ME.password })).status).toBe(401);
  });
});

describe("passwords", () => {
  const works = async (password: string) => { const u = onSocial(); return socialVerify(password, u.password_hash as string, u.password_salt as string); };

  it("set in the game are set on the social side, which is signed out", async () => {
    const cookie = cookieOf(await post("/register", ME));
    s.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('x', ?, 9999999999)").run(onSocial().id as string);
    expect((await post("/password/change", { currentPassword: "wrong one!", newPassword: "another good one" }, cookie)).status).toBe(401);
    expect(await works(ME.password)).toBe(true);
    expect((await post("/password/change", { currentPassword: ME.password, newPassword: "another good one" }, cookie)).status).toBe(200);
    expect([await works("another good one"), onSocial().pw_synced]).toEqual([true, 0]);
    expect(s.prepare("SELECT COUNT(*) AS n FROM sessions").get()).toEqual({ n: 0 });

    const token = crypto.randomUUID();
    await magicLink(ME.email, token);
    expect((await post("/password-reset/reset", { token, password: "a third good one" })).status).toBe(200);
    expect(await works("a third good one")).toBe(true);
    expect((await post("/login", { email: ME.email, password: "a third good one" })).status).toBe(200);
  });

  it("don't change at all if the social side can't be reached", async () => {
    quiet();
    const cookie = cookieOf(await post("/register", ME));
    s.exec("DROP TABLE sessions");
    expect((await post("/password/change", { currentPassword: ME.password, newPassword: "another good one" }, cookie)).status).toBe(500);
    expect((await post("/login", { email: ME.email, password: ME.password })).status).toBe(200);
    expect(await works(ME.password)).toBe(true);
  });

  it("can't be created from an open session alone", async () => {
    await magicLink("nopass@example.test");
    const cookie = cookieOf(await post("/magic-link/verify", { token: "tok" }));
    expect((await post("/password/change", { newPassword: "another good one" }, cookie)).status).toBe(409);
  });
});
