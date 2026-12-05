import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { FakeClock, expireDueOrders, createLogger, loadConfig } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { buildTestWorker } from '../helpers/testWorker';
import { get, order, pay, post, refund } from '../helpers/api';
import { sleep, waitFor } from '../helpers/wait';
import { createWorker } from '../../apps/worker/src/worker';
import { FakeEmailProvider } from '../../apps/worker/src/email/email.fake';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;
let w: ReturnType<typeof buildTestWorker>;

const ALICE = 'alice@example.com';
const MIN = 60_000;
const BASE = new Date('2026-01-01T12:00:00Z');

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
  clock.set(BASE);
  w = buildTestWorker(db, clock);
});

const create = async (
  email = ALICE,
  items: [string, number][] = [
    ['prod_sofa', 1],
    ['prod_mug', 2],
  ],
  coupon?: string,
) => {
  const res = await post(app, order(email, items, coupon));
  expect(res.statusCode).toBe(201);
  return res.json() as OrderDto;
};
const stored = (id: string) => db.database.col.orders.findOne({ _id: new ObjectId(id) });
const stock = async (id: string) => (await db.database.col.products.findOne({ _id: id }))!.inStock;
const customer = (id: string) => db.database.col.customers.findOne({ _id: id });
const events = (orderId: string, type: string) =>
  db.database.col.outbox
    .find({ aggregateId: new ObjectId(orderId), type: type as never })
    .toArray();
const payments = (orderId: string) =>
  db.database.col.payments.countDocuments({ orderId: new ObjectId(orderId) });

describe('expiry of unpaid orders (7.2)', () => {
  it('expires an overdue order and undoes everything the order reserved', async () => {
    const o = await create(
      ALICE,
      [
        ['prod_sofa', 1],
        ['prod_mug', 2],
      ],
      'WELCOME10',
    );
    expect(await stock('prod_sofa')).toBe(4);
    expect(
      (await customer('cus_gb_alice'))!.discountCoupons.find((c) => c.code === 'WELCOME10')!
        .expired,
    ).toBe(true);

    clock.advance(10 * MIN);
    const stats = await w.worker.expireOrders();
    expect(stats).toEqual({ scanned: 1, expired: 1, skipped: 0, failed: 0 });

    const s = (await stored(o.id))!;
    expect(s).toMatchObject({ paymentStatus: 'expired', orderStatus: 'cancelled', version: 2 });
    expect(s.expiredAt).toEqual(clock.now());
    expect(s.statusHistory.at(-1)).toMatchObject({
      from: 'pending',
      to: 'expired',
      reason: 'payment window elapsed',
    });

    expect(await stock('prod_sofa')).toBe(5); // stock returned
    expect(await stock('prod_mug')).toBe(100);
    const alice = (await customer('cus_gb_alice'))!;
    const coupon = alice.discountCoupons.find((c) => c.code === 'WELCOME10')!;
    expect(coupon.expired).toBe(false); // coupon released (A15)
    expect(coupon.redeemedByOrderId).toBeNull();
    expect(alice.abandonedOrdersCount).toBe(2); // seed 1 + this order (A28)
    expect(alice.completedOrdersCount).toBe(3);

    const [event] = await events(o.id, 'OrderExpired');
    expect(event).toMatchObject({ status: 'pending', dedupeKey: `OrderExpired:${o.id}` });
  });

  it('works with no API traffic at all: nobody has to be on the site (the requirement)', async () => {
    const o = await create();
    clock.advance(10 * MIN);
    // no GET, no browser, no request of any kind: only the background job runs
    await w.worker.expireOrders();
    expect((await stored(o.id))!.paymentStatus).toBe('expired');
  });

  it('does not touch orders before their deadline, and expires at the exact deadline (A42)', async () => {
    const o = await create();
    clock.advance(10 * MIN - 1);
    expect(await w.worker.expireOrders()).toMatchObject({ scanned: 0, expired: 0 });
    expect((await stored(o.id))!.paymentStatus).toBe('pending');
    expect(await stock('prod_sofa')).toBe(4);

    clock.advance(1);
    expect(await w.worker.expireOrders()).toMatchObject({ scanned: 1, expired: 1 });
  });

  it('expires failed-payment orders too, recording that they came from "failed"', async () => {
    const o = await create();
    await pay(app, o.id, ALICE, 'fail');
    clock.advance(10 * MIN);
    await w.worker.expireOrders();
    const s = (await stored(o.id))!;
    expect(s.paymentStatus).toBe('expired');
    expect(s.statusHistory.at(-1)).toMatchObject({ from: 'failed', to: 'expired' });
  });

  it('never expires paid or refunded orders, however old', async () => {
    const paid = await create(ALICE, [['prod_mug', 1]]);
    await pay(app, paid.id, ALICE, 'success');
    const refunded = await create(ALICE, [['prod_mug', 1]]);
    await pay(app, refunded.id, ALICE, 'success');
    await refund(app, refunded.id, ALICE);

    clock.advance(365 * 24 * 60 * MIN);
    expect(await w.worker.expireOrders()).toMatchObject({ scanned: 0 });
    expect((await stored(paid.id))!.paymentStatus).toBe('paid');
    expect((await stored(refunded.id))!.paymentStatus).toBe('refunded');
    expect((await customer('cus_gb_alice'))!.abandonedOrdersCount).toBe(1); // unchanged seed value
  });

  it('does not revive an unrelated expired coupon (only the one this order redeemed)', async () => {
    await create(ALICE, [['prod_mug', 1]], 'WELCOME10');
    clock.advance(10 * MIN);
    await w.worker.expireOrders();
    const coupons = (await customer('cus_gb_alice'))!.discountCoupons;
    expect(coupons.find((c) => c.code === 'OLD50')!.expired).toBe(true); // stays expired
    expect(coupons.find((c) => c.code === 'WELCOME10')!.expired).toBe(false);
    expect(coupons.find((c) => c.code === 'FURN20')!.expired).toBe(false);
  });

  it('restores backorder stock symmetrically (negative returns to zero)', async () => {
    await create(ALICE, [['prod_preorder_console', 3]]);
    expect(await stock('prod_preorder_console')).toBe(-3);
    clock.advance(10 * MIN);
    await w.worker.expireOrders();
    expect(await stock('prod_preorder_console')).toBe(0);
  });
});

describe('what the customer sees after expiry', () => {
  it('the order is expired with no actions; paying or refunding it is refused', async () => {
    const o = await create();
    clock.advance(10 * MIN);
    await w.worker.expireOrders();

    const detail = (await get(app, `/orders/${o.id}?email=${ALICE}`)).json() as OrderDto;
    expect(detail).toMatchObject({
      paymentStatus: 'expired',
      orderStatus: 'cancelled',
      availableActions: [],
    });

    const payAttempt = await pay(app, o.id, ALICE, 'success');
    expect(payAttempt.statusCode).toBe(409);
    expect(payAttempt.json().code).toBe('ORDER_EXPIRED');
    expect((await refund(app, o.id, ALICE)).statusCode).toBe(409);
    expect(await payments(o.id)).toBe(0);
  });

  it('the released coupon and stock can be used again in a new order', async () => {
    await create(ALICE, [['prod_limited_chair', 1]], 'WELCOME10');
    expect((await post(app, order(ALICE, [['prod_limited_chair', 1]]))).statusCode).toBe(409); // last unit is reserved

    clock.advance(10 * MIN);
    await w.worker.expireOrders();

    const again = await post(app, order(ALICE, [['prod_limited_chair', 1]], 'WELCOME10'));
    expect(again.statusCode).toBe(201);
    expect(again.json().coupon.code).toBe('WELCOME10');
  });
});

describe('idempotency and several instances', () => {
  it('running the job again changes nothing (stock, counters and events are not doubled)', async () => {
    const o = await create(ALICE, [['prod_sofa', 1]], 'WELCOME10');
    clock.advance(10 * MIN);
    expect(await w.worker.expireOrders()).toMatchObject({ expired: 1 });
    for (let i = 0; i < 3; i++)
      expect(await w.worker.expireOrders()).toEqual({
        scanned: 0,
        expired: 0,
        skipped: 0,
        failed: 0,
      });

    expect(await stock('prod_sofa')).toBe(5); // not 6, 7, 8
    expect((await customer('cus_gb_alice'))!.abandonedOrdersCount).toBe(2);
    expect(await events(o.id, 'OrderExpired')).toHaveLength(1);
  });

  it('two scheduler instances running at the same moment expire every order exactly once', async () => {
    const N = 14;
    for (let i = 0; i < N; i++) await create(ALICE, [['prod_mug', 1]]);
    expect(await stock('prod_mug')).toBe(100 - N);
    clock.advance(10 * MIN);

    const second = buildTestWorker(db, clock);
    const [a, b] = await Promise.all([w.worker.expireOrders(), second.worker.expireOrders()]);

    expect(a.expired + b.expired).toBe(N); // each order has exactly one winner
    expect(a.failed + b.failed).toBe(0);
    expect(await stock('prod_mug')).toBe(100); // returned once, not twice
    expect((await customer('cus_gb_alice'))!.abandonedOrdersCount).toBe(1 + N);
    expect(await db.database.col.outbox.countDocuments({ type: 'OrderExpired' })).toBe(N);
    expect(await db.database.col.orders.countDocuments({ paymentStatus: 'expired' })).toBe(N);
  });
});

describe('batching and failure isolation', () => {
  it('works through a backlog in batches, bounded per run, and finishes on the next run', async () => {
    for (let i = 0; i < 65; i++) await create(ALICE, [['prod_mug', 1]]);
    clock.advance(10 * MIN);

    const first = await expireDueOrders(db.database, {
      now: clock.now(),
      batchSize: 20,
      maxBatches: 2,
    });
    expect(first).toMatchObject({ scanned: 40, expired: 40 });
    expect(await db.database.col.orders.countDocuments({ paymentStatus: 'pending' })).toBe(25);

    const second = await expireDueOrders(db.database, { now: clock.now(), batchSize: 20 });
    expect(second).toMatchObject({ scanned: 25, expired: 25 });
    expect(await stock('prod_mug')).toBe(100);
    expect((await customer('cus_gb_alice'))!.abandonedOrdersCount).toBe(1 + 65);
  });

  it('one failing order does not block the others, is not retried in the same run, and is picked up later', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await create(ALICE, [['prod_mug', 1]])).id);
    clock.advance(10 * MIN);

    const poisoned = ids[2]!;
    const errors: string[] = [];
    const flaky = await expireDueOrders(db.database, {
      now: clock.now(),
      batchSize: 2, // several batches: the failing order must not be re-scanned forever
      expire: async (orderId, now) => {
        if (orderId.toHexString() === poisoned) throw new Error('simulated database hiccup');
        const { expireOrder } = await import('@fena/core');
        return expireOrder(db.database, orderId, now);
      },
      onError: (orderId) => errors.push(orderId.toHexString()),
    });

    expect(flaky).toMatchObject({ expired: 4, failed: 1 });
    expect(errors).toEqual([poisoned]);
    expect((await stored(poisoned))!.paymentStatus).toBe('pending'); // untouched, consistent
    expect(await stock('prod_mug')).toBe(100 - 1); // only the failed order still holds its unit

    expect(await w.worker.expireOrders()).toMatchObject({ expired: 1, failed: 0 }); // next tick heals it
    expect(await stock('prod_mug')).toBe(100);
  });

  it('the scan uses the expiry_scan index, not a collection scan', async () => {
    await create();
    const plan = await db.database.col.orders
      .find(
        { paymentStatus: { $in: ['pending', 'failed'] }, expiresAt: { $lte: clock.now() } },
        { projection: { _id: 1 } },
      )
      .sort({ expiresAt: 1 })
      .limit(100)
      .explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain('expiry_scan');
    expect(text).not.toContain('COLLSCAN');
  });
});

describe('race: customer pays while the scheduler expires (full stack)', () => {
  /**
   * The API instance and the scheduler instance have different clocks: the API still sees the
   * order as open (1 ms before the deadline) while the scheduler sees the deadline as reached.
   * Real HTTP handler against the real expiry job, 0..14 ms apart so the transactions overlap.
   * Whoever wins, the other side must have left NO trace.
   */
  it('exactly one wins in each of 40 rounds and all side effects match the winner', async () => {
    const workerClock = new FakeClock(BASE);
    const sched = buildTestWorker(db, workerClock);
    const outcomes = { paid: 0, expired: 0 };
    const ROUNDS = 40;

    for (let round = 0; round < ROUNDS; round++) {
      await db.reset();
      clock.set(BASE);
      const o = await create(ALICE, [['prod_sofa', 1]], 'WELCOME10');
      const deadline = new Date(o.expiresAt);
      clock.set(new Date(deadline.getTime() - 1)); // API: still open
      workerClock.set(deadline); // scheduler: due

      const [payRes] = await Promise.all([
        pay(app, o.id, ALICE, 'success'),
        sleep((round % 8) * 2).then(() => sched.worker.expireOrders()),
      ]);

      const s = (await stored(o.id))!;
      const alice = (await customer('cus_gb_alice'))!;
      const coupon = alice.discountCoupons.find((c) => c.code === 'WELCOME10')!;
      const terminal = s.statusHistory.filter((h) => h.to === 'paid' || h.to === 'expired');
      expect(terminal).toHaveLength(1); // never both

      if (s.paymentStatus === 'paid') {
        outcomes.paid++;
        expect(payRes.statusCode).toBe(200);
        expect(await stock('prod_sofa')).toBe(4); // still reserved for the buyer
        expect(coupon.expired).toBe(true); // coupon stays used
        expect(alice.abandonedOrdersCount).toBe(1);
        expect(alice.completedOrdersCount).toBe(4);
        expect(await events(o.id, 'OrderPaid')).toHaveLength(1);
        expect(await events(o.id, 'OrderExpired')).toHaveLength(0);
        expect(await payments(o.id)).toBe(1);
      } else {
        outcomes.expired++;
        expect(s.paymentStatus).toBe('expired');
        expect(payRes.statusCode).toBe(409);
        expect(payRes.json().code).toBe('ORDER_EXPIRED');
        expect(await stock('prod_sofa')).toBe(5); // released
        expect(coupon.expired).toBe(false); // released
        expect(alice.abandonedOrdersCount).toBe(2);
        expect(alice.completedOrdersCount).toBe(3);
        expect(await events(o.id, 'OrderExpired')).toHaveLength(1);
        expect(await events(o.id, 'OrderPaid')).toHaveLength(0);
        expect(await payments(o.id)).toBe(0);
      }
    }
    console.info(`pay-vs-scheduler outcomes over ${ROUNDS} rounds:`, outcomes);
    expect(outcomes.paid + outcomes.expired).toBe(ROUNDS);
  });
});

describe('the real worker loop (real timers)', () => {
  it('expires orders and delivers emails on its own, and stops cleanly', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      OUTBOX_POLL_INTERVAL_MS: '20',
      EXPIRY_SCAN_INTERVAL_SECONDS: '0.05',
    });
    const logger = createLogger(config, 'loop');
    const email = new FakeEmailProvider({ col: db.database.col, clock, logger });
    const worker = createWorker({ config, database: db.database, clock, logger, email });
    worker.start();

    try {
      const paid = await create(ALICE, [['prod_desk', 1]]);
      await pay(app, paid.id, ALICE, 'success');
      const abandoned = await create(ALICE, [['prod_mug', 1]]);

      // 1) the confirmation email arrives without anyone calling the worker
      await waitFor(
        async () =>
          (await db.database.col.emails.countDocuments({ orderId: new ObjectId(paid.id) })) === 1,
      );

      // 2) time passes; the scheduler expires the unpaid order by itself
      clock.advance(10 * MIN);
      await waitFor(async () => (await stored(abandoned.id))!.paymentStatus === 'expired');
      expect((await stored(paid.id))!.paymentStatus).toBe('paid'); // wait: paid order also past 10 min, but paid
      expect(await stock('prod_mug')).toBe(100);
    } finally {
      await worker.stop();
    }

    // after stop(), nothing keeps running
    const before = await db.database.col.outbox.countDocuments({ status: 'processed' });
    const late = await create(ALICE, [['prod_mug', 1]]);
    clock.advance(10 * MIN);
    await sleep(200);
    expect((await stored(late.id))!.paymentStatus).toBe('pending');
    expect(await db.database.col.outbox.countDocuments({ status: 'processed' })).toBe(before);
  });
});
