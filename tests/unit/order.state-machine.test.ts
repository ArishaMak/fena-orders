import { describe, expect, it } from 'vitest';
import { PAYMENT_STATUSES, type PaymentStatus } from '@fena/shared';
import {
  AppError,
  PAYMENT_EVENTS,
  assertPayable,
  availableActions,
  canTransition,
  computeExpiresAt,
  effectiveStatus,
  isPastDeadline,
  isTerminal,
  orderStatusFor,
  sourceStatusesFor,
  transition,
  type PaymentEvent,
} from '@fena/core';

const T0 = new Date('2026-01-01T12:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;

/**
 * Expected behaviour written out by hand (NOT derived from the implementation), so a mistake in
 * the transition table is caught instead of mirrored. Missing entry = transition is forbidden.
 */
const EXPECTED: Record<PaymentStatus, Partial<Record<PaymentEvent, PaymentStatus>>> = {
  pending: { PAYMENT_SUCCEEDED: 'paid', PAYMENT_FAILED: 'failed', EXPIRE: 'expired' },
  failed: { PAYMENT_SUCCEEDED: 'paid', PAYMENT_FAILED: 'failed', EXPIRE: 'expired' },
  paid: { REFUND: 'refunded' },
  expired: {},
  refunded: {},
};

function errorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    return e as AppError;
  }
  throw new Error('expected a throw');
}

describe('transition table (exhaustive: every status x every event)', () => {
  for (const from of PAYMENT_STATUSES) {
    for (const event of PAYMENT_EVENTS) {
      const expected = EXPECTED[from][event];
      if (expected) {
        it(`${from} --${event}--> ${expected}`, () => {
          expect(canTransition(from, event)).toBe(true);
          expect(transition(from, event, T0).to).toBe(expected);
        });
      } else {
        it(`${from} --${event}--> FORBIDDEN`, () => {
          expect(canTransition(from, event)).toBe(false);
          expect(errorOf(() => transition(from, event, T0)).httpStatus).toBe(409);
        });
      }
    }
  }
});

describe('transition result', () => {
  it('derives the order status and builds an audit entry', () => {
    const r = transition('pending', 'PAYMENT_SUCCEEDED', T0, 'card ok');
    expect(r).toEqual({
      from: 'pending',
      to: 'paid',
      orderStatus: 'confirmed',
      historyEntry: { from: 'pending', to: 'paid', at: T0, reason: 'card ok' },
    });
  });

  it('omits the reason key when none is given', () => {
    expect(transition('paid', 'REFUND', T0).historyEntry).not.toHaveProperty('reason');
  });

  it('a failed payment keeps the order open and allows retry (A22)', () => {
    const failed = transition('pending', 'PAYMENT_FAILED', T0);
    expect(failed.to).toBe('failed');
    expect(failed.orderStatus).toBe('created');
    expect(transition('failed', 'PAYMENT_FAILED', T0).to).toBe('failed');
    expect(transition('failed', 'PAYMENT_SUCCEEDED', T0).to).toBe('paid');
  });

  it('maps every payment status to an order status', () => {
    expect(PAYMENT_STATUSES.map(orderStatusFor)).toEqual([
      'created', // pending
      'created', // failed
      'confirmed', // paid
      'cancelled', // expired
      'refunded', // refunded
    ]);
  });
});

describe('specific error codes', () => {
  it('paying an expired order -> ORDER_EXPIRED', () => {
    expect(errorOf(() => transition('expired', 'PAYMENT_SUCCEEDED', T0)).code).toBe(
      'ORDER_EXPIRED',
    );
    expect(errorOf(() => transition('expired', 'PAYMENT_FAILED', T0)).code).toBe('ORDER_EXPIRED');
  });

  it('refunding twice -> ALREADY_REFUNDED', () => {
    expect(errorOf(() => transition('refunded', 'REFUND', T0)).code).toBe('ALREADY_REFUNDED');
  });

  it('refunding an unpaid order -> INVALID_STATE_TRANSITION', () => {
    for (const s of ['pending', 'failed', 'expired'] as const) {
      expect(errorOf(() => transition(s, 'REFUND', T0)).code).toBe(
        s === 'expired' ? 'INVALID_STATE_TRANSITION' : 'INVALID_STATE_TRANSITION',
      );
    }
  });

  it('paying an already paid order is rejected here; the service makes it idempotent (A26)', () => {
    expect(errorOf(() => transition('paid', 'PAYMENT_SUCCEEDED', T0)).code).toBe(
      'INVALID_STATE_TRANSITION',
    );
  });

  it('carries from/event in the error details for debugging', () => {
    expect(errorOf(() => transition('refunded', 'EXPIRE', T0)).details).toEqual({
      from: 'refunded',
      event: 'EXPIRE',
    });
  });
});

describe('structural properties', () => {
  it('expired and refunded are terminal; nothing else is', () => {
    expect(PAYMENT_STATUSES.filter(isTerminal)).toEqual(['expired', 'refunded']);
  });

  it('terminal states have no outgoing transitions at all', () => {
    for (const s of PAYMENT_STATUSES.filter(isTerminal)) {
      for (const e of PAYMENT_EVENTS) expect(canTransition(s, e)).toBe(false);
    }
  });

  it('sourceStatusesFor matches the table (used to build conditional DB updates)', () => {
    expect(sourceStatusesFor('EXPIRE')).toEqual(['pending', 'failed']);
    expect(sourceStatusesFor('PAYMENT_SUCCEEDED')).toEqual(['pending', 'failed']);
    expect(sourceStatusesFor('PAYMENT_FAILED')).toEqual(['pending', 'failed']);
    expect(sourceStatusesFor('REFUND')).toEqual(['paid']);
  });

  it('every non-terminal status can eventually reach a terminal one (no dead ends)', () => {
    const reachesTerminal = (s: PaymentStatus, seen = new Set<PaymentStatus>()): boolean => {
      if (isTerminal(s)) return true;
      if (seen.has(s)) return false;
      seen.add(s);
      return PAYMENT_EVENTS.some((e) => {
        const next = EXPECTED[s][e];
        return next !== undefined && reachesTerminal(next, seen);
      });
    };
    for (const s of PAYMENT_STATUSES) expect(reachesTerminal(s)).toBe(true);
  });
});

describe('expiry time rules (A23, A24)', () => {
  const expiresAt = computeExpiresAt(T0, 10);

  it('deadline = creation + 10 minutes', () => {
    expect(expiresAt.toISOString()).toBe('2026-01-01T12:10:00.000Z');
    expect(computeExpiresAt(T0, 1).getTime() - T0.getTime()).toBe(MIN);
  });

  it('the deadline instant itself counts as expired', () => {
    expect(isPastDeadline(expiresAt, at(10 * MIN - 1))).toBe(false);
    expect(isPastDeadline(expiresAt, at(10 * MIN))).toBe(true);
    expect(isPastDeadline(expiresAt, at(10 * MIN + 1))).toBe(true);
  });

  it('an unpaid order past its deadline is shown as expired even before the scheduler runs', () => {
    expect(effectiveStatus('pending', expiresAt, at(9 * MIN))).toBe('pending');
    expect(effectiveStatus('pending', expiresAt, at(10 * MIN))).toBe('expired');
    expect(effectiveStatus('failed', expiresAt, at(11 * MIN))).toBe('expired');
  });

  it('a paid or refunded order never turns into expired', () => {
    expect(effectiveStatus('paid', expiresAt, at(60 * MIN))).toBe('paid');
    expect(effectiveStatus('refunded', expiresAt, at(60 * MIN))).toBe('refunded');
  });

  it('assertPayable lets customers pay (and retry) before the deadline', () => {
    expect(() => assertPayable('pending', expiresAt, at(9 * MIN))).not.toThrow();
    expect(() => assertPayable('failed', expiresAt, at(9 * MIN))).not.toThrow();
  });

  it('assertPayable rejects after the deadline although the stored status is still pending', () => {
    const e = errorOf(() => assertPayable('pending', expiresAt, at(10 * MIN)));
    expect(e.code).toBe('ORDER_EXPIRED');
    expect(errorOf(() => assertPayable('failed', expiresAt, at(15 * MIN))).code).toBe(
      'ORDER_EXPIRED',
    );
  });

  it('assertPayable rejects paid, refunded and expired orders', () => {
    expect(errorOf(() => assertPayable('paid', expiresAt, T0)).code).toBe(
      'INVALID_STATE_TRANSITION',
    );
    expect(errorOf(() => assertPayable('refunded', expiresAt, T0)).code).toBe(
      'INVALID_STATE_TRANSITION',
    );
    expect(errorOf(() => assertPayable('expired', expiresAt, T0)).code).toBe('ORDER_EXPIRED');
  });
});

describe('availableActions (drives the UI buttons)', () => {
  const expiresAt = computeExpiresAt(T0, 10);

  it.each([
    ['pending', 1, ['pay']],
    ['failed', 1, ['pay']],
    ['paid', 1, ['refund']],
    ['refunded', 1, []],
    ['expired', 1, []],
    ['pending', 10, []], // deadline passed, scheduler has not run yet
    ['failed', 10, []],
    ['paid', 60, ['refund']], // refunds have no time limit (A36)
  ] as const)('%s at +%i min -> %j', (status, minutes, actions) => {
    expect(availableActions(status, expiresAt, at(minutes * MIN))).toEqual(actions);
  });
});
