import { ObjectId, type ClientSession } from 'mongodb';
import type { Collections, OrderDoc, PaymentDoc } from '@fena/core';

export function paymentsRepository(col: Collections) {
  return {
    /** Append-only ledger: one row per payment attempt and per refund. */
    async record(
      order: Pick<OrderDoc, '_id' | 'customerId' | 'currency' | 'pricing'>,
      type: PaymentDoc['type'],
      status: PaymentDoc['status'],
      at: Date,
      session: ClientSession,
    ): Promise<void> {
      await col.payments.insertOne(
        {
          _id: new ObjectId(),
          orderId: order._id,
          customerId: order.customerId,
          type,
          status,
          amountMinor: order.pricing.totalMinor,
          currency: order.currency,
          createdAt: at,
        },
        { session },
      );
    },
  };
}
