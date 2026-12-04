import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { FakeClock } from '@fena/core';
import type { OrderDto, OrderListDto, ProductDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { get, order, post } from '../helpers/api';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;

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

const create = async (email = 'alice@example.com'): Promise<OrderDto> =>
  (await post(app, order(email, [['prod_mug', 1]]))).json();

describe('GET /products', () => {
  it('lists the catalogue with availability', async () => {
    const res = await get(app, '/products');
    expect(res.statusCode).toBe(200);
    const list = res.json() as ProductDto[];
    expect(list).toHaveLength(9);
    const byId = Object.fromEntries(list.map((p) => [p.id, p]));
    expect(byId.prod_mug!.available).toBe(true);
    expect(byId.prod_vintage_lamp!.available).toBe(false);
    expect(byId.prod_preorder_console!.available).toBe(true); // backorder allowed
  });

  it('adds the price for the requested currency; null when missing', async () => {
    const list = (await get(app, '/products?currency=EUR')).json() as ProductDto[];
    const byId = Object.fromEntries(list.map((p) => [p.id, p]));
    expect(byId.prod_mug!.priceMinor).toBe(1_049);
    expect(byId.prod_uk_adapter!.priceMinor).toBeNull();
  });

  it('rejects an unsupported currency', async () => {
    expect((await get(app, '/products?currency=USD')).statusCode).toBe(400);
  });
});

describe('GET /orders/:id', () => {
  it('returns the order to its owner', async () => {
    const created = await create();
    const res = await get(app, `/orders/${created.id}?email=alice@example.com`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(created);
  });

  it("another customer's order looks exactly like a missing one (A3)", async () => {
    const created = await create();
    const other = await get(app, `/orders/${created.id}?email=dana@example.com`);
    const missing = await get(app, '/orders/000000000000000000000000?email=alice@example.com');
    const unknownEmail = await get(app, `/orders/${created.id}?email=ghost@example.com`);
    for (const r of [other, missing, unknownEmail]) {
      expect(r.statusCode).toBe(404);
      expect(r.json().code).toBe('ORDER_NOT_FOUND');
    }
  });

  it('validates the id and the email', async () => {
    expect((await get(app, '/orders/not-an-id?email=alice@example.com')).statusCode).toBe(400);
    expect((await get(app, '/orders/000000000000000000000000')).statusCode).toBe(400);
  });

  it('reports an unpaid order past its deadline as expired before the scheduler runs (A24)', async () => {
    const created = await create();
    clock.advance(10 * 60_000 - 1);
    const before = (
      await get(app, `/orders/${created.id}?email=alice@example.com`)
    ).json() as OrderDto;
    expect(before.paymentStatus).toBe('pending');
    expect(before.availableActions).toEqual(['pay']);

    clock.advance(1);
    const after = (
      await get(app, `/orders/${created.id}?email=alice@example.com`)
    ).json() as OrderDto;
    expect(after.paymentStatus).toBe('expired');
    expect(after.orderStatus).toBe('cancelled');
    expect(after.availableActions).toEqual([]);

    // read-time correction only: the stored document is still pending until the scheduler runs
    const stored = await db.database.col.orders.findOne({});
    expect(stored!.paymentStatus).toBe('pending');
  });
});

describe('GET /orders (list, cursor pagination)', () => {
  it('returns only the requesting customer’s orders, newest first', async () => {
    const a1 = await create('alice@example.com');
    clock.advance(1000);
    const a2 = await create('alice@example.com');
    await create('dana@example.com');

    const res = await get(app, '/orders?email=alice@example.com');
    const body = res.json() as OrderListDto;
    expect(res.statusCode).toBe(200);
    expect(body.items.map((o) => o.id)).toEqual([a2.id, a1.id]);
    expect(body.nextCursor).toBeNull();
  });

  it('pages through 7 orders with limit 3 without gaps or duplicates', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.unshift((await create()).id);
      clock.advance(1000);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const q: string = `/orders?email=alice@example.com&limit=3${cursor ? `&cursor=${cursor}` : ''}`;
      const body = (await get(app, q)).json() as OrderListDto;
      seen.push(...body.items.map((o) => o.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(ids);
  });

  it('stays stable when many orders share the same timestamp (tie-break by _id)', async () => {
    const created: string[] = [];
    for (let i = 0; i < 6; i++) created.unshift((await create()).id); // clock not advanced
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = `/orders?email=alice@example.com&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const body = (await get(app, q)).json() as OrderListDto;
      seen.push(...body.items.map((o) => o.id));
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(created);
  });

  it('exposes the effective status for each order in the list', async () => {
    await create();
    clock.advance(11 * 60_000);
    const body = (await get(app, '/orders?email=alice@example.com')).json() as OrderListDto;
    expect(body.items[0]!.paymentStatus).toBe('expired');
  });

  it('validates input and the cursor', async () => {
    expect((await get(app, '/orders')).statusCode).toBe(400);
    expect((await get(app, '/orders?email=alice@example.com&limit=0')).statusCode).toBe(400);
    expect((await get(app, '/orders?email=alice@example.com&limit=101')).statusCode).toBe(400);
    expect((await get(app, '/orders?email=alice@example.com&cursor=garbage')).statusCode).toBe(400);
  });

  it('unknown email -> 404 CUSTOMER_NOT_FOUND; a customer with no orders gets an empty list', async () => {
    expect((await get(app, '/orders?email=ghost@example.com')).statusCode).toBe(404);
    const empty = (await get(app, '/orders?email=dana@example.com')).json() as OrderListDto;
    expect(empty).toEqual({ items: [], nextCursor: null });
  });

  it('uses the customer_list index (no collection scan)', async () => {
    await create();
    const cust = (await db.database.col.customers.findOne({ email: 'alice@example.com' }))!;
    const plan = await db.database.col.orders
      .find({ customerId: cust._id })
      .sort({ createdAt: -1, _id: -1 })
      .explain('queryPlanner');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('customer_list');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).not.toContain('COLLSCAN');
  });
});
