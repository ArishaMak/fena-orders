import type { ClientSession, ObjectId } from 'mongodb';
import type { Collections } from '../db/client';
import type { OrderItemDoc } from '../db/types';

/**
 * Gives reserved units back (refund, expiry). Symmetric to the reservation, also for backorder
 * products whose stock went negative (A18). Fixed product order avoids write-conflict ping-pong.
 */
export async function returnOrderStock(
  col: Collections,
  items: ReadonlyArray<Pick<OrderItemDoc, 'productId' | 'quantity'>>,
  session: ClientSession,
): Promise<void> {
  const sorted = [...items].sort((a, b) => a.productId.localeCompare(b.productId));
  for (const item of sorted) {
    await col.products.updateOne(
      { _id: item.productId },
      { $inc: { inStock: item.quantity } },
      { session },
    );
  }
}

/**
 * Frees the coupon that THIS order redeemed (A15: only when the order expires unpaid).
 * Matching on `redeemedByOrderId` guarantees an unrelated, already-expired coupon is never revived.
 */
export async function releaseCoupon(
  col: Collections,
  customerId: string,
  orderId: ObjectId,
  session: ClientSession,
): Promise<boolean> {
  const res = await col.customers.updateOne(
    { _id: customerId },
    {
      $set: {
        'discountCoupons.$[c].expired': false,
        'discountCoupons.$[c].redeemedByOrderId': null,
      },
    },
    { session, arrayFilters: [{ 'c.redeemedByOrderId': orderId }] },
  );
  return res.modifiedCount === 1;
}
