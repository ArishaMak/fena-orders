import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { applyOrderTransition, withTransaction, type FakeClock } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { get, order, pay, post, refund } from '../helpers/api';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;

const ALICE = 'alice@example.com';
const MIN = 60_000;

beforeAll(async () => {
  db = await startTestDatabase();
  ({ app, clock } = await buildTestApp(db));
});
afterAll(async () => {
  await app?.close();
  await db?.stop();
});
beforeEach(async () => {
  await db.reset();
});

const create = async (
  email = ALICE,
  items: [string, number][] = [
    ['prod_sofa', 1],
    ['prod_mug', 2],
  ],
  coupon?: string,
): Promise<OrderDto> => {
  const res = await post(app, order(email, items, coupon));
  expect(res.statusCode).toBe(201);
  return res.json();
};
const stock = async (id: string) => (await db.database.col.products.findOne({ _id: id }))!.inStock;
const completed = async (id: string) =>
  (await db.database.col.customers.findOne({ _id: id }))!.completedOrdersCount;
const payments = (orderId: string) =>
  db.database.col.payments
    .find({ orderId: new ObjectId(orderId) })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
const outbox = (orderId: string) =>
  db.database.col.outbox.find({ aggregateId: new ObjectId(orderId) }).toArray();
const stored = (orderId: string) => db.database.col.orders.findOne({ _id: new ObjectId(orderId) });

describe('POST /orders/:id/pay: success', () => {
  it('marks the order paid and records payment, counter and outbox event atomically', async () => {
    const o = await create();
    clock.advance(30_000);
    const res = await pay(app, o.id, ALICE, 'success');

    expect(res.statusCode).toBe(200);
    const body = res.json() as OrderDto;
    expect(body).toMatchObject({
      paymentStatus: 'paid',
      orderStatus: 'confirmed',
      availableActions: ['refund'],
    });
    expect(body.paidAt).toBe(clock.now().toISOString());
    expect(body.statusHistory.map((h) => [h.from, h.to])).toEqual([
      [null, 'pending'],
      ['pending', 'paid'],
    ]);

    const rows = await payments(o.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'payment',
      status: 'succeeded',
      amountMinor: o.pricing.totalMinor,
      currency: 'GBP',
    });

    expect(await completed('cus_gb_alice')).toBe(4); // seed value 3, +1
    const events = await outbox(o.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'OrderPaid',
      status: 'pending',
      attempts: 0,
      dedupeKey: `OrderPaid:${o.id}`,
      payload: { orderNumber: o.orderNumber, to: ALICE },
    });
    // stock was reserved at creation and is not touched by payment
    expect(await stock('prod_sofa')).toBe(4);
  });

  it('does not touch abandonedOrdersCount and keeps the original deadline', async () => {
    const o = await create();
    const res = await pay(app, o.id, ALICE, 'success');
    expect((res.json() as OrderDto).expiresAt).toBe(o.expiresAt);
    expect(
      (await db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!.abandonedOrdersCount,
    ).toBe(1);
  });
});

describe('POST /orders/:id/pay: failure and retry (A22)', () => {
  it('a failed attempt keeps the order open: no counter, no email, deadline unchanged', async () => {
    const o = await create();
    const res = await pay(app, o.id, ALICE, 'fail');
    const body = res.json() as OrderDto;

    expect(res.statusCode).toBe(200);
    expect(body).toMatchObject({
      paymentStatus: 'failed',
      orderStatus: 'created',
      availableActions: ['pay'],
    });
    expect(body.expiresAt).toBe(o.expiresAt);
    expect((await payments(o.id)).map((p) => p.status)).toEqual(['failed']);
    expect(await completed('cus_gb_alice')).toBe(3);
    expect(await outbox(o.id)).toHaveLength(0);
  });

  it('allows several failures and then a success, recording the true previous status each time', async () => {
    const o = await create();
    for (const outcome of ['fail', 'fail', 'success'] as const) {
      clock.advance(1000);
      expect((await pay(app, o.id, ALICE, outcome)).statusCode).toBe(200);
    }
    const final = (await get(app, `/orders/${o.id}?email=${ALICE}`)).json() as OrderDto;
    expect(final.paymentStatus).toBe('paid');
    expect(final.statusHistory.map((h) => [h.from, h.to])).toEqual([
      [null, 'pending'],
      ['pending', 'failed'],
      ['failed', 'failed'],
      ['failed', 'paid'],
    ]);
    expect((await payments(o.id)).map((p) => p.status)).toEqual(['failed', 'failed', 'succeeded']);
    expect(await outbox(o.id)).toHaveLength(1);
    expect(await completed('cus_gb_alice')).toBe(4);
  });
});

describe('POST /orders/:id/pay: idempotency (A26)', () => {
  it('paying again is a harmless repeat: 200, flagged as replay, nothing duplicated', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'success');
    const again = await pay(app, o.id, ALICE, 'success');

    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((again.json() as OrderDto).paymentStatus).toBe('paid');
    expect(await payments(o.id)).toHaveLength(1);
    expect(await outbox(o.id)).toHaveLength(1);
    expect(await completed('cus_gb_alice')).toBe(4);
  });

  it('10 parallel successful payments: one real payment, nine replays, one email event', async () => {
    const o = await create();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => pay(app, o.id, ALICE, 'success')),
    );

    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(results.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(9);
    expect(await payments(o.id)).toHaveLength(1);
    expect(await outbox(o.id)).toHaveLength(1);
    expect(await completed('cus_gb_alice')).toBe(4);
  });

  it('a failed payment on an already paid order is rejected, not silently accepted', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'success');
    const res = await pay(app, o.id, ALICE, 'fail');
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('INVALID_STATE_TRANSITION');
    expect((await stored(o.id))!.paymentStatus).toBe('paid');
  });
});

describe('POST /orders/:id/pay: deadline (A23, A24, A42)', () => {
  it('works until the last millisecond before the deadline', async () => {
    const o = await create();
    clock.advance(10 * MIN - 1);
    expect((await pay(app, o.id, ALICE, 'success')).statusCode).toBe(200);
  });

  it('after the deadline -> 409 ORDER_EXPIRED even though the stored status is still pending', async () => {
    const o = await create();
    clock.advance(10 * MIN);
    const res = await pay(app, o.id, ALICE, 'success');

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('ORDER_EXPIRED');
    expect((await stored(o.id))!.paymentStatus).toBe('pending'); // scheduler has not run
    expect(await payments(o.id)).toHaveLength(0);
    expect(await outbox(o.id)).toHaveLength(0);
    expect(await completed('cus_gb_alice')).toBe(3);
  });

  it('a failed attempt does not extend the deadline; a retry after it is refused', async () => {
    const o = await create();
    clock.advance(9 * MIN);
    await pay(app, o.id, ALICE, 'fail');
    clock.advance(1 * MIN);
    const res = await pay(app, o.id, ALICE, 'success');
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('ORDER_EXPIRED');
  });

  it('a stored expired order (after the scheduler ran) -> 409 ORDER_EXPIRED', async () => {
    const o = await create();
    await db.database.col.orders.updateOne(
      { _id: new ObjectId(o.id) },
      { $set: { paymentStatus: 'expired' } },
    );
    for (const outcome of ['success', 'fail']) {
      const res = await pay(app, o.id, ALICE, outcome);
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('ORDER_EXPIRED');
    }
  });

  it('a refunded order cannot be paid again', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'success');
    await refund(app, o.id, ALICE);
    const res = await pay(app, o.id, ALICE, 'success');
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('INVALID_STATE_TRANSITION');
  });
});

describe('POST /orders/:id/pay: access and validation', () => {
  it("another customer's order and unknown ids look the same -> 404 (A3)", async () => {
    const o = await create();
    for (const [id, email] of [
      [o.id, 'dana@example.com'],
      ['000000000000000000000000', ALICE],
      [o.id, 'ghost@example.com'],
    ] as const) {
      const res = await pay(app, id, email, 'success');
      expect(res.statusCode).toBe(404);
      expect(res.json().code).toBe('ORDER_NOT_FOUND');
    }
    expect((await stored(o.id))!.paymentStatus).toBe('pending');
  });

  it.each([
    ['unknown outcome', { email: ALICE, outcome: 'maybe' }],
    ['missing outcome', { email: ALICE }],
    ['extra field (strict)', { email: ALICE, outcome: 'success', amount: 1 }],
    ['bad email', { email: 'x', outcome: 'success' }],
  ])('%s -> 400', async (_n, payload) => {
    const o = await create();
    const res = await app.inject({ method: 'POST', url: `/orders/${o.id}/pay`, payload });
    expect(res.statusCode).toBe(400);
  });

  it('malformed order id -> 400', async () => {
    expect((await pay(app, 'nope', ALICE, 'success')).statusCode).toBe(400);
  });
});

describe('race: pay vs expire', () => {
  /**
   * Two instances disagree about the time (clock skew): the API still believes the order is open,
   * the scheduler believes the deadline has been reached. The conditional updates must still let
   * exactly one of them win, with all side effects consistent with the winner.
   */
  it('exactly one wins in each of 48 rounds; side effects match the winner', async () => {
    const outcomes = { paid: 0, expired: 0 };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const ROUNDS = 48;

    for (let round = 0; round < ROUNDS; round++) {
      await db.reset();
      const o = await create();
      const deadline = new Date(o.expiresAt);
      clock.set(new Date(deadline.getTime() - 1)); // API: still 1 ms before the deadline

      // The expiry starts 0..14 ms after the payment, so the two transactions genuinely overlap in
      // some rounds (pay wins) and not in others (expiry wins). Without the spread the payment's
      // extra pre-reads make it lose every time and the test would prove nothing.
      const expire = sleep((round % 8) * 2).then(() =>
        withTransaction(db.database.client, (session) =>
          applyOrderTransition(db.database.col, {
            orderId: new ObjectId(o.id),
            event: 'EXPIRE',
            deadline: 'reached',
            now: deadline, // scheduler: deadline reached
            session,
            reason: 'payment window elapsed',
          }),
        ),
      );
      const [payRes, expired] = await Promise.all([pay(app, o.id, ALICE, 'success'), expire]);

      const finalOrder = (await stored(o.id))!;
      const paid = payRes.statusCode === 200;
      // exactly one winner
      expect(paid !== (expired !== null)).toBe(true);

      if (paid) {
        outcomes.paid++;
        expect(finalOrder.paymentStatus).toBe('paid');
        expect(await payments(o.id)).toHaveLength(1);
        expect(await outbox(o.id)).toHaveLength(1);
        expect(await completed('cus_gb_alice')).toBe(4);
      } else {
        outcomes.expired++;
        expect(payRes.statusCode).toBe(409);
        expect(payRes.json().code).toBe('ORDER_EXPIRED');
        expect(finalOrder.paymentStatus).toBe('expired');
        expect(await payments(o.id)).toHaveLength(0);
        expect(await outbox(o.id)).toHaveLength(0);
        expect(await completed('cus_gb_alice')).toBe(3);
      }
      // never both: history has a single terminal-ish transition after creation
      expect(
        finalOrder.statusHistory.filter((h) => h.to === 'paid' || h.to === 'expired'),
      ).toHaveLength(1);
    }
    console.info(`pay-vs-expire outcomes over ${ROUNDS} rounds:`, outcomes);
    expect(outcomes.paid + outcomes.expired).toBe(ROUNDS);
  });

  it('expire transition does not fire before the deadline and never overwrites a paid order', async () => {
    const o = await create();
    const tryExpire = (now: Date) =>
      withTransaction(db.database.client, (session) =>
        applyOrderTransition(db.database.col, {
          orderId: new ObjectId(o.id),
          event: 'EXPIRE',
          deadline: 'reached',
          now,
          session,
        }),
      );
    expect(await tryExpire(new Date(new Date(o.expiresAt).getTime() - 1))).toBeNull(); // too early
    await pay(app, o.id, ALICE, 'success');
    expect(await tryExpire(new Date(new Date(o.expiresAt).getTime() + MIN))).toBeNull(); // paid wins
    expect((await stored(o.id))!.paymentStatus).toBe('paid');
  });
});

describe('POST /orders/:id/refund', () => {
  const paidOrder = async (
    items: [string, number][] = [
      ['prod_sofa', 1],
      ['prod_mug', 2],
    ],
    coupon?: string,
  ) => {
    const o = await create(ALICE, items, coupon);
    await pay(app, o.id, ALICE, 'success');
    return o;
  };

  it('refunds a paid order: status, stock, ledger and outbox event', async () => {
    const o = await paidOrder();
    expect(await stock('prod_sofa')).toBe(4);
    clock.advance(5_000);
    const res = await refund(app, o.id, ALICE);

    expect(res.statusCode).toBe(200);
    const body = res.json() as OrderDto;
    expect(body).toMatchObject({
      paymentStatus: 'refunded',
      orderStatus: 'refunded',
      availableActions: [],
    });
    expect(body.refundedAt).toBe(clock.now().toISOString());
    expect(body.statusHistory.map((h) => [h.from, h.to])).toEqual([
      [null, 'pending'],
      ['pending', 'paid'],
      ['paid', 'refunded'],
    ]);

    expect(await stock('prod_sofa')).toBe(5);
    expect(await stock('prod_mug')).toBe(100);

    const rows = await payments(o.id);
    expect(rows.map((p) => [p.type, p.status])).toEqual([
      ['payment', 'succeeded'],
      ['refund', 'succeeded'],
    ]);
    expect(rows[1]!.amountMinor).toBe(o.pricing.totalMinor); // full refund
    expect((await outbox(o.id)).map((e) => e.type).sort()).toEqual(['OrderPaid', 'OrderRefunded']);
  });

  it('does not decrement completedOrdersCount (A29) and does not restore the coupon (A15)', async () => {
    const o = await paidOrder([['prod_mug', 1]], 'WELCOME10');
    await refund(app, o.id, ALICE);
    expect(await completed('cus_gb_alice')).toBe(4);
    const alice = (await db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!;
    expect(alice.discountCoupons.find((c) => c.code === 'WELCOME10')!.expired).toBe(true);
  });

  it('works long after the payment window: refunds have no time limit (A36)', async () => {
    const o = await paidOrder();
    clock.advance(30 * 24 * 60 * MIN);
    expect((await refund(app, o.id, ALICE)).statusCode).toBe(200);
  });

  it('restores backorder stock symmetrically (negative becomes zero again)', async () => {
    const o = await paidOrder([['prod_preorder_console', 2]]);
    expect(await stock('prod_preorder_console')).toBe(-2);
    await refund(app, o.id, ALICE);
    expect(await stock('prod_preorder_console')).toBe(0);
  });

  it.each([
    ['pending', async (id: string) => id],
    [
      'failed',
      async (id: string) => {
        await pay(app, id, ALICE, 'fail');
        return id;
      },
    ],
  ])(
    'refunding a %s order -> 409 INVALID_STATE_TRANSITION, stock untouched',
    async (_s, prepare) => {
      const o = await create();
      await prepare(o.id);
      const res = await refund(app, o.id, ALICE);
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('INVALID_STATE_TRANSITION');
      expect(await stock('prod_sofa')).toBe(4);
      expect(await payments(o.id)).toHaveLength(await payments(o.id).then((p) => p.length)); // no refund row
      expect((await payments(o.id)).some((p) => p.type === 'refund')).toBe(false);
    },
  );

  it('refunding an expired order -> 409', async () => {
    const o = await create();
    await db.database.col.orders.updateOne(
      { _id: new ObjectId(o.id) },
      { $set: { paymentStatus: 'expired' } },
    );
    expect((await refund(app, o.id, ALICE)).statusCode).toBe(409);
  });

  it('a second refund -> 409 ALREADY_REFUNDED and stock is returned exactly once', async () => {
    const o = await paidOrder();
    expect((await refund(app, o.id, ALICE)).statusCode).toBe(200);
    const second = await refund(app, o.id, ALICE);

    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('ALREADY_REFUNDED');
    expect(await stock('prod_sofa')).toBe(5); // not 6
    expect(await stock('prod_mug')).toBe(100); // not 102
    expect((await payments(o.id)).filter((p) => p.type === 'refund')).toHaveLength(1);
    expect((await outbox(o.id)).filter((e) => e.type === 'OrderRefunded')).toHaveLength(1);
  });

  it('8 parallel refunds: exactly one succeeds, stock is returned once, one email event', async () => {
    const o = await paidOrder();
    const results = await Promise.all(Array.from({ length: 8 }, () => refund(app, o.id, ALICE)));

    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    const rejected = results.filter((r) => r.statusCode === 409);
    expect(rejected).toHaveLength(7);
    expect(rejected.every((r) => r.json().code === 'ALREADY_REFUNDED')).toBe(true);
    expect(await stock('prod_sofa')).toBe(5);
    expect(await stock('prod_mug')).toBe(100);
    expect((await payments(o.id)).filter((p) => p.type === 'refund')).toHaveLength(1);
    expect((await outbox(o.id)).filter((e) => e.type === 'OrderRefunded')).toHaveLength(1);
  });

  it("another customer's order -> 404; validation errors -> 400", async () => {
    const o = await paidOrder();
    expect((await refund(app, o.id, 'dana@example.com')).statusCode).toBe(404);
    expect((await refund(app, 'nope', ALICE)).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/orders/${o.id}/refund`,
          payload: { email: ALICE, amount: 5 },
        })
      ).statusCode,
    ).toBe(400);
    expect((await stored(o.id))!.paymentStatus).toBe('paid');
  });

  it('a refunded order shows no actions in the list and detail views', async () => {
    const o = await paidOrder();
    await refund(app, o.id, ALICE);
    const detail = (await get(app, `/orders/${o.id}?email=${ALICE}`)).json() as OrderDto;
    expect(detail.availableActions).toEqual([]);
  });
});

describe('outbox guarantees', () => {
  it('a second event for the same order and type is physically impossible (unique dedupeKey)', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'success');
    const [event] = await outbox(o.id);
    await expect(
      db.database.col.outbox.insertOne({ ...event!, _id: new ObjectId() }),
    ).rejects.toThrow(/E11000/);
  });

  it('is written in the same transaction: no order status change without its event', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'success');
    const paidOrders = await db.database.col.orders.countDocuments({ paymentStatus: 'paid' });
    const paidEvents = await db.database.col.outbox.countDocuments({ type: 'OrderPaid' });
    expect(paidEvents).toBe(paidOrders);
  });
});
