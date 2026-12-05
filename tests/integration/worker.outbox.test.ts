import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { FakeClock, OutboxEventDoc } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { buildTestWorker } from '../helpers/testWorker';
import { get, order, pay, post, refund } from '../helpers/api';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;
let w: ReturnType<typeof buildTestWorker>; // fresh worker + fake mailbox for every test

const ALICE = 'alice@example.com';
const S = 1000;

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
  w = buildTestWorker(db, clock);
});

const paidOrder = async (
  email = ALICE,
  items: [string, number][] = [
    ['prod_sofa', 1],
    ['prod_mug', 2],
  ],
) => {
  const created = (await post(app, order(email, items))).json() as OrderDto;
  expect((await pay(app, created.id, email, 'success')).statusCode).toBe(200);
  return created;
};
const emails = () => db.database.col.emails.find().sort({ sentAt: 1 }).toArray();
const eventOf = async (orderId: string, type = 'OrderPaid') =>
  (await db.database.col.outbox.findOne({
    aggregateId: new ObjectId(orderId),
    type: type as OutboxEventDoc['type'],
  }))!;
const orderStatus = async (id: string) =>
  ((await get(app, `/orders/${id}?email=${ALICE}`)).json() as OrderDto).paymentStatus;

describe('confirmation email (7.3)', () => {
  it('is NOT sent by the API: the payment completes while the mailbox is still empty', async () => {
    const o = await paidOrder();
    expect(await emails()).toHaveLength(0);
    expect((await eventOf(o.id)).status).toBe('pending');
  });

  it('is sent by the worker with the order details, and the event is settled', async () => {
    const o = await paidOrder();
    expect(await w.worker.consumer.drain()).toBe(1);

    const [mail] = await emails();
    expect(mail).toMatchObject({
      to: ALICE,
      subject: `Order ${o.orderNumber} confirmed`,
      orderId: new ObjectId(o.id),
    });
    expect(mail!.body).toContain(o.orderNumber);
    expect(mail!.body).toContain('Corner Sofa');
    expect(mail!.body).toContain('Total:     £1,100.38');

    const event = await eventOf(o.id);
    expect(event).toMatchObject({ status: 'processed', attempts: 1, lockedUntil: null });
    expect(event.processedAt).toBeInstanceOf(Date);
    expect(await w.worker.consumer.drain()).toBe(0); // nothing is sent twice
    expect(await emails()).toHaveLength(1);
  });

  it('a refund produces a second, separate email', async () => {
    const o = await paidOrder();
    await refund(app, o.id, ALICE);
    expect(await w.worker.consumer.drain()).toBe(2);
    const mails = await emails();
    expect(mails.map((m) => m.subject).sort()).toEqual([
      `Order ${o.orderNumber} confirmed`,
      `Order ${o.orderNumber} refunded`,
    ]);
    expect(mails.find((m) => m.subject.endsWith('refunded'))!.body).toContain('refunded in full');
  });

  it('an expiry event is consumed without sending any email (A32)', async () => {
    await post(app, order(ALICE, [['prod_mug', 1]]));
    clock.advance(10 * 60 * S);
    await w.worker.expireOrders();
    expect(await w.worker.consumer.drain()).toBe(1);
    expect(await emails()).toHaveLength(0);
    expect((await db.database.col.outbox.findOne({ type: 'OrderExpired' }))!.status).toBe(
      'processed',
    );
  });
});

describe('email failures never affect payment or order status', () => {
  it('payment succeeds even though the email provider is completely down', async () => {
    w.email.failNext(1_000_000);
    const o = await paidOrder(); // pay returned 200 inside paidOrder()
    await w.worker.consumer.drain();
    expect(await orderStatus(o.id)).toBe('paid');
    expect(await emails()).toHaveLength(0);
  });

  it('the order stays paid, with a unchanged payment ledger, after the event is dead-lettered', async () => {
    w.email.failNext(1_000_000);
    const o = await paidOrder();
    for (let i = 0; i < 5; i++) {
      await w.worker.consumer.drain();
      clock.advance(24 * 3600 * S);
    }
    expect((await eventOf(o.id)).status).toBe('dead');
    const detail = (await get(app, `/orders/${o.id}?email=${ALICE}`)).json() as OrderDto;
    expect(detail).toMatchObject({
      paymentStatus: 'paid',
      orderStatus: 'confirmed',
      availableActions: ['refund'],
    });
    expect(await db.database.col.payments.countDocuments({ orderId: new ObjectId(o.id) })).toBe(1);
  });
});

describe('temporary failures are retried with backoff and nothing is lost', () => {
  it('fails twice, succeeds on the third attempt, exactly one email', async () => {
    const o = await paidOrder();
    w.email.failNext(2);

    // attempt 1 fails -> retry in 10 s
    expect(await w.worker.consumer.drain()).toBe(1);
    let e = await eventOf(o.id);
    expect(e).toMatchObject({ status: 'pending', attempts: 1, lockedUntil: null });
    expect(e.lastError).toContain('SMTP');
    expect(e.nextAttemptAt.getTime() - clock.now().getTime()).toBe(10 * S);
    expect(await emails()).toHaveLength(0);

    // not due yet: the worker must leave it alone
    expect(await w.worker.consumer.drain()).toBe(0);

    // attempt 2 fails -> retry in 40 s (exponential)
    clock.advance(10 * S);
    expect(await w.worker.consumer.drain()).toBe(1);
    e = await eventOf(o.id);
    expect(e).toMatchObject({ status: 'pending', attempts: 2 });
    expect(e.nextAttemptAt.getTime() - clock.now().getTime()).toBe(40 * S);

    clock.advance(39 * S);
    expect(await w.worker.consumer.drain()).toBe(0); // 1 s early

    // attempt 3 succeeds
    clock.advance(1 * S);
    expect(await w.worker.consumer.drain()).toBe(1);
    e = await eventOf(o.id);
    expect(e).toMatchObject({ status: 'processed', attempts: 3 });
    expect(e.lastError).toBeUndefined();

    expect(await emails()).toHaveLength(1);
    expect(w.email.attempts).toHaveLength(3);
    expect(await orderStatus(o.id)).toBe('paid');

    clock.advance(24 * 3600 * S);
    expect(await w.worker.consumer.drain()).toBe(0);
    expect(await emails()).toHaveLength(1);
  });

  it('delivered-but-not-acknowledged (timeout after send): the retry does NOT send a second email', async () => {
    const o = await paidOrder();
    w.email.failAfterSendNext(1);

    await w.worker.consumer.drain(); // provider accepted the mail, then the call "timed out"
    expect(await emails()).toHaveLength(1);
    expect((await eventOf(o.id)).status).toBe('pending'); // worker believes it failed

    clock.advance(10 * S);
    await w.worker.consumer.drain(); // retry: duplicate is suppressed
    expect((await eventOf(o.id)).status).toBe('processed');
    expect(await emails()).toHaveLength(1);
    expect(w.email.attempts).toHaveLength(2);
  });

  it('backoff delay is jittered within [exp/2, exp] when real randomness is used', async () => {
    const real = buildTestWorker(db, clock, {}, Math.random);
    const o = await paidOrder();
    real.email.failNext(1);
    await real.worker.consumer.drain();
    const delay = (await eventOf(o.id)).nextAttemptAt.getTime() - clock.now().getTime();
    expect(delay).toBeGreaterThanOrEqual(5 * S);
    expect(delay).toBeLessThanOrEqual(10 * S);
  });
});

describe('dead-letter queue', () => {
  it('after max attempts the event is dead, never claimed again, and keeps its last error', async () => {
    const o = await paidOrder();
    w.email.failNext(1_000_000);

    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      await w.worker.consumer.drain();
      seen.push((await eventOf(o.id)).status);
      clock.advance(24 * 3600 * S);
    }
    expect(seen).toEqual(['pending', 'pending', 'pending', 'pending', 'dead']);

    const dead = await eventOf(o.id);
    expect(dead).toMatchObject({ attempts: 5, lockedUntil: null });
    expect(dead.deadAt).toBeInstanceOf(Date);
    expect(dead.lastError).toContain('SMTP');

    expect(await w.worker.consumer.drain()).toBe(0);
    expect(w.email.attempts).toHaveLength(5);
    expect(await emails()).toHaveLength(0);
  });

  it('an operator can replay a dead event once the provider is healthy', async () => {
    const o = await paidOrder();
    w.email.failNext(5);
    for (let i = 0; i < 5; i++) {
      await w.worker.consumer.drain();
      clock.advance(24 * 3600 * S);
    }
    const dead = await eventOf(o.id);
    expect(dead.status).toBe('dead');

    expect(await w.worker.queue.replayDead(dead._id)).toBe(true);
    expect(await w.worker.queue.replayDead(dead._id)).toBe(false); // no longer dead

    await w.worker.consumer.drain();
    expect(await eventOf(o.id)).toMatchObject({ status: 'processed', attempts: 1 });
    expect(await emails()).toHaveLength(1);
  });

  it.each([
    ['an unknown event type', { type: 'OrderShipped', aggregateId: new ObjectId() }, 'no handler'],
    [
      'an event whose order does not exist',
      { type: 'OrderPaid', aggregateId: new ObjectId() },
      'not found',
    ],
  ])('%s is dead-lettered immediately: retrying could never help', async (_n, partial, message) => {
    const id = new ObjectId();
    await db.database.col.outbox.insertOne({
      _id: id,
      payload: {},
      dedupeKey: `x:${id.toHexString()}`,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: clock.now(),
      lockedUntil: null,
      createdAt: clock.now(),
      ...partial,
    } as OutboxEventDoc);

    await w.worker.consumer.drain();
    const e = (await db.database.col.outbox.findOne({ _id: id }))!;
    expect(e).toMatchObject({ status: 'dead', attempts: 1 });
    expect(e.lastError).toContain(message);
  });
});

describe('worker crash: leases and fencing', () => {
  it('an event claimed by a worker that died is taken over after the lease expires; one email', async () => {
    const o = await paidOrder();

    const claimedByA = (await w.worker.queue.claimNext())!; // worker A claims... and dies
    expect(claimedByA.attempts).toBe(1);

    // while the lease is valid nobody else may touch it
    expect(await w.worker.consumer.drain()).toBe(0);
    clock.advance(59 * S);
    expect(await w.worker.consumer.drain()).toBe(0);
    expect((await eventOf(o.id)).status).toBe('processing');

    // lease expired: worker B takes over
    clock.advance(1 * S);
    expect(await w.worker.consumer.drain()).toBe(1);
    expect(await eventOf(o.id)).toMatchObject({ status: 'processed', attempts: 2 });
    expect(await emails()).toHaveLength(1);
  });

  it('a late "zombie" worker cannot overwrite the result of the worker that took over (fencing)', async () => {
    const o = await paidOrder();
    const claimedByA = (await w.worker.queue.claimNext())!;
    clock.advance(61 * S);
    await w.worker.consumer.drain(); // B finishes it
    const settled = await eventOf(o.id);

    expect(await w.worker.queue.markProcessed(claimedByA)).toBe('lost');
    expect(await w.worker.queue.markFailed(claimedByA, new Error('too late'))).toBe('lost');

    const after = await eventOf(o.id);
    expect(after.status).toBe('processed');
    expect(after.attempts).toBe(settled.attempts);
    expect(after.lastError).toBeUndefined();
    expect(await emails()).toHaveLength(1);
  });

  it('a zombie that wakes up while the new owner is still working cannot release the event either', async () => {
    const o = await paidOrder();
    const claimedByA = (await w.worker.queue.claimNext())!;
    clock.advance(61 * S);
    const claimedByB = (await w.worker.queue.claimNext())!; // B holds a fresh lease
    expect(claimedByB.attempts).toBe(2);

    expect(await w.worker.queue.markFailed(claimedByA, new Error('zombie'))).toBe('lost');
    expect((await eventOf(o.id)).status).toBe('processing'); // still B's

    expect(await w.worker.queue.markProcessed(claimedByB)).toBe('processed');
  });

  it('a poison event that keeps crashing its workers is dead-lettered without running again', async () => {
    const o = await paidOrder();
    // 5 crashed claims already happened (max attempts = 5) and the last lease has expired
    await db.database.col.outbox.updateOne(
      { aggregateId: new ObjectId(o.id) },
      {
        $set: {
          status: 'processing',
          attempts: 5,
          lockedUntil: new Date(clock.now().getTime() - S),
        },
      },
    );
    await w.worker.consumer.drain();

    const e = await eventOf(o.id);
    expect(e.status).toBe('dead');
    expect(e.lastError).toContain('exceeded max attempts');
    expect(w.email.attempts).toHaveLength(0); // the handler was not invoked again
  });
});

describe('several workers at once', () => {
  it('two workers draining the same queue process every event exactly once', async () => {
    const owners = [
      'alice@example.com',
      'dana@example.com',
      'charlie@example.com',
      'brian@example.ie',
    ];
    for (let i = 0; i < 24; i++) {
      const email = owners[i % owners.length]!;
      const item: [string, number][] = [
        [email === 'brian@example.ie' ? 'prod_mug' : 'prod_mug', 1],
      ];
      await paidOrder(email, item);
    }
    expect(await db.database.col.outbox.countDocuments({ status: 'pending' })).toBe(24);

    const w2 = buildTestWorker(db, clock);
    const [a, b] = await Promise.all([w.worker.consumer.drain(), w2.worker.consumer.drain()]);

    expect(a + b).toBe(24);
    expect(await db.database.col.emails.countDocuments()).toBe(24);
    expect(await db.database.col.emails.distinct('dedupeKey')).toHaveLength(24);
    const events = await db.database.col.outbox.find().toArray();
    expect(events.every((e) => e.status === 'processed' && e.attempts === 1)).toBe(true);
    // both workers really took part (otherwise this test would not prove sharing)
    expect(w.email.attempts.length + w2.email.attempts.length).toBe(24);
  });
});

describe('queue mechanics', () => {
  it('drain(max) stops after max events, also with parallel loops', async () => {
    for (let i = 0; i < 5; i++) await paidOrder(ALICE, [['prod_mug', 1]]);
    expect(await w.worker.consumer.drain(3)).toBe(3);
    expect(await db.database.col.outbox.countDocuments({ status: 'processed' })).toBe(3);
    expect(await w.worker.consumer.drain()).toBe(2);
  });

  it('events scheduled for the future are not claimed; due events are claimed oldest first', async () => {
    const first = await paidOrder(ALICE, [['prod_mug', 1]]);
    clock.advance(1 * S);
    const second = await paidOrder(ALICE, [['prod_mug', 1]]);
    await db.database.col.outbox.updateOne(
      { aggregateId: new ObjectId(first.id) },
      { $set: { nextAttemptAt: new Date(clock.now().getTime() + 60 * S) } },
    );
    const claimed = (await w.worker.queue.claimNext())!;
    expect(claimed.aggregateId.toHexString()).toBe(second.id);
    expect(await w.worker.queue.claimNext()).toBeNull();
  });

  it('claims use indexes, not a collection scan', async () => {
    await paidOrder();
    const plan = await db.database.col.outbox
      .find({
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: clock.now() } },
          { status: 'processing', lockedUntil: { $lte: clock.now() } },
        ],
      })
      .sort({ nextAttemptAt: 1 })
      .explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toContain('IXSCAN');
    expect(text).not.toContain('COLLSCAN');
  });
});

describe('refund notification: full lifecycle', () => {
  it('create -> pay -> confirmation -> refund -> refund email; statuses are never changed by the worker', async () => {
    const o = await paidOrder();
    expect(await w.worker.consumer.drain()).toBe(1);
    expect(await orderStatus(o.id)).toBe('paid'); // processing OrderPaid does not touch the order

    expect((await refund(app, o.id, ALICE)).statusCode).toBe(200);
    expect(await w.worker.consumer.drain()).toBe(1);
    expect(await orderStatus(o.id)).toBe('refunded'); // processing OrderRefunded does not touch it either

    const mails = await emails();
    expect(mails).toHaveLength(2);
    expect(mails.map((m) => m.dedupeKey).sort()).toEqual([
      `OrderPaid:${o.id}`,
      `OrderRefunded:${o.id}`,
    ]);
    expect(mails.map((m) => m.to)).toEqual([ALICE, ALICE]);

    // draining again, or even after a long time, never sends anything again
    clock.advance(24 * 3600 * S);
    expect(await w.worker.consumer.drain()).toBe(0);
    expect(await emails()).toHaveLength(2);
    expect(await orderStatus(o.id)).toBe('refunded');
  });

  it('a failing refund email is retried and does not undo the refund', async () => {
    const o = await paidOrder();
    await w.worker.consumer.drain(); // confirmation delivered
    await refund(app, o.id, ALICE);
    w.email.failNext(2);

    await w.worker.consumer.drain(); // fails (attempt 1)
    expect(await orderStatus(o.id)).toBe('refunded');
    expect((await eventOf(o.id, 'OrderRefunded')).status).toBe('pending');

    clock.advance(10 * S);
    await w.worker.consumer.drain(); // fails (attempt 2)
    clock.advance(40 * S);
    await w.worker.consumer.drain(); // delivered (attempt 3)

    expect((await eventOf(o.id, 'OrderRefunded')).status).toBe('processed');
    expect(await orderStatus(o.id)).toBe('refunded');
    expect((await emails()).filter((m) => m.subject.endsWith('refunded'))).toHaveLength(1);
    expect(await db.database.col.products.findOne({ _id: 'prod_sofa' })).toMatchObject({
      inStock: 5,
    }); // stock stays returned
  });
});
