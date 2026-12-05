import type { ObjectId } from 'mongodb';
import {
  AppError,
  applyOrderTransition,
  buildOutboxEvent,
  enqueueOutboxEvent,
  transition,
  withTransaction,
  type Clock,
  type Database,
  type OrderDoc,
} from '@fena/core';
import { customersRepository } from '../customers/customers.repository';
import { productsRepository } from '../products/products.repository';
import { ordersRepository } from './orders.repository';
import { paymentsRepository } from './payments.repository';

/** Full refunds only (7.4). Simulated: completes immediately. */
export function createRefundsService({ database, clock }: { database: Database; clock: Clock }) {
  const { client, col } = database;
  const customers = customersRepository(col);
  const products = productsRepository(col);
  const orders = ordersRepository(col);
  const payments = paymentsRepository(col);

  async function refund(id: ObjectId, email: string): Promise<OrderDoc> {
    const customer = await customers.findByEmail(email);
    const existing = customer ? await orders.findForCustomer(id, customer._id) : null;
    if (!customer || !existing) throw new AppError('ORDER_NOT_FOUND', 'Order not found');

    // Early rejection with the precise code (ALREADY_REFUNDED / INVALID_STATE_TRANSITION).
    transition(existing.paymentStatus, 'REFUND', clock.now());

    return withTransaction(client, async (session) => {
      const now = clock.now();
      const updated = await applyOrderTransition(col, {
        orderId: id,
        customerId: customer._id,
        event: 'REFUND',
        now,
        session,
        reason: 'full refund',
        extraSet: { refundedAt: now }, // no deadline condition: refunds have no time limit (A36)
      });

      if (!updated) {
        const current = await col.orders.findOne(
          { _id: id, customerId: customer._id },
          { session },
        );
        if (!current) throw new AppError('ORDER_NOT_FOUND', 'Order not found');
        transition(current.paymentStatus, 'REFUND', now); // throws ALREADY_REFUNDED etc.
        throw new AppError('CONFLICT', 'The order was modified concurrently, please retry');
      }

      // Only the winner of the conditional update reaches this point, so stock is returned exactly once.
      const byProduct = [...updated.items].sort((a, b) => a.productId.localeCompare(b.productId));
      for (const item of byProduct)
        await products.returnStock(item.productId, item.quantity, session);

      await payments.record(updated, 'refund', 'succeeded', now, session);
      await enqueueOutboxEvent(
        col,
        session,
        buildOutboxEvent(
          'OrderRefunded',
          updated._id,
          {
            orderId: updated._id.toHexString(),
            orderNumber: updated.orderNumber,
            to: updated.customerEmail,
          },
          now,
        ),
      );
      // A15: the coupon is NOT restored on refund (the benefit was used).
      // A29: completedOrdersCount is NOT decremented.
      return updated;
    });
  }

  return { refund };
}
