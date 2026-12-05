import type { Db } from 'mongodb';
import { getCollections } from './client';

/**
 * Idempotent: safe to run on every startup (createIndexes is a no-op for identical specs).
 * Rationale for each index: docs/decisions.md, ADR-09.
 */
export async function ensureIndexes(db: Db): Promise<void> {
  const c = getCollections(db);

  await c.customers.createIndexes([{ key: { email: 1 }, name: 'email_unique', unique: true }]);

  await c.products.createIndexes([{ key: { category: 1 }, name: 'category' }]);

  await c.orders.createIndexes([
    // Customer order list with cursor pagination (newest first, _id as tie-breaker).
    { key: { customerId: 1, createdAt: -1, _id: -1 }, name: 'customer_list' },
    { key: { orderNumber: 1 }, name: 'order_number_unique', unique: true },
    {
      key: { customerId: 1, idempotencyKey: 1 },
      name: 'idempotency_unique',
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
    // Expiry scan: equality on status ($in pending/failed) + range on expiresAt.
    { key: { paymentStatus: 1, expiresAt: 1 }, name: 'expiry_scan' },
  ]);

  await c.payments.createIndexes([{ key: { orderId: 1, createdAt: -1 }, name: 'order_payments' }]);

  await c.outbox.createIndexes([
    { key: { status: 1, nextAttemptAt: 1 }, name: 'claim_queue' },
    // Reclaiming events whose worker died (lease expired).
    { key: { status: 1, lockedUntil: 1 }, name: 'lease_expiry' },
    { key: { dedupeKey: 1 }, name: 'dedupe_unique', unique: true },
    // Housekeeping: processed events disappear after 30 days. Dead events are kept for replay.
    {
      key: { processedAt: 1 },
      name: 'processed_ttl',
      expireAfterSeconds: 30 * 24 * 3600,
      partialFilterExpression: { status: 'processed' },
    },
  ]);

  await c.emails.createIndexes([
    { key: { dedupeKey: 1 }, name: 'dedupe_unique', unique: true },
    { key: { orderId: 1 }, name: 'order_emails' },
  ]);
}
