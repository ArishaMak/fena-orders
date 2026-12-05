import type { OrderStatus, PaymentStatus } from '@fena/shared';
import { AppError } from '../errors';
import type { StatusHistoryEntry } from '../db/types';

/**
 * The ONLY place where payment-status transitions are defined (ADR-06).
 * Services call `transition()`; database filters for conditional updates are derived from the
 * same table via `sourceStatusesFor()`, so code and queries cannot drift apart.
 */
export type PaymentEvent = 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'EXPIRE' | 'REFUND';

export const PAYMENT_EVENTS: readonly PaymentEvent[] = [
  'PAYMENT_SUCCEEDED',
  'PAYMENT_FAILED',
  'EXPIRE',
  'REFUND',
];

const OPEN_TRANSITIONS: Partial<Record<PaymentEvent, PaymentStatus>> = {
  PAYMENT_SUCCEEDED: 'paid',
  PAYMENT_FAILED: 'failed', // a failed attempt does not close the order; retry is allowed (A22)
  EXPIRE: 'expired',
};

const TRANSITIONS: Record<PaymentStatus, Partial<Record<PaymentEvent, PaymentStatus>>> = {
  pending: OPEN_TRANSITIONS,
  failed: OPEN_TRANSITIONS,
  paid: { REFUND: 'refunded' },
  expired: {}, // terminal
  refunded: {}, // terminal
};

const ORDER_STATUS_BY_PAYMENT: Record<PaymentStatus, OrderStatus> = {
  pending: 'created',
  failed: 'created',
  paid: 'confirmed',
  expired: 'cancelled',
  refunded: 'refunded',
};

export const orderStatusFor = (status: PaymentStatus): OrderStatus =>
  ORDER_STATUS_BY_PAYMENT[status];

export const isTerminal = (status: PaymentStatus): boolean =>
  Object.keys(TRANSITIONS[status]).length === 0;

export const canTransition = (from: PaymentStatus, event: PaymentEvent): boolean =>
  TRANSITIONS[from][event] !== undefined;

/** Statuses from which `event` is allowed. Use as `{ paymentStatus: { $in: ... } }` in updates. */
export function sourceStatusesFor(event: PaymentEvent): PaymentStatus[] {
  return (Object.keys(TRANSITIONS) as PaymentStatus[]).filter((s) => canTransition(s, event));
}

/**
 * Target status of an event. Every allowed source status must lead to the same target, which is
 * what lets a single conditional update express "move any of these statuses to that one".
 */
export function targetStatusFor(event: PaymentEvent): PaymentStatus {
  const targets = new Set(sourceStatusesFor(event).map((s) => TRANSITIONS[s][event]));
  const [only] = [...targets];
  if (targets.size !== 1 || only === undefined) {
    throw new Error(`Event ${event} must have exactly one target status`);
  }
  return only;
}

/** The most specific error for a rejected transition. */
function rejection(from: PaymentStatus, event: PaymentEvent): AppError {
  if (from === 'expired' && (event === 'PAYMENT_SUCCEEDED' || event === 'PAYMENT_FAILED')) {
    return new AppError('ORDER_EXPIRED', 'The order has expired and can no longer be paid', {
      from,
      event,
    });
  }
  if (from === 'refunded' && event === 'REFUND') {
    return new AppError('ALREADY_REFUNDED', 'The order has already been refunded', { from, event });
  }
  return new AppError('INVALID_STATE_TRANSITION', `Cannot apply ${event} to a ${from} order`, {
    from,
    event,
  });
}

export interface TransitionResult {
  from: PaymentStatus;
  to: PaymentStatus;
  orderStatus: OrderStatus;
  historyEntry: StatusHistoryEntry;
}

export function transition(
  from: PaymentStatus,
  event: PaymentEvent,
  at: Date,
  reason?: string,
): TransitionResult {
  const to = TRANSITIONS[from][event];
  if (to === undefined) throw rejection(from, event);
  return {
    from,
    to,
    orderStatus: orderStatusFor(to),
    historyEntry: { from, to, at, ...(reason ? { reason } : {}) },
  };
}

// ---- Time rules (A23, A24) -----------------------------------------------------------------

export function computeExpiresAt(createdAt: Date, expiryMinutes: number): Date {
  return new Date(createdAt.getTime() + expiryMinutes * 60_000);
}

/** The deadline itself already counts as expired: pay allowed only while now < expiresAt. */
export const isPastDeadline = (expiresAt: Date, now: Date): boolean =>
  now.getTime() >= expiresAt.getTime();

/**
 * Status as the customer must see it. An unpaid order past its deadline is `expired` even if the
 * scheduler has not written it yet, so a stale `pending` is never shown (A24).
 */
export function effectiveStatus(status: PaymentStatus, expiresAt: Date, now: Date): PaymentStatus {
  return canTransition(status, 'EXPIRE') && isPastDeadline(expiresAt, now) ? 'expired' : status;
}

/** Guard for payment attempts: rejects after the deadline regardless of scheduler lag. */
export function assertPayable(status: PaymentStatus, expiresAt: Date, now: Date): void {
  const effective = effectiveStatus(status, expiresAt, now);
  if (!canTransition(effective, 'PAYMENT_SUCCEEDED'))
    throw rejection(effective, 'PAYMENT_SUCCEEDED');
}

export type OrderAction = 'pay' | 'refund';

/** Drives the UI: which buttons to show for an order right now. */
export function availableActions(status: PaymentStatus, expiresAt: Date, now: Date): OrderAction[] {
  const effective = effectiveStatus(status, expiresAt, now);
  const actions: OrderAction[] = [];
  if (canTransition(effective, 'PAYMENT_SUCCEEDED')) actions.push('pay');
  if (canTransition(effective, 'REFUND')) actions.push('refund');
  return actions;
}
