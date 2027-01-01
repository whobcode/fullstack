import type { Bindings } from "../bindings";

/**
 * Paying for a character slot.
 *
 * The card is held first, then the slot is recorded, and only then is the card
 * charged. So nobody can be charged for a slot they didn't get: if anything stops
 * before the slot is written, the hold is released, or lapses by itself.
 *
 * A row is 'authorized' between those last two steps. If Square never answers the
 * charge, the buyer keeps the slot and the cron asks again (settleSlotPayments).
 * Older rows marked 'pending' are slots given by hand; leave them alone.
 */

const SQUARE_API_URL = {
  sandbox: "https://connect.squareupsandbox.com/v2",
  production: "https://connect.squareup.com/v2",
};

/** How long a hold lasts if we never finish it. Square then cancels it. */
const HOLD = "PT24H";

export interface SquarePayment {
  id: string;
  status: string; // APPROVED (held) | COMPLETED | CANCELED | FAILED
  amount_money?: { amount: number; currency: string };
  receipt_url?: string;
  created_at?: string;
}

/**
 * Direct REST calls instead of the heavy SDK. No payment means Square said no.
 * Throws when there is no clear answer (network, 5xx), which is not a no.
 */
export async function squareRequest(
  env: Bindings,
  method: "GET" | "POST",
  endpoint: string,
  body?: Record<string, unknown>,
): Promise<{ payment?: SquarePayment; errors?: unknown }> {
  const baseUrl = env.SQUARE_ENVIRONMENT === "production" ? SQUARE_API_URL.production : SQUARE_API_URL.sandbox;
  const response = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.SQUARE_ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      "Square-Version": "2024-01-18",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status >= 500) throw new Error(`Square answered ${response.status}`);
  const result = (await response.json()) as { payment?: SquarePayment; errors?: unknown };
  return response.ok ? { payment: result.payment } : { errors: result.errors ?? response.status };
}

/** Let go of a hold. If this fails too, the hold lapses after HOLD. */
async function release(env: Bindings, endpoint: string, body: Record<string, unknown> = {}): Promise<void> {
  try {
    const { errors } = await squareRequest(env, "POST", endpoint, body);
    if (errors) console.error("Square would not release a hold:", JSON.stringify(errors));
  } catch (e) {
    console.error("Could not release a hold:", e);
  }
}

/** Charge a held card and say so on its row, or take the row back if the hold is gone. */
async function settle(env: Bindings, paymentId: string): Promise<{ state: "completed" | "gone" | "unknown"; receiptUrl?: string }> {
  try {
    let { payment, errors } = await squareRequest(env, "POST", `/payments/${paymentId}/complete`, {});
    // Refused can also mean already charged, so ask what became of it.
    if (!payment) ({ payment } = await squareRequest(env, "GET", `/payments/${paymentId}`));
    if (payment?.status === "COMPLETED") {
      await env.DB.prepare("UPDATE character_slot_purchases SET payment_status = 'completed' WHERE square_payment_id = ?").bind(paymentId).run();
      return { state: "completed", receiptUrl: payment.receipt_url };
    }
    if (payment?.status === "CANCELED" || payment?.status === "FAILED") {
      await env.DB.prepare("DELETE FROM character_slot_purchases WHERE square_payment_id = ? AND payment_status = 'authorized'").bind(paymentId).run();
      return { state: "gone" };
    }
    console.error(`Slot payment ${paymentId} not settled:`, payment?.status, JSON.stringify(errors));
  } catch (e) {
    console.error(`Slot payment ${paymentId} not settled:`, e);
  }
  return { state: "unknown" };
}

type Purchase = { userId: string; slotNumber: number; amountCents: number; sourceId: string; idempotencyKey: string };
type Outcome =
  | { ok: true; paymentId: string; receiptUrl?: string }
  | { ok: false; status: 400 | 500 | 502; error: string };

export async function buySlot(env: Bindings, p: Purchase): Promise<Outcome> {
  let payment: SquarePayment | undefined;
  try {
    const held = await squareRequest(env, "POST", "/payments", {
      source_id: p.sourceId,
      idempotency_key: p.idempotencyKey,
      amount_money: { amount: p.amountCents, currency: "USD" },
      autocomplete: false,
      delay_duration: HOLD,
      location_id: env.SQUARE_LOCATION_ID,
      note: `.shade character slot ${p.slotNumber} - User: ${p.userId}`,
      // Square allows 40 characters here, and a user id alone can take 36.
      reference_id: p.userId.slice(0, 40),
    });
    if (held.errors) console.error("Square refused a slot payment:", JSON.stringify(held.errors));
    payment = held.payment;
  } catch (e) {
    console.error("Square payment error:", e);
    await release(env, "/payments/cancel", { idempotency_key: p.idempotencyKey });
    return { ok: false, status: 502, error: "Square didn't answer. Your card was not charged. Please try again." };
  }
  if (payment?.status !== "APPROVED") {
    if (payment) await release(env, `/payments/${payment.id}/cancel`);
    return { ok: false, status: 400, error: "Your card was declined and not charged." };
  }

  const db = env.DB;
  try {
    await db
      .prepare(
        `INSERT INTO character_slot_purchases (user_id, slot_number, price_paid, transaction_id, payment_status, square_payment_id)
         VALUES (?, ?, ?, ?, 'authorized', ?)`,
      )
      .bind(p.userId, p.slotNumber, p.amountCents, p.idempotencyKey, payment.id)
      .run();
  } catch (e) {
    // Includes a second tab buying the same slot: UNIQUE (user_id, slot_number).
    // If the row did land after all, the cron finds the hold cancelled and removes it.
    console.error("Slot not recorded, releasing the hold:", e);
    await release(env, `/payments/${payment.id}/cancel`);
    return { ok: false, status: 500, error: "We couldn't open that slot. Your card was not charged." };
  }

  const { state, receiptUrl } = await settle(env, payment.id);
  if (state === "gone") return { ok: false, status: 400, error: "The payment didn't go through. Your card was not charged." };
  return { ok: true, paymentId: payment.id, receiptUrl };
}

/** Finish any charge Square didn't answer at the time. Returns how many are now decided. */
export async function settleSlotPayments(env: Bindings): Promise<number> {
  if (!env.SQUARE_ACCESS_TOKEN) return 0;
  // Not the last minute's: a purchase may still be in the middle of its own charge.
  const { results } = await env.DB.prepare(
    "SELECT square_payment_id AS id FROM character_slot_purchases WHERE payment_status = 'authorized' AND purchased_at < datetime('now', '-1 minute') LIMIT 20",
  ).all<{ id: string }>();
  let settled = 0;
  for (const { id } of results) if ((await settle(env, id)).state !== "unknown") settled++;
  return settled;
}
