import type { ObjectId } from 'mongodb';
import type { Database } from '../db/client';
import { withTransaction } from '../db/transaction';
import { sourceStatusesFor } from './order.state-machine';
import { applyOrderTransition } from './order.transitions';
import { releaseCoupon, returnOrderStock } from './order.release';
import { buildOutboxEvent, enqueueOutboxEvent } from './outbox';

/**
 * Expires ONE order in its own short transaction (7.2).
 *
 * Returns true if this call expired it, false if somebody else got there first or the order was
 * paid in the meantime. The conditional update is the only gate: everything after it (stock,
 * coupon, counter, outbox) runs only for the winner, so running the job twice, or on two
 * instances at once, changes nothing the second time.
 */
export async function expireOrder(
  database: Database,
  orderId: ObjectId,
  now: Date,
): Promise<boolean> {
  const { client, col } = database;
  return withTransaction(client, async (session) => {
    const expired = await applyOrderTransition(col, {
      orderId,
      event: 'EXPIRE',
      deadline: 'reached',
      now,
      session,
      reason: 'payment window elapsed',
      extraSet: { expiredAt: now },
    });
    if (!expired) return false;

    await returnOrderStock(col, expired.items, session);
    if (expired.coupon) await releaseCoupon(col, expired.customerId, expired._id, session);
    await col.customers.updateOne(
      { _id: expired.customerId },
      { $inc: { abandonedOrdersCount: 1 } },
      { session },
    );
    await enqueueOutboxEvent(
      col,
      session,
      buildOutboxEvent(
        'OrderExpired',
        expired._id,
        {
          orderId: expired._id.toHexString(),
          orderNumber: expired.orderNumber,
          to: expired.customerEmail,
        },
        now,
      ),
    );
    return true;
  });
}

export interface ExpireDueOptions {
  now: Date;
  batchSize: number;
  /** Upper bound per run so a huge backlog cannot monopolise the worker. */
  maxBatches?: number;
  /** Orders expired in parallel inside a batch. */
  concurrency?: number;
  /** Injectable for tests (failure isolation). */
  expire?: (orderId: ObjectId, now: Date) => Promise<boolean>;
  onError?: (orderId: ObjectId, err: unknown) => void;
}

export interface ExpireStats {
  scanned: number;
  expired: number;
  /** Lost the race (paid or expired by another instance between scan and update). */
  skipped: number;
  failed: number;
}

/**
 * One scheduler tick: finds overdue unpaid orders via the `expiry_scan` index and expires them
 * in batches. One failing order never blocks the others and is not retried within the same run.
 */
export async function expireDueOrders(
  database: Database,
  opts: ExpireDueOptions,
): Promise<ExpireStats> {
  const { now, batchSize, maxBatches = 10, concurrency = 4 } = opts;
  const expire = opts.expire ?? ((id: ObjectId, at: Date) => expireOrder(database, id, at));
  const stats: ExpireStats = { scanned: 0, expired: 0, skipped: 0, failed: 0 };
  const failedIds: ObjectId[] = [];

  for (let batch = 0; batch < maxBatches; batch++) {
    const due = await database.col.orders
      .find(
        {
          paymentStatus: { $in: sourceStatusesFor('EXPIRE') },
          expiresAt: { $lte: now },
          ...(failedIds.length > 0 && { _id: { $nin: failedIds } }),
        },
        { projection: { _id: 1 } },
      )
      .sort({ expiresAt: 1 })
      .limit(batchSize)
      .toArray();
    if (due.length === 0) break;
    stats.scanned += due.length;

    for (let i = 0; i < due.length; i += concurrency) {
      await Promise.all(
        due.slice(i, i + concurrency).map(async ({ _id }) => {
          try {
            if (await expire(_id, now)) stats.expired++;
            else stats.skipped++;
          } catch (err) {
            stats.failed++;
            failedIds.push(_id);
            opts.onError?.(_id, err);
          }
        }),
      );
    }
    if (due.length < batchSize) break;
  }
  return stats;
}
