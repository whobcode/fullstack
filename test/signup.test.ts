import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { DatabaseSync as Sqlite } from "node:sqlite";
import { asD1, freshDb, socialDb } from "./d1";
import auth from "../workers/src/api/auth";
import users from "../workers/src/api/users";
import { deletedEmailHash } from "../workers/src/core/account-deletion";

let game: DatabaseSync, hues: DatabaseSync, env: Record<string, unknown>;
const ME = { username: "Nightjar", email: "nightjar@example.test", password: "long enough" };

beforeEach(() => {
  const fresh = freshDb();
  game = fresh.sqlite;
  hues = new Sqlite(":memory:");
  hues.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, banned INTEGER)");
  env = { DB: fresh.db, HUES_DB: asD1(hues), SOCIAL_DB: asD1(socialDb()) };
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  auth.request(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, env);
const said = async (r: Response) => ({ status: r.status, ...(await r.json() as object) });
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
const people = () => game.prepare("SELECT id, email, username FROM users WHERE is_bot = 0").all() as { id: string; email: string; username: string }[];
const accounts = () => people().length;

describe("signing up on the game", () => {
  it("makes an account with a level-1 character, and signs in", async () => {
    const before = accounts();
    const r = await post("/register", ME);
    expect(r.status).toBe(201);
    expect(r.headers.get("set-cookie")).toMatch(/^session_token=.+HttpOnly/);
    expect(accounts()).toBe(before + 1);
    const { id } = people().find((u) => u.email === ME.email)!;
    expect(game.prepare("SELECT gamertag, level, xp, first_game_access_completed AS ready FROM characters WHERE user_id = ?").all(id).map((x) => ({ ...x }))).toEqual([{ gamertag: "Nightjar", level: 1, xp: 0, ready: 1 }]);
    expect(game.prepare("SELECT COUNT(*) AS n FROM trophies t JOIN characters c ON c.id = t.character_id WHERE c.user_id = ?").get(id)).toEqual({ n: 1 });
    const me = await users.request("/me", { headers: { Cookie: cookieOf(r) } }, env);
    expect((await me.json() as { data: object }).data).toMatchObject({ id, username: "Nightjar" });
  });

  it("tidies the email, so one address can't hold two accounts", async () => {
    expect((await post("/register", { ...ME, email: "  NightJar@Example.TEST " })).status).toBe(201);
    expect(people().map((u) => u.email)).toContain("nightjar@example.test");
    expect(await said(await post("/register", { ...ME, username: "Someone" }))).toMatchObject({ status: 409, field: "email" });
  });

  it("refuses a name that differs only by case, a bot's included", async () => {
    await post("/register", ME);
    expect(await said(await post("/register", { ...ME, email: "b@example.test", username: "NIGHTJAR" }))).toMatchObject({ status: 409, field: "username" });
    const bot = game.prepare("SELECT username FROM users WHERE is_bot = 1 LIMIT 1").get() as { username: string };
    expect(await said(await post("/register", { ...ME, email: "c@example.test", username: bot.username.toLowerCase() }))).toMatchObject({ status: 409, field: "username" });
  });

  it("says what is wrong, and with which field", async () => {
    for (const [change, field] of [[{ email: "nope" }, "email"], [{ username: "ab" }, "username"], [{ username: "no spaces" }, "username"], [{ password: "short" }, "password"], [{ password: "x".repeat(129) }, "password"]] as const) {
      const r = await said(await post("/register", { ...ME, ...change })) as unknown as { status: number; error: string; field: string };
      expect(r).toMatchObject({ status: 400, field });
      expect(typeof r.error).toBe("string");
    }
    expect(people().some((u) => u.email === ME.email)).toBe(false);
  });

  it("won't let anyone claim the address of an 8hues member who is still on the way over", async () => {
    const add = (id: string, email: string, banned = 0) => hues.prepare("INSERT INTO users VALUES (?, ?, ?)").run(id, email, banned);
    add("m1", " Member@Example.test ");
    expect(await said(await post("/register", { ...ME, email: "member@example.test" }))).toMatchObject({ status: 409, field: "email" });
    // The sync skips these two, so nothing else will ever make them an account.
    add("m2", "banned@example.test", 1);
    expect((await post("/register", { ...ME, email: "banned@example.test" })).status).toBe(201);
    add("m3", "back@example.test");
    game.prepare("INSERT INTO deleted_accounts (email_hash) VALUES (?)").run(await deletedEmailHash("back@example.test"));
    expect((await post("/register", { ...ME, username: "Back", email: "back@example.test" })).status).toBe(201);
  });

  it("makes nothing at all if 8hues can't be asked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    hues.exec("DROP TABLE users");
    const before = accounts();
    expect((await post("/register", ME)).status).toBe(500);
    expect(accounts()).toBe(before);
    vi.restoreAllMocks();
  });

  it("two people asking for the same name at once: one gets it, the other is told", async () => {
    const rs = await Promise.all([post("/register", ME), post("/register", { ...ME, email: "other@example.test" })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(people().filter((u) => u.username === ME.username)).toHaveLength(1);
  });
});

describe("logging in on the game", () => {
  beforeEach(async () => { await post("/register", ME); });

  it("takes an email or a name, whatever the case", async () => {
    for (const who of [ME.email, "NIGHTJAR@example.test", " Nightjar ", "nightjar"]) {
      const r = await post("/login", { email: who, password: ME.password });
      expect(r.status, who).toBe(200);
      expect(cookieOf(r)).toMatch(/^session_token=./);
      expect(JSON.stringify(await r.json())).not.toContain("password_hash");
    }
  });

  it("gives the same answer for a wrong password and nobody at all", async () => {
    const wrong = await said(await post("/login", { email: ME.email, password: "not this one" }));
    expect(wrong).toEqual({ status: 401, error: "Invalid credentials" });
    expect(await said(await post("/login", { email: "nobody", password: "not this one" }))).toEqual(wrong);
  });
});

describe("the limit on trying", () => {
  it("stops sign-ups, log-ins and emails from an address that has had its share", async () => {
    let left = 2;
    const limit = vi.fn(async () => ({ success: left-- > 0 }));
    env.AUTH_LIMITER = { limit };
    const from = { "cf-connecting-ip": "203.0.113.7" };
    expect((await post("/register", ME, from)).status).toBe(201);
    expect((await post("/login", { email: ME.email, password: ME.password }, from)).status).toBe(200);
    for (const path of ["/register", "/login", "/magic-link/request", "/password-reset/request"]) {
      expect(await said(await post(path, ME, from)), path).toMatchObject({ status: 429, error: expect.stringContaining("Wait a minute") });
    }
    expect(limit).toHaveBeenCalledWith({ key: "203.0.113.7" });
  });
});
