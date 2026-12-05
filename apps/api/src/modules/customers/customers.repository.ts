import type { ClientSession, ObjectId } from 'mongodb';
import type { Collections, CustomerDoc } from '@fena/core';

export function customersRepository(col: Collections) {
  return {
    /** Emails are stored lower-case and trimmed (A2). */
    findByEmail: (email: string): Promise<CustomerDoc | null> =>
      col.customers.findOne({ email: email.trim().toLowerCase() }),

    /** Counted when a payment succeeds (A27). Refunds do not decrement it (A29). */
    async incrementCompleted(customerId: string, session: ClientSession): Promise<void> {
      await col.customers.updateOne(
        { _id: customerId },
        { $inc: { completedOrdersCount: 1 } },
        { session },
      );
    },

    /**
     * Single-use coupon (A14): flips `expired` only if it is still false, atomically.
     * Of two parallel orders using the same coupon exactly one matches.
     */
    async redeemCoupon(
      customerId: string,
      code: string,
      orderId: ObjectId,
      session: ClientSession,
    ): Promise<boolean> {
      const res = await col.customers.updateOne(
        { _id: customerId, discountCoupons: { $elemMatch: { code, expired: false } } },
        {
          $set: {
            'discountCoupons.$[c].expired': true,
            'discountCoupons.$[c].redeemedByOrderId': orderId,
          },
        },
        { session, arrayFilters: [{ 'c.code': code, 'c.expired': false }] },
      );
      return res.matchedCount === 1;
    },
  };
}
