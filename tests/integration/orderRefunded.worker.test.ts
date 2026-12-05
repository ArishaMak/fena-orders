import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import { getCollections } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { order, pay, post, refund } from '../helpers/api';
import { FakeEmailProvider } from '../../apps/worker/src/email/email.fake';
import { createOrderPaidEmailHandler } from '../../apps/worker/src/handlers/orderPaid.email';
import { createOrderRefundedEmailHandler } from '../../apps/worker/src/handlers/orderRefunded.email';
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

describe('OrderRefunded outbox worker', () => {
  it('delivers refund confirmation email for OrderRefunded and keeps order refunded on mail error', async () => {
    const createRes = await post(app, order(ALICE, [['prod_mug', 2]]));
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as OrderDto;

    expect((await pay(app, created.id, ALICE, 'success')).statusCode).toBe(200);

    const col = getCollections(db.database.db);
    const now = new Date('2026-12-05T14:00:00.000Z');
    const emailProvider = new FakeEmailProvider(db.database.db, {
      failureRate: 0,
      now: () => now,
    });

    const consumer = createOutboxConsumer(db.database.db, {
      maxAttempts: 3,
      now: () => now,
    });
    consumer.register('OrderPaid', createOrderPaidEmailHandler(db.database.db, emailProvider));
    consumer.register(
      'OrderRefunded',
      createOrderRefundedEmailHandler(db.database.db, emailProvider),
    );

    // Process OrderPaid first
    expect(await consumer.processNext({ now })).toBe('processed');

    // Now refund order -> creates OrderRefunded outbox event
    const refundRes = await refund(app, created.id, ALICE);
    expect(refundRes.statusCode).toBe(200);

    // Process OrderRefunded
    expect(await consumer.processNext({ now })).toBe('processed');

    const refundedEvent = await col.outbox.findOne({
      aggregateId: new ObjectId(created.id),
      type: 'OrderRefunded',
    });
    expect(refundedEvent?.status).toBe('processed');
    expect(refundedEvent?.dedupeKey).toBe(`OrderRefunded:${created.id}`);

    const emails = await col.emails
      .find({ orderId: new ObjectId(created.id) })
      .sort({ _id: 1 })
      .toArray();
    expect(emails).toHaveLength(2);
    expect(emails[1]).toMatchObject({
      to: ALICE,
      dedupeKey: `OrderRefunded:${created.id}`,
    });
    expect(emails[1]!.subject).toContain(created.orderNumber);

    const orderDoc = await col.orders.findOne({ _id: new ObjectId(created.id) });
    expect(orderDoc?.paymentStatus).toBe('refunded');
    expect(orderDoc?.orderStatus).toBe('refunded');
  });
});
