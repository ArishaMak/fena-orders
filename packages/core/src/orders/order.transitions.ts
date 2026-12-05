import type { ClientSession, Document, Filter, ObjectId } from 'mongodb';
import type { Collections } from '../db/client';
import type { OrderDoc } from '../db/types';
import {
  orderStatusFor,
  sourceStatusesFor,
  targetStatusFor,
  type PaymentEvent,
} from './order.state-machine';

export interface ApplyTransitionArgs {
  orderId: ObjectId;
  event: PaymentEvent;
  now: Date;
  session: ClientSession;
  /** Restrict to one customer's order (API calls). The scheduler omits it. */
  customerId?: string;
  /**
   * 'before'  = only while now <  expiresAt (payments, A24)
   * 'reached' = only once  now >= expiresAt (expiry job, A42)
   * omitted   = no time condition (refunds, A36)
   */
  deadline?: 'before' | 'reached';
  reason?: string;
  /** Extra fields set together with the transition, e.g. `{ paidAt: now }`. */
  extraSet?: Record<string, Date | string | number>;
}

/**
 * THE conditional (compare-and-set) status update shared by API and worker (ADR-03, ADR-06).
 *
 * The filter lists the statuses from which `event` is legal (derived from the state machine),
 * so of two racing writers exactly one matches and the other gets `null`. The audit entry's
 * `from` is read from the document itself inside the update pipeline, so it is always the
 * status that was really replaced, never a stale value read earlier.
 *
 * Returns the updated order, or `null` when the order was not in a source status (or the time
 * condition failed). The caller decides how to explain `null` after re-reading the order.
 */
export async function applyOrderTransition(
  col: Collections,
  args: ApplyTransitionArgs,
): Promise<OrderDoc | null> {
  const { orderId, event, now, session, customerId, deadline, reason, extraSet } = args;
  const to = targetStatusFor(event);

  const filter: Filter<OrderDoc> = {
    _id: orderId,
    paymentStatus: { $in: sourceStatusesFor(event) },
    ...(customerId !== undefined && { customerId }),
    ...(deadline === 'before' && { expiresAt: { $gt: now } }),
    ...(deadline === 'reached' && { expiresAt: { $lte: now } }),
  };

  const historyEntry: Document = {
    from: '$paymentStatus', // value BEFORE this update (pipeline stages read the input document)
    to,
    at: now,
    ...(reason !== undefined && { reason: { $literal: reason } }),
  };

  const pipeline: Document[] = [
    {
      $set: {
        ...extraSet,
        paymentStatus: to,
        orderStatus: orderStatusFor(to),
        updatedAt: now,
        version: { $add: ['$version', 1] },
        statusHistory: { $concatArrays: ['$statusHistory', [historyEntry]] },
      },
    },
  ];

  return col.orders.findOneAndUpdate(filter, pipeline, { session, returnDocument: 'after' });
}
