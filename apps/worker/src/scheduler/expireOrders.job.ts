import type { Db, MongoClient } from 'mongodb';
import { applyOrderTransition, getCollections, withTransaction, type OrderDoc } from '@fena/core';

export interface ExpireOrdersJobOptions {
  batchSize?: number;
  now?: () => Date;
  reason?: string;
}

export interface ExpireOrdersRunResult {
  scanned: number;
  expiredCount: number;
  expiredOrderIds: string[];
}

const UNPAID_STATUSES: ReadonlyArray<OrderDoc['paymentStatus']> = ['pending', 'failed'];

export function createExpireOrdersJob(
  db: Db,
  client: MongoClient,
  options: ExpireOrdersJobOptions = {},
) {
  const col = getCollections(db);
  const batchSize = options.batchSize ?? 100;
  const nowFn = options.now ?? (() => new Date());
  const reason = options.reason ?? 'payment window elapsed';

  return async function runExpireOrders(overrideNow?: Date): Promise<ExpireOrdersRunResult> {
    const now = overrideNow ?? nowFn();

    // Uses the `expiry_scan` index: { paymentStatus: 1, expiresAt: 1 }
    const candidates = await col.orders
      .find(
        {
          paymentStatus: { $in: [...UNPAID_STATUSES] },
          expiresAt: { $lte: now },
        },
        {
          projection: { _id: 1 },
          sort: { expiresAt: 1, _id: 1 },
          limit: batchSize,
        },
      )
      .toArray();

    const expiredOrderIds: string[] = [];

    for (const candidate of candidates) {
      const transitioned = await withTransaction(client, async (session) => {
        return applyOrderTransition(col, {
          orderId: candidate._id,
          event: 'EXPIRE',
          deadline: 'reached',
          now,
          session,
          reason,
          extraSet: { expiredAt: now },
        });
      });

      if (transitioned) {
        expiredOrderIds.push(candidate._id.toHexString());
      }
    }

    return {
      scanned: candidates.length,
      expiredCount: expiredOrderIds.length,
      expiredOrderIds,
    };
  };
}
