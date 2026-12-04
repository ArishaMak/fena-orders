import { ObjectId, type ClientSession } from 'mongodb';
import { AppError, type Collections, type OrderDoc } from '@fena/core';

export interface ListCursor {
  createdAt: Date;
  id: ObjectId;
}

export function encodeCursor(order: Pick<OrderDoc, 'createdAt' | '_id'>): string {
  return Buffer.from(
    JSON.stringify({ t: order.createdAt.getTime(), id: order._id.toHexString() }),
  ).toString('base64url');
}

export function decodeCursor(cursor: string): ListCursor {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      t: unknown;
      id: unknown;
    };
    if (
      typeof parsed.t !== 'number' ||
      typeof parsed.id !== 'string' ||
      !ObjectId.isValid(parsed.id)
    ) {
      throw new Error('shape');
    }
    return { createdAt: new Date(parsed.t), id: new ObjectId(parsed.id) };
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid cursor');
  }
}

export function ordersRepository(col: Collections) {
  return {
    async insert(order: OrderDoc, session: ClientSession): Promise<void> {
      await col.orders.insertOne(order, { session });
    },

    findByIdempotencyKey: (customerId: string, key: string): Promise<OrderDoc | null> =>
      col.orders.findOne({ customerId, idempotencyKey: key }),

    /** Ownership is part of the query: another customer's order simply does not exist (A3). */
    findForCustomer: (id: ObjectId, customerId: string): Promise<OrderDoc | null> =>
      col.orders.findOne({ _id: id, customerId }),

    /** Newest first; `(createdAt, _id)` keeps pagination stable under inserts and equal timestamps. */
    async listForCustomer(
      customerId: string,
      limit: number,
      cursor?: ListCursor,
    ): Promise<{ orders: OrderDoc[]; hasMore: boolean }> {
      const filter = cursor
        ? {
            customerId,
            $or: [
              { createdAt: { $lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
            ],
          }
        : { customerId };
      const rows = await col.orders
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      return { orders: rows.slice(0, limit), hasMore: rows.length > limit };
    },
  };
}
