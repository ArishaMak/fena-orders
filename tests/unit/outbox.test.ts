import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  PAYMENT_EVENTS,
  buildOutboxEvent,
  canTransition,
  targetStatusFor,
  transition,
} from '@fena/core';

describe('buildOutboxEvent', () => {
  const id = new ObjectId();
  const now = new Date('2026-01-01T12:00:00Z');

  it('builds a pending, immediately claimable event with a per-order dedupe key', () => {
    const e = buildOutboxEvent('OrderPaid', id, { orderId: id.toHexString() }, now);
    expect(e).toMatchObject({
      type: 'OrderPaid',
      aggregateId: id,
      dedupeKey: `OrderPaid:${id.toHexString()}`,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      lockedUntil: null,
    });
  });

  it('the same fact always yields the same dedupe key; different facts differ', () => {
    const a = buildOutboxEvent('OrderPaid', id, {}, now).dedupeKey;
    expect(buildOutboxEvent('OrderPaid', id, {}, new Date()).dedupeKey).toBe(a);
    expect(buildOutboxEvent('OrderRefunded', id, {}, now).dedupeKey).not.toBe(a);
  });
});

describe('targetStatusFor', () => {
  it('maps every event to its single target, consistent with transition()', () => {
    expect(targetStatusFor('PAYMENT_SUCCEEDED')).toBe('paid');
    expect(targetStatusFor('PAYMENT_FAILED')).toBe('failed');
    expect(targetStatusFor('EXPIRE')).toBe('expired');
    expect(targetStatusFor('REFUND')).toBe('refunded');
  });

  it('agrees with the transition table for every allowed source', () => {
    const at = new Date();
    for (const event of PAYMENT_EVENTS) {
      for (const from of ['pending', 'failed', 'paid', 'expired', 'refunded'] as const) {
        if (canTransition(from, event))
          expect(transition(from, event, at).to).toBe(targetStatusFor(event));
      }
    }
  });
});
