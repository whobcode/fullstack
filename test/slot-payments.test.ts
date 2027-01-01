import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { freshDb, newCharacter } from "./d1";
import game from "../workers/src/api/game";
import payments from "../workers/src/api/payments";
import { settleSlotPayments } from "../workers/src/core/slot-payments";
import { hashToken } from "../workers/src/lib/session";

// A stand-in for Square that keeps each payment's state, so a test can ask the one
// question that matters: was the card charged, and does the buyer have the slot?
let db: DatabaseSync, env: any, userId: string, held: Map<string, string>, calls: string[];
let fail: (path: string) => "down" | "lost" | "refuse" | undefined;

beforeEach(async () => {
  const fresh = freshDb();
  db = fresh.sqlite;
  ({ userId } = newCharacter(db));
  db.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ('s', ?, ?, '2999-01-01T00:00:00Z')").run(userId, await hashToken("t"));
  env = { DB: fresh.db, SQUARE_ACCESS_TOKEN: "test", SQUARE_APPLICATION_ID: "app", SQUARE_LOCATION_ID: "loc" };
  held = new Map();
  calls = [];
  fail = () => undefined;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.replace("https://connect.squareupsandbox.com/v2", "");
    calls.push(`${init.method} ${path}`);
    const how = fail(path);
    if (how === "down") throw new Error("network");
    if (how === "refuse") return Response.json({ errors: [{ code: "CARD_DECLINED" }] }, { status: 402 });
    const body = init.body ? JSON.parse(init.body as string) : {};
    const [, , id, verb] = path.split("/");
    let key = id;
    if (path === "/payments") {
      expect(body.autocomplete).toBe(false);
      held.set((key = body.idempotency_key), "APPROVED");
    } else if (path === "/payments/cancel") {
      held.set((key = body.idempotency_key), "CANCELED");
    } else if (verb) {
      if (held.get(id) !== "APPROVED") return Response.json({ errors: [{ code: "BAD_REQUEST" }] }, { status: 400 });
      held.set(id, verb === "complete" ? "COMPLETED" : "CANCELED");
    }
    if (how === "lost") throw new Error("answer lost");
    return Response.json({ payment: { id: key, status: held.get(key) } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const KEY = "11111111-1111-4111-8111-111111111111";
const headers = { "Content-Type": "application/json", Cookie: "session_token=t" };
const post = (path: string, body: unknown, app: { request: typeof payments.request } = payments) =>
  app.request(path, { method: "POST", headers, body: JSON.stringify(body) }, env, { waitUntil() {}, passThroughOnException() {}, props: {} } as never);
const buy = (slotNumber = 4) => post("/slot-purchase", { sourceId: "card", slotNumber, idempotencyKey: KEY });
const slots = () => (db.prepare("SELECT slot_number AS n, payment_status AS s FROM character_slot_purchases WHERE user_id = ?").all(userId) as { n: number; s: string }[]).map((r) => `${r.n} ${r.s}`);
const later = () => db.exec("UPDATE character_slot_purchases SET purchased_at = datetime('now', '-5 minutes')");

describe("buying a slot", () => {
  it("charges the card and opens the slot", async () => {
    expect((await buy()).status).toBe(200);
    expect(held.get(KEY)).toBe("COMPLETED");
    expect(slots()).toEqual(["4 completed"]);
  });

  it("never charges when the slot can't be recorded", async () => {
    db.exec("CREATE TRIGGER broken BEFORE INSERT ON character_slot_purchases BEGIN SELECT RAISE(ABORT, 'disk'); END");
    expect((await buy()).status).toBe(500);
    expect(held.get(KEY)).toBe("CANCELED");
    expect(slots()).toEqual([]);
  });

  it("gives nothing for a declined card", async () => {
    fail = () => "refuse";
    expect((await buy()).status).toBe(400);
    expect(slots()).toEqual([]);
  });

  it("releases a hold whose answer never came back", async () => {
    fail = (path) => (path === "/payments" ? "lost" : undefined);
    expect((await buy()).status).toBe(502);
    expect(held.get(KEY)).toBe("CANCELED");
    expect(slots()).toEqual([]);
  });

  it.each(["down", "lost"] as const)("keeps the slot when the charge gets no answer (%s), and the cron finishes it", async (how) => {
    fail = (path) => (path.endsWith("/complete") ? how : undefined);
    expect((await buy()).status).toBe(200);
    expect(slots()).toEqual(["4 authorized"]);
    fail = () => undefined;
    expect(await settleSlotPayments(env)).toBe(0); // too soon
    later();
    expect(await settleSlotPayments(env)).toBe(1);
    expect(held.get(KEY)).toBe("COMPLETED");
    expect(slots()).toEqual(["4 completed"]);
  });

  it("takes the slot back if the hold lapsed uncharged", async () => {
    fail = (path) => (path.endsWith("/complete") ? "down" : undefined);
    await buy();
    fail = () => undefined;
    held.set(KEY, "CANCELED");
    later();
    await settleSlotPayments(env);
    expect(slots()).toEqual([]);
  });

  it("leaves slots given by hand alone", async () => {
    db.prepare("INSERT INTO character_slot_purchases (user_id, slot_number, price_paid) VALUES (?, 4, 0)").run(userId);
    later();
    await settleSlotPayments(env);
    expect(slots()).toEqual(["4 pending"]);
    expect(calls).toEqual([]);
  });

  it("sells them in order, once each", async () => {
    expect((await buy(5)).status).toBe(400);
    await buy();
    expect((await buy()).status).toBe(400);
    expect(calls.filter((c) => c === "POST /payments")).toHaveLength(1);
  });
});

it("has no way to open a slot without paying", async () => {
  expect((await post("/slots/purchase", { slotNumber: 4 }, game as unknown as typeof payments)).status).toBe(404);
  expect(slots()).toEqual([]);
});

it("only looks up the buyer's own payments", async () => {
  for (const paymentId of ["someone-elses", "../customers"]) expect((await post("/verify", { paymentId })).status).toBe(404);
  expect(calls).toEqual([]);
  await buy();
  expect((await post("/verify", { paymentId: KEY })).status).toBe(200);
});

it("offers no card form until every setting is there", async () => {
  const config = () => payments.request("/config", { headers }, env);
  expect((await config()).status).toBe(200);
  delete env.SQUARE_ACCESS_TOKEN;
  expect((await config()).status).toBe(503);
});
