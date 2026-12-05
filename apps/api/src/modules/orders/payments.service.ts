import type { ObjectId } from 'mongodb';
import type { PayOrderRequest } from '@fena/shared';
import {
  AppError,
  applyOrderTransition,
  assertPayable,
  buildOutboxEvent,
  enqueueOutboxEvent,
  withTransaction,
  type Clock,
  type Database,
  type OrderDoc,
} from '@fena/core';
import { customersRepository } from '../customers/customers.repository';
import { ordersRepository } from './orders.repository';
import { paymentsRepository } from './payments.repository';

export interface PaymentResult {
  order: OrderDoc;
  /** True when nothing changed because the order was already paid (A26). */
  replayed: boolean;
}

/** Simulated payment: the caller chooses the outcome. No provider is involved. */
export function createPaymentsService({ database, clock }: { database: Database; clock: Clock }) {
  const { client, col } = database;
  const customers = customersRepository(col);
  const orders = ordersRepository(col);
  const payments = paymentsRepository(col);

  async function pay(
    id: ObjectId,
    email: string,
    outcome: PayOrderRequest['outcome'],
  ): Promise<PaymentResult> {
    const customer = await customers.findByEmail(email);
    const existing = customer ? await orders.findForCustomer(id, customer._id) : null;
    if (!customer || !existing) throw new AppError('ORDER_NOT_FOUND', 'Order not found');

    // A26: paying an already paid order is a harmless repeat, not an error.
    if (existing.paymentStatus === 'paid' && outcome === 'success') {
      return { order: existing, replayed: true };
    }
    // Cheap early rejection with the precise error (also covers "scheduler has not run yet", A24).
    assertPayable(existing.paymentStatus, existing.expiresAt, clock.now());

    const success = outcome === 'success';

    return withTransaction(client, async (session): Promise<PaymentResult> => {
      const now = clock.now(); // re-read on every attempt: the deadline check must use fresh time
      const updated = await applyOrderTransition(col, {
        orderId: id,
        customerId: customer._id,
        event: success ? 'PAYMENT_SUCCEEDED' : 'PAYMENT_FAILED',
        deadline: 'before',
        now,
        session,
        reason: success ? 'payment succeeded' : 'payment failed',
        ...(success && { extraSet: { paidAt: now } }),
      });

      if (!updated) {
        // Lost a race (pay vs pay, pay vs expire) or the deadline passed. Explain from fresh state.
        const current = await col.orders.findOne(
          { _id: id, customerId: customer._id },
          { session },
        );
        if (!current) throw new AppError('ORDER_NOT_FOUND', 'Order not found');
        if (current.paymentStatus === 'paid' && success) return { order: current, replayed: true };
        assertPayable(current.paymentStatus, current.expiresAt, now); // throws ORDER_EXPIRED / INVALID_STATE_TRANSITION
        throw new AppError('CONFLICT', 'The order was modified concurrently, please retry');
      }

      await payments.record(updated, 'payment', success ? 'succeeded' : 'failed', now, session);

      if (success) {
        await customers.incrementCompleted(customer._id, session);
        // Same transaction as the status change: the email can never be lost, and never delays payment.
        await enqueueOutboxEvent(
          col,
          session,
          buildOutboxEvent(
            'OrderPaid',
            updated._id,
            {
              orderId: updated._id.toHexString(),
              orderNumber: updated.orderNumber,
              to: updated.customerEmail,
            },
            now,
          ),
        );
      }
      return { order: updated, replayed: false };
    });
  }

  return { pay };
}
