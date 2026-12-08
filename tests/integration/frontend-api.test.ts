import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { FakeClock } from '@fena/core';
import type { CustomerProfileDto, EmailDto, OrderDto, QuoteDto } from '@fena/shared';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { buildTestWorker } from '../helpers/testWorker';
import { get, order, pay, post, refund } from '../helpers/api';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;
const ALICE = 'alice@example.com';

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

const quote = (body: unknown) =>
  app.inject({ method: 'POST', url: '/orders/quote', payload: body as object });
const stock = async (id: string) => (await db.database.col.products.findOne({ _id: id }))!.inStock;

describe('GET /customers/profile (stand-in for the session, A45)', () => {
  it('returns currency, country and only the coupons that can still be used', async () => {
    const res = await get(app, `/customers/profile?email=${ALICE}`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as CustomerProfileDto;
    expect(body).toMatchObject({
      name: 'Alice Smith',
      email: ALICE,
      orderCurrency: 'GBP',
      deliveryCountry: 'GB',
    });
    expect(body.coupons.map((c) => c.code).sort()).toEqual(['FURN20', 'WELCOME10']); // OLD50 is expired
  });

  it('matches the email case-insensitively and reports mixed country/currency as is (A6)', async () => {
    const body = (
      await get(app, '/customers/profile?email=%20CHARLIE@Example.com')
    ).json() as CustomerProfileDto;
    expect(body).toMatchObject({
      email: 'charlie@example.com',
      orderCurrency: 'EUR',
      deliveryCountry: 'GB',
      coupons: [],
    });
  });

  it('a used coupon disappears from the list', async () => {
    await post(app, order(ALICE, [['prod_mug', 1]], 'WELCOME10'));
    const body = (await get(app, `/customers/profile?email=${ALICE}`)).json() as CustomerProfileDto;
    expect(body.coupons.map((c) => c.code)).toEqual(['FURN20']);
  });

  it('unknown email -> 404, bad input -> 400', async () => {
    expect((await get(app, '/customers/profile?email=ghost@example.com')).json().code).toBe(
      'CUSTOMER_NOT_FOUND',
    );
    expect((await get(app, '/customers/profile?email=nope')).statusCode).toBe(400);
    expect((await get(app, '/customers/profile')).statusCode).toBe(400);
  });
});

describe('POST /orders/quote (price preview)', () => {
  const request = order(
    ALICE,
    [
      ['prod_sofa', 1],
      ['prod_mug', 2],
    ],
    'WELCOME10',
  );

  it('returns exactly the numbers the created order will have', async () => {
    const q = (await quote(request)).json() as QuoteDto;
    const created = (await post(app, request)).json() as OrderDto;
    expect(q.pricing).toEqual(created.pricing);
    expect(q.items).toEqual(created.items);
    expect(q.coupon).toEqual(created.coupon);
    expect(q).toMatchObject({
      currency: 'GBP',
      deliveryCountry: 'GB',
      pricing: { totalMinor: 99_034 },
    });
  });

  it('has no side effects: no stock reserved, no coupon consumed, no order created', async () => {
    for (let i = 0; i < 3; i++) expect((await quote(request)).statusCode).toBe(200);
    expect(await stock('prod_sofa')).toBe(5);
    expect(await stock('prod_mug')).toBe(100);
    expect(await db.database.col.orders.countDocuments()).toBe(0);
    const alice = (await db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!;
    expect(alice.discountCoupons.find((c) => c.code === 'WELCOME10')!.expired).toBe(false);
    expect(await db.database.col.outbox.countDocuments()).toBe(0);
  });

  it('applies the same validation as creation', async () => {
    expect((await quote(order('ghost@example.com', [['prod_mug', 1]]))).json().code).toBe(
      'CUSTOMER_NOT_FOUND',
    );
    expect((await quote(order(ALICE, [['prod_ghost', 1]]))).json().code).toBe('PRODUCT_NOT_FOUND');
    expect((await quote(order('charlie@example.com', [['prod_uk_adapter', 1]]))).json().code).toBe(
      'PRICE_NOT_AVAILABLE',
    );
    const coupon = await quote(order(ALICE, [['prod_headphones', 1]], 'FURN20'));
    expect(coupon.statusCode).toBe(422);
    expect(coupon.json().details.reason).toBe('NO_ELIGIBLE_ITEMS');
    expect((await quote({ email: ALICE, items: [] })).statusCode).toBe(400);
    expect((await quote({ ...request, totalMinor: 1 })).statusCode).toBe(400);
  });

  it('does not check stock (it reserves nothing); creating the order is what can fail', async () => {
    const lamp = order(ALICE, [['prod_vintage_lamp', 1]]);
    expect((await quote(lamp)).statusCode).toBe(200);
    expect((await post(app, lamp)).statusCode).toBe(409);
  });

  it('a coupon that was already used is rejected in the preview too', async () => {
    await post(app, order(ALICE, [['prod_mug', 1]], 'WELCOME10'));
    const res = await quote(order(ALICE, [['prod_mug', 1]], 'WELCOME10'));
    expect(res.statusCode).toBe(422);
    expect(res.json().details.reason).toBe('EXPIRED');
  });
});

describe('GET /orders/:id/emails (simulated mailbox)', () => {
  it('is empty until the worker delivers, then shows the confirmation, then the refund email', async () => {
    const w = buildTestWorker(db, clock);
    const o = (await post(app, order(ALICE, [['prod_mug', 1]]))).json() as OrderDto;
    await pay(app, o.id, ALICE, 'success');

    const before = (await get(app, `/orders/${o.id}/emails?email=${ALICE}`)).json() as EmailDto[];
    expect(before).toEqual([]); // the API itself never sends

    await w.worker.consumer.drain();
    const afterPay = (await get(app, `/orders/${o.id}/emails?email=${ALICE}`)).json() as EmailDto[];
    expect(afterPay).toHaveLength(1);
    expect(afterPay[0]).toMatchObject({ to: ALICE, subject: `Order ${o.orderNumber} confirmed` });
    expect(afterPay[0]!.body).toContain(o.orderNumber);

    await refund(app, o.id, ALICE);
    await w.worker.consumer.drain();
    const afterRefund = (
      await get(app, `/orders/${o.id}/emails?email=${ALICE}`)
    ).json() as EmailDto[];
    expect(afterRefund.map((e) => e.subject)).toEqual([
      `Order ${o.orderNumber} confirmed`,
      `Order ${o.orderNumber} refunded`,
    ]);
  });

  it("is protected like the order itself: someone else's order looks missing", async () => {
    const o = (await post(app, order(ALICE, [['prod_mug', 1]]))).json() as OrderDto;
    const other = await get(app, `/orders/${o.id}/emails?email=dana@example.com`);
    expect(other.statusCode).toBe(404);
    expect(other.json().code).toBe('ORDER_NOT_FOUND');
    expect((await get(app, `/orders/${o.id}/emails`)).statusCode).toBe(400);
  });
});
