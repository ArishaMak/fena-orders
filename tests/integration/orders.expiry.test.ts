import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ObjectId } from 'mongodb';
import type { FakeClock } from '@fena/core';
import type { OrderDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { order, pay, post } from '../helpers/api';
import { createExpireOrdersJob } from '../../apps/worker/src/scheduler/expireOrders.job';
import { createExpiryScheduler } from '../../apps/worker/src/scheduler/scheduler';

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

async function createOrder(email = ALICE): Promise<OrderDto> {
  const res = await post(app, order(email, [['prod_mug', 1]]));
  expect(res.statusCode).toBe(201);
  return res.json() as OrderDto;
}

describe('order expiry scheduler', () => {
  it('expires pending and failed orders past 10 minutes without touching fresh or paid orders', async () => {
    const pendingOrder = await createOrder(ALICE);

    const failedOrder = await createOrder(ALICE);
    await pay(app, failedOrder.id, ALICE, 'fail');

    const paidOrder = await createOrder(ALICE);
    await pay(app, paidOrder.id, ALICE, 'success');

    // Advance past 10 minutes so the first two orders expire
    clock.advance(10 * MIN);

    // Create a fresh order right after advancing time
    const freshOrder = await createOrder(ALICE);

    const job = createExpireOrdersJob(db.database.db, db.database.client, {
      batchSize: 50,
      now: () => clock.now(),
    });
    const scheduler = createExpiryScheduler(job, {
      intervalSeconds: 30,
      now: () => clock.now(),
    });

    const result = await scheduler.runOnce();
    expect(result.expiredCount).toBe(2);
    expect(new Set(result.expiredOrderIds)).toEqual(new Set([pendingOrder.id, failedOrder.id]));

    const pendingDoc = await db.database.col.orders.findOne({ _id: new ObjectId(pendingOrder.id) });
    const failedDoc = await db.database.col.orders.findOne({ _id: new ObjectId(failedOrder.id) });
    const paidDoc = await db.database.col.orders.findOne({ _id: new ObjectId(paidOrder.id) });
    const freshDoc = await db.database.col.orders.findOne({ _id: new ObjectId(freshOrder.id) });

    expect(pendingDoc?.paymentStatus).toBe('expired');
    expect(pendingDoc?.orderStatus).toBe('cancelled');
    expect(pendingDoc?.expiredAt).toEqual(clock.now());
    expect(pendingDoc?.statusHistory.at(-1)).toMatchObject({
      from: 'pending',
      to: 'expired',
      at: clock.now(),
    });
    expect(failedDoc?.paymentStatus).toBe('expired');
    expect(paidDoc?.paymentStatus).toBe('paid');
    expect(freshDoc?.paymentStatus).toBe('pending');
  });
});
