import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { getCollections } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { order, pay, post } from '../helpers/api';
import { FakeEmailProvider } from '../../apps/worker/src/email/email.fake';
import { createOrderPaidEmailHandler } from '../../apps/worker/src/handlers/orderPaid.email';
import { createOutboxConsumer } from '../../apps/worker/src/queue/outbox.consumer';

let db: TestDatabase;
let app: FastifyInstance;

const ALICE = 'alice@example.com';

beforeAll(async () => {
  db = await startTestDatabase();
  ({ app } = await buildTestApp(db));
});

afterAll(async () => {
  await app?.close();
  await db?.stop();
});

beforeEach(async () => {
  await db.reset();
});

async function createAndPayOrder(email = ALICE): Promise<OrderDto> {
  const createRes = await post(app, order(email, [['prod_mug', 1]]));
  expect(createRes.statusCode).toBe(201);
  const created = createRes.json() as OrderDto;

  const payRes = await pay(app, created.id, email, 'success');
  expect(payRes.statusCode).toBe(200);
  return payRes.json() as OrderDto;
}

describe('outbox worker (stage 6)', () => {
  it('retries failed email twice and succeeds on the 3rd attempt with exactly one email sent', async () => {
    const paidOrder = await createAndPayOrder(ALICE);
    const col = getCollections(db.database.db);

    let callCount = 0;
    const fakeEmail = new FakeEmailProvider(db.database.db, {
      failureRate: 0,
      now: () => new Date('2026-12-05T12:05:00.000Z'),
    });
    const baseSend = fakeEmail.send.bind(fakeEmail);

    const consumer = createOutboxConsumer(db.database.db, {
      leaseSeconds: 60,
      maxAttempts: 5,
      backoff: { baseDelayMs: 1000, maxDelayMs: 10_000, jitterRatio: 0 },
      now: () => new Date('2026-12-05T12:05:00.000Z'),
    });

    consumer.register(
      'OrderPaid',
      createOrderPaidEmailHandler(db.database.db, {
        send: async (input) => {
          callCount++;
          if (callCount <= 2) {
            throw new Error(`SMTP temporary failure #${callCount}`);
          }
          return baseSend(input);
        },
      }),
    );

    const t0 = new Date('2026-12-05T12:05:00.000Z');

    // Attempt 1 -> fails and schedules retry
    const res1 = await consumer.processNext({ now: t0 });
    expect(res1).toBe('retry');

    let event = await col.outbox.findOne({ aggregateId: new ObjectId(paidOrder.id) });
    expect(event?.status).toBe('pending');
    expect(event?.attempts).toBe(1);
    expect(event?.nextAttemptAt.getTime()).toBeGreaterThan(t0.getTime());

    // Force due time for attempt 2 -> fails again
    await col.outbox.updateOne({ _id: event!._id }, { $set: { nextAttemptAt: t0 } });
    const res2 = await consumer.processNext({ now: t0 });
    expect(res2).toBe('retry');

    event = await col.outbox.findOne({ aggregateId: new ObjectId(paidOrder.id) });
    expect(event?.status).toBe('pending');
    expect(event?.attempts).toBe(2);

    // Force due time for attempt 3 -> succeeds
    await col.outbox.updateOne({ _id: event!._id }, { $set: { nextAttemptAt: t0 } });
    const res3 = await consumer.processNext({ now: t0 });
    expect(res3).toBe('processed');

    const finalEvent = await col.outbox.findOne({ aggregateId: new ObjectId(paidOrder.id) });
    expect(finalEvent?.status).toBe('processed');
    expect(finalEvent?.attempts).toBe(3);
    expect(finalEvent?.processedAt).toBeInstanceOf(Date);

    const sentEmails = await col.emails.find({ orderId: new ObjectId(paidOrder.id) }).toArray();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({
      to: ALICE,
      dedupeKey: `OrderPaid:${paidOrder.id}`,
    });
    expect(sentEmails[0]!.subject).toContain(paidOrder.orderNumber);
  });

  it('recovers an event when a worker dies mid-flight and its lease expires', async () => {
    const paidOrder = await createAndPayOrder(ALICE);
    const col = getCollections(db.database.db);

    const now = new Date('2026-12-05T12:10:00.000Z');
    const expiredLease = new Date(now.getTime() - 5_000);

    // Simulate worker #1 crashing after claiming the event, before marking processed.
    await col.outbox.updateOne(
      { aggregateId: new ObjectId(paidOrder.id), type: 'OrderPaid' },
      {
        $set: {
          status: 'processing',
          attempts: 1,
          lockedUntil: expiredLease,
        },
      },
    );

    const emailProvider = new FakeEmailProvider(db.database.db, {
      failureRate: 0,
      now: () => now,
    });

    const consumer2 = createOutboxConsumer(db.database.db, {
      leaseSeconds: 60,
      maxAttempts: 5,
      now: () => now,
    });
    consumer2.register('OrderPaid', createOrderPaidEmailHandler(db.database.db, emailProvider));

    const outcome = await consumer2.processNext({ now });
    expect(outcome).toBe('processed');

    const updatedEvent = await col.outbox.findOne({ aggregateId: new ObjectId(paidOrder.id) });
    expect(updatedEvent?.status).toBe('processed');
    expect(updatedEvent?.attempts).toBe(2);
    expect(updatedEvent?.lockedUntil).toBeNull();

    const sentEmails = await col.emails.find({ orderId: new ObjectId(paidOrder.id) }).toArray();
    expect(sentEmails).toHaveLength(1);
  });

  it('supports simulated random email failures via FakeEmailProvider and succeeds on retry', async () => {
    const paidOrder = await createAndPayOrder(ALICE);
    const col = getCollections(db.database.db);

    // Deterministic sequence: first call < 0.5 (fails), second call >= 0.5 (succeeds)
    const seq = [0.2, 0.9];
    let idx = 0;
    const fakeEmail = new FakeEmailProvider(db.database.db, {
      failureRate: 0.5,
      random: () => seq[idx++] ?? 0.9,
      now: () => new Date('2026-12-05T12:15:00.000Z'),
    });

    const t0 = new Date('2026-12-05T12:15:00.000Z');
    const consumer = createOutboxConsumer(db.database.db, {
      maxAttempts: 4,
      backoff: { baseDelayMs: 500, maxDelayMs: 5000, jitterRatio: 0 },
      now: () => t0,
    });
    consumer.register('OrderPaid', createOrderPaidEmailHandler(db.database.db, fakeEmail));

    expect(await consumer.processNext({ now: t0 })).toBe('retry');
    await col.outbox.updateOne(
      { aggregateId: new ObjectId(paidOrder.id) },
      { $set: { nextAttemptAt: t0 } },
    );
    expect(await consumer.processNext({ now: t0 })).toBe('processed');

    const sentEmails = await col.emails.find({ orderId: new ObjectId(paidOrder.id) }).toArray();
    expect(sentEmails).toHaveLength(1);
  });

  it('moves to DLQ (dead) after maxAttempts and never changes order paid status on email failure', async () => {
    const paidOrder = await createAndPayOrder(ALICE);
    const col = getCollections(db.database.db);

    const alwaysFailingEmail = {
      send: async () => {
        throw new Error('Mail server permanently unavailable');
      },
    };

    const t0 = new Date('2026-12-05T12:20:00.000Z');
    const consumer = createOutboxConsumer(db.database.db, {
      maxAttempts: 3,
      backoff: { baseDelayMs: 100, maxDelayMs: 1000, jitterRatio: 0 },
      now: () => t0,
    });
    consumer.register('OrderPaid', createOrderPaidEmailHandler(db.database.db, alwaysFailingEmail));

    expect(await consumer.processNext({ now: t0 })).toBe('retry');
    await col.outbox.updateOne(
      { aggregateId: new ObjectId(paidOrder.id) },
      { $set: { nextAttemptAt: t0 } },
    );

    expect(await consumer.processNext({ now: t0 })).toBe('retry');
    await col.outbox.updateOne(
      { aggregateId: new ObjectId(paidOrder.id) },
      { $set: { nextAttemptAt: t0 } },
    );

    expect(await consumer.processNext({ now: t0 })).toBe('dead');

    const event = await col.outbox.findOne({ aggregateId: new ObjectId(paidOrder.id) });
    expect(event?.status).toBe('dead');
    expect(event?.attempts).toBe(3);
    expect(event?.lastError).toContain('Mail server permanently unavailable');

    const sentEmails = await col.emails.find({ orderId: new ObjectId(paidOrder.id) }).toArray();
    expect(sentEmails).toHaveLength(0);

    // Order must remain paid and confirmed despite email failures and DLQ
    const orderDoc = await col.orders.findOne({ _id: new ObjectId(paidOrder.id) });
    expect(orderDoc?.paymentStatus).toBe('paid');
    expect(orderDoc?.orderStatus).toBe('confirmed');
  });
});
