import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { Bindings } from '../bindings';
import { authMiddleware } from './middleware/auth';
import type { AuthenticatedUser } from './middleware/auth';
import { buySlot, squareRequest } from '../core/slot-payments';

type App = {
  Bindings: Bindings;
  Variables: {
    user: AuthenticatedUser;
  };
};

// Slot pricing in cents (matches game.ts)
const SLOT_PRICES: Record<number, number> = {
  4: 500,   // $5
  5: 1000,  // $10
  6: 1500,  // $15
  7: 2000,  // $20
};

const payments = new Hono<App>();

// All routes require authentication
payments.use('*', authMiddleware);

// Get Square application ID for frontend
payments.get('/config', async (c) => {
  const applicationId = c.env.SQUARE_APPLICATION_ID;
  const locationId = c.env.SQUARE_LOCATION_ID;
  const environment = c.env.SQUARE_ENVIRONMENT || 'sandbox';

  // All of it or nothing: a card form that can't take the payment is worse than none.
  if (!applicationId || !locationId || !c.env.SQUARE_ACCESS_TOKEN) {
    return c.json({ error: 'Square payments not configured' }, 503);
  }

  return c.json({
    data: {
      applicationId,
      locationId,
      environment,
    }
  });
});

// Schema for creating a payment
const createPaymentSchema = z.object({
  sourceId: z.string().min(1), // Payment token from Square Web Payments SDK
  slotNumber: z.number().min(4).max(7),
  idempotencyKey: z.string().uuid(),
});

// Process payment for a character slot
payments.post('/slot-purchase', zValidator('json', createPaymentSchema), async (c) => {
  const user = c.get('user');
  const { sourceId, slotNumber, idempotencyKey } = c.req.valid('json');
  const db = c.env.DB;

  // Validate Square configuration
  if (!c.env.SQUARE_ACCESS_TOKEN || !c.env.SQUARE_LOCATION_ID) {
    return c.json({ error: 'Payment processing not configured' }, 503);
  }

  // Validate slot price
  const amountCents = SLOT_PRICES[slotNumber];
  if (!amountCents) {
    return c.json({ error: 'Invalid slot number' }, 400);
  }

  // Check if slot already purchased
  const existing = await db.prepare('SELECT id FROM character_slot_purchases WHERE user_id = ? AND slot_number = ?')
    .bind(user.id, slotNumber).first();

  if (existing) {
    return c.json({ error: 'Slot already purchased' }, 400);
  }

  // Check if previous slots are purchased (must buy in order)
  for (let i = 4; i < slotNumber; i++) {
    const prevSlot = await db.prepare('SELECT id FROM character_slot_purchases WHERE user_id = ? AND slot_number = ?')
      .bind(user.id, i).first();
    if (!prevSlot) {
      return c.json({ error: `Must purchase slot ${i} first` }, 400);
    }
  }

  const result = await buySlot(c.env, { userId: user.id, slotNumber, amountCents, sourceId, idempotencyKey });
  if (!result.ok) return c.json({ error: result.error }, result.status);

  return c.json({
    success: true,
    message: `Slot ${slotNumber} purchased successfully!`,
    data: {
      slotNumber,
      amountPaid: amountCents,
      paymentId: result.paymentId,
      receiptUrl: result.receiptUrl,
    }
  });
});

// Get user's payment history
payments.get('/history', async (c) => {
  const user = c.get('user');
  const db = c.env.DB;

  const purchases = await db.prepare(`
    SELECT slot_number, price_paid, transaction_id, payment_status, square_payment_id, created_at
    FROM character_slot_purchases
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).bind(user.id).all();

  return c.json({ data: purchases.results || [] });
});

// Verify a payment (for order confirmation)
const verifyPaymentSchema = z.object({
  paymentId: z.string().min(1),
});

payments.post('/verify', zValidator('json', verifyPaymentSchema), async (c) => {
  const { paymentId } = c.req.valid('json');

  if (!c.env.SQUARE_ACCESS_TOKEN) {
    return c.json({ error: 'Payment verification not configured' }, 503);
  }

  // Only the buyer's own. The Square account is shared with 8hues, so its other
  // payments are nobody's business here, and the id goes into a URL.
  const own = await c.env.DB.prepare('SELECT id FROM character_slot_purchases WHERE user_id = ? AND square_payment_id = ?')
    .bind(c.get('user').id, paymentId).first();
  if (!own) return c.json({ error: 'Payment not found' }, 404);

  try {
    const { payment } = await squareRequest(c.env, 'GET', `/payments/${paymentId}`);
    if (!payment) {
      return c.json({ error: 'Payment not found' }, 404);
    }

    return c.json({
      data: {
        id: payment.id,
        status: payment.status,
        amount: payment.amount_money?.amount?.toString(),
        currency: payment.amount_money?.currency,
        receiptUrl: payment.receipt_url,
        createdAt: payment.created_at,
      }
    });

  } catch (error: unknown) {
    console.error('Payment verification error:', error);
    return c.json({ error: 'Failed to verify payment' }, 500);
  }
});

export default payments;
