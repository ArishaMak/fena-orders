import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SEED_CUSTOMERS, SEED_PRODUCTS, ensureIndexes, withTransaction } from '@fena/core';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';

let testDb: TestDatabase;
let app: FastifyInstance;

beforeAll(async () => {
  testDb = await startTestDatabase();
  ({ app } = await buildTestApp(testDb));
});

afterAll(async () => {
  await app?.close();
  await testDb?.stop();
});

describe('foundation: API', () => {
  it('GET /health is ok and carries a request id', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('GET /ready checks the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
  });

  it('unknown routes use the unified error format', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('foundation: database', () => {
  it('seed loaded all customers and products', async () => {
    const { col } = testDb.database;
    expect(await col.customers.countDocuments()).toBe(SEED_CUSTOMERS.length);
    expect(await col.products.countDocuments()).toBe(SEED_PRODUCTS.length);
  });

  it('ensureIndexes is idempotent', async () => {
    await ensureIndexes(testDb.database.db);
    await ensureIndexes(testDb.database.db);
    const names = (await testDb.database.col.orders.indexes()).map((i) => i.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'customer_list',
        'order_number_unique',
        'idempotency_unique',
        'expiry_scan',
      ]),
    );
  });

  it('customer email is unique', async () => {
    const dup = { ...SEED_CUSTOMERS[0]!, _id: 'cus_duplicate' };
    await expect(testDb.database.col.customers.insertOne(dup)).rejects.toThrow(/E11000/);
  });

  it('a transaction rolls back every write when the callback throws', async () => {
    const { client, col } = testDb.database;
    const before = (await col.products.findOne(
      { _id: 'prod_desk' },
      { projection: { inStock: 1 } },
    ))!.inStock;

    await expect(
      withTransaction(client, async (session) => {
        await col.products.updateOne({ _id: 'prod_desk' }, { $inc: { inStock: -1 } }, { session });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const after = (await col.products.findOne(
      { _id: 'prod_desk' },
      { projection: { inStock: 1 } },
    ))!.inStock;
    expect(after).toBe(before);
  });

  it('a transaction commits and returns the callback result', async () => {
    const { client, col } = testDb.database;
    const result = await withTransaction(client, async (session) => {
      const r = await col.products.updateOne(
        { _id: 'prod_mug' },
        { $inc: { inStock: -2 } },
        { session },
      );
      return r.modifiedCount;
    });
    expect(result).toBe(1);
    expect((await col.products.findOne({ _id: 'prod_mug' }))!.inStock).toBe(98);
  });
});
