import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { FakeClock } from '@fena/core';
import { startTestDatabase, type TestDatabase } from '../helpers/testDatabase';
import { buildTestApp } from '../helpers/testApp';
import { order, post } from '../helpers/api';

let db: TestDatabase;
let app: FastifyInstance;
let clock: FakeClock;

const stock = async (id: string) => (await db.database.col.products.findOne({ _id: id }))!.inStock;
const orderCount = () => db.database.col.orders.countDocuments();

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

describe('POST /orders: happy path and pricing', () => {
  it('creates a GB order with VAT, snapshots, 10-minute deadline and reserved stock', async () => {
    const res = await post(
      app,
      order('alice@example.com', [
        ['prod_sofa', 1],
        ['prod_mug', 2],
      ]),
    );
    expect(res.statusCode).toBe(201);
    const body = res.json();

    expect(body).toMatchObject({
      customerEmail: 'alice@example.com',
      currency: 'GBP',
      deliveryCountry: 'GB',
      paymentStatus: 'pending',
      orderStatus: 'created',
      availableActions: ['pay'],
      coupon: null,
      pricing: {
        subtotalMinor: 91_698,
        discountMinor: 0,
        taxableMinor: 91_698,
        vatBps: 2000,
        vatMinor: 18_340, // 18,339.6 rounded half up
        totalMinor: 110_038,
      },
    });
    expect(body.orderNumber).toMatch(/^FN-[A-Z2-9]{8}$/);
    expect(res.headers.location).toBe(`/orders/${body.id}`);
    expect(new Date(body.expiresAt).getTime() - new Date(body.createdAt).getTime()).toBe(
      10 * 60_000,
    );
    expect(body.items).toHaveLength(2);
    expect(body.statusHistory).toEqual([
      expect.objectContaining({ from: null, to: 'pending', reason: 'order created' }),
    ]);

    expect(await stock('prod_sofa')).toBe(4);
    expect(await stock('prod_mug')).toBe(98);
  });

  it('uses the IE rate and EUR prices for an Irish customer', async () => {
    const res = await post(app, order('brian@example.ie', [['prod_headphones', 2]]));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      currency: 'EUR',
      deliveryCountry: 'IE',
      pricing: { subtotalMinor: 34_998, vatBps: 2300, vatMinor: 8_050, totalMinor: 43_048 },
    });
  });

  it('GB delivery with EUR prices: country decides VAT, currency decides price (A6)', async () => {
    const res = await post(app, order('charlie@example.com', [['prod_desk', 1]]));
    expect(res.json().pricing).toMatchObject({
      subtotalMinor: 39_900,
      vatBps: 2000,
      vatMinor: 7_980,
    });
  });

  it('matches the email case-insensitively and ignores surrounding spaces (A2)', async () => {
    const res = await post(app, order('  ALICE@Example.COM ', [['prod_mug', 1]]));
    expect(res.statusCode).toBe(201);
    expect(res.json().customerEmail).toBe('alice@example.com');
  });

  it('allows ordering backorder-enabled products; stock goes negative (A18)', async () => {
    const res = await post(app, order('alice@example.com', [['prod_preorder_console', 2]]));
    expect(res.statusCode).toBe(201);
    expect(await stock('prod_preorder_console')).toBe(-2);
  });
});

describe('POST /orders: rejections', () => {
  it('unknown customer -> 404 CUSTOMER_NOT_FOUND and nothing is written', async () => {
    const res = await post(app, order('nobody@example.com', [['prod_mug', 1]]));
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('CUSTOMER_NOT_FOUND');
    expect(await orderCount()).toBe(0);
    expect(await stock('prod_mug')).toBe(100);
  });

  it.each([
    ['no items', { email: 'alice@example.com', items: [] }],
    ['zero quantity', order('alice@example.com', [['prod_mug', 0]])],
    [
      'fractional quantity',
      { email: 'alice@example.com', items: [{ productId: 'prod_mug', quantity: 1.5 }] },
    ],
    ['quantity above limit', order('alice@example.com', [['prod_mug', 100]])],
    ['invalid email', order('not-an-email', [['prod_mug', 1]])],
    ['missing email', { items: [{ productId: 'prod_mug', quantity: 1 }] }],
    [
      'client-sent price (strict schema)',
      { ...order('alice@example.com', [['prod_mug', 1]]), totalMinor: 1 },
    ],
    [
      'client-sent item price',
      {
        email: 'alice@example.com',
        items: [{ productId: 'prod_mug', quantity: 1, unitPriceMinor: 1 }],
      },
    ],
    [
      'duplicate products',
      order('alice@example.com', [
        ['prod_mug', 1],
        ['prod_mug', 2],
      ]),
    ],
  ])('%s -> 400 VALIDATION_ERROR', async (_name, body) => {
    const res = await post(app, body);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
    expect(await orderCount()).toBe(0);
  });

  it('empty body -> 400', async () => {
    const res = await app.inject({ method: 'POST', url: '/orders' });
    expect(res.statusCode).toBe(400);
  });

  it('unknown product -> 404 and reports which', async () => {
    const res = await post(
      app,
      order('alice@example.com', [
        ['prod_mug', 1],
        ['prod_ghost', 1],
      ]),
    );
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      code: 'PRODUCT_NOT_FOUND',
      details: { productIds: ['prod_ghost'] },
    });
    expect(await stock('prod_mug')).toBe(100);
  });

  it('product without a price in the customer currency -> 422 PRICE_NOT_AVAILABLE (A5)', async () => {
    const res = await post(
      app,
      order('charlie@example.com', [
        ['prod_desk', 1],
        ['prod_uk_adapter', 1],
      ]),
    );
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('PRICE_NOT_AVAILABLE');
    expect(await stock('prod_desk')).toBe(20);
  });

  it('the same product is orderable by a GBP customer', async () => {
    const res = await post(app, order('alice@example.com', [['prod_uk_adapter', 1]]));
    expect(res.statusCode).toBe(201);
  });

  it('insufficient stock -> 409, and stock of the OTHER lines is rolled back (atomicity)', async () => {
    const res = await post(
      app,
      order('alice@example.com', [
        ['prod_desk', 1],
        ['prod_vintage_lamp', 1],
        ['prod_mug', 1],
      ]),
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: { productId: 'prod_vintage_lamp', requested: 1, available: 0 },
    });
    expect(await stock('prod_desk')).toBe(20);
    expect(await stock('prod_mug')).toBe(100);
    expect(await orderCount()).toBe(0);
  });

  it('requesting more than available (not just zero stock) -> 409', async () => {
    const res = await post(app, order('alice@example.com', [['prod_tv', 4]]));
    expect(res.statusCode).toBe(409);
    expect(await stock('prod_tv')).toBe(3);
  });
});

describe('POST /orders: coupons', () => {
  it('applies a global coupon and consumes it (A14)', async () => {
    const res = await post(
      app,
      order(
        'alice@example.com',
        [
          ['prod_sofa', 1],
          ['prod_mug', 2],
        ],
        'welcome10',
      ),
    );
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.coupon).toEqual({ code: 'WELCOME10', discountPercentage: 10, category: null });
    expect(body.pricing).toMatchObject({
      discountMinor: 9_170, // 8,990 + 180
      taxableMinor: 82_528,
      vatMinor: 16_506,
      totalMinor: 99_034,
    });

    const alice = (await db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!;
    const used = alice.discountCoupons.find((c) => c.code === 'WELCOME10')!;
    expect(used.expired).toBe(true);
    expect(used.redeemedByOrderId?.toHexString()).toBe(body.id);
    // other coupons untouched
    expect(alice.discountCoupons.find((c) => c.code === 'FURN20')!.expired).toBe(false);
  });

  it('a used coupon cannot be used again -> 422', async () => {
    await post(app, order('alice@example.com', [['prod_mug', 1]], 'WELCOME10'));
    const res = await post(app, order('alice@example.com', [['prod_mug', 1]], 'WELCOME10'));
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'COUPON_NOT_APPLICABLE',
      details: { reason: 'EXPIRED' },
    });
    expect(await orderCount()).toBe(1);
  });

  it('category coupon discounts only matching lines', async () => {
    const res = await post(
      app,
      order(
        'alice@example.com',
        [
          ['prod_sofa', 1],
          ['prod_headphones', 1],
        ],
        'FURN20',
      ),
    );
    expect(res.statusCode).toBe(201);
    const items = res.json().items as { productId: string; lineDiscountMinor: number }[];
    expect(items.find((i) => i.productId === 'prod_sofa')!.lineDiscountMinor).toBe(17_980);
    expect(items.find((i) => i.productId === 'prod_headphones')!.lineDiscountMinor).toBe(0);
  });

  it.each([
    [
      'category coupon with no matching item',
      'FURN20',
      [['prod_headphones', 1]],
      'NO_ELIGIBLE_ITEMS',
    ],
    ['expired coupon', 'OLD50', [['prod_mug', 1]], 'EXPIRED'],
    ['unknown coupon', 'NOPE', [['prod_mug', 1]], 'NOT_FOUND'],
    ["another customer's coupon", 'ELEC15', [['prod_headphones', 1]], 'NOT_FOUND'],
  ] as const)('%s -> 422 and the order is not created', async (_n, code, items, reason) => {
    const res = await post(
      app,
      order('alice@example.com', items.map((i) => [...i]) as [string, number][], code),
    );
    expect(res.statusCode).toBe(422);
    expect(res.json().details.reason).toBe(reason);
    expect(await orderCount()).toBe(0);
    expect(await stock(items[0]![0])).toBeGreaterThan(0);
  });

  it('a failed order does not burn the coupon (rollback)', async () => {
    const res = await post(
      app,
      order('alice@example.com', [['prod_vintage_lamp', 1]], 'WELCOME10'),
    );
    expect(res.statusCode).toBe(409);
    const alice = (await db.database.col.customers.findOne({ _id: 'cus_gb_alice' }))!;
    expect(alice.discountCoupons.find((c) => c.code === 'WELCOME10')!.expired).toBe(false);
  });
});

describe('POST /orders: concurrency (real MongoDB transactions)', () => {
  it('20 parallel orders for 3 TVs: exactly 3 succeed, stock ends at 0, never negative', async () => {
    const emails = [
      'alice@example.com',
      'brian@example.ie',
      'charlie@example.com',
      'dana@example.com',
    ];
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        post(app, order(emails[i % emails.length]!, [['prod_tv', 1]])),
      ),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(3);
    expect(codes.filter((c) => c === 409)).toHaveLength(17);
    expect(codes.every((c) => c === 201 || c === 409)).toBe(true);
    expect(await stock('prod_tv')).toBe(0);
    expect(await orderCount()).toBe(3);
  });

  it('the last unit of a product goes to exactly one of 10 buyers', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        post(app, order('alice@example.com', [['prod_limited_chair', 1]])),
      ),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(await stock('prod_limited_chair')).toBe(0);
  });

  it('stock is conserved: sold units + remaining stock = initial stock', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        post(app, order('alice@example.com', [['prod_sofa', (i % 3) + 1]])),
      ),
    );
    const sold = results
      .filter((r) => r.statusCode === 201)
      .reduce((n, r) => n + r.json().items[0].quantity, 0);
    expect(sold + (await stock('prod_sofa'))).toBe(5);
    expect(await stock('prod_sofa')).toBeGreaterThanOrEqual(0);
  });

  it('orders with the same products in opposite order do not deadlock or lose stock', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        post(
          app,
          order(
            'dana@example.com',
            i % 2 === 0
              ? [
                  ['prod_desk', 1],
                  ['prod_sofa', 1],
                ]
              : [
                  ['prod_sofa', 1],
                  ['prod_desk', 1],
                ],
          ),
        ),
      ),
    );
    const ok = results.filter((r) => r.statusCode === 201).length;
    expect(ok).toBe(5); // sofa has 5 units
    expect(await stock('prod_sofa')).toBe(0);
    expect(await stock('prod_desk')).toBe(20 - ok);
  });

  it('one coupon in 5 parallel orders: exactly one succeeds, failed orders reserve no stock', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(app, order('alice@example.com', [['prod_mug', 1]], 'WELCOME10')),
      ),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 422)).toHaveLength(4);
    expect(await stock('prod_mug')).toBe(99);
    expect(await orderCount()).toBe(1);
  });
});

describe('POST /orders: idempotency', () => {
  const KEY = 'checkout-attempt-0001';

  it('the same key and request returns the original order, with no second order or reservation', async () => {
    const first = await post(app, order('alice@example.com', [['prod_mug', 2]]), {
      'idempotency-key': KEY,
    });
    const second = await post(app, order('alice@example.com', [['prod_mug', 2]]), {
      'idempotency-key': KEY,
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json().id).toBe(first.json().id);
    expect(await orderCount()).toBe(1);
    expect(await stock('prod_mug')).toBe(98);
  });

  it('replay is recognised even if items are sent in a different order', async () => {
    const a = await post(
      app,
      order('alice@example.com', [
        ['prod_mug', 1],
        ['prod_desk', 1],
      ]),
      { 'idempotency-key': KEY },
    );
    const b = await post(
      app,
      order('alice@example.com', [
        ['prod_desk', 1],
        ['prod_mug', 1],
      ]),
      { 'idempotency-key': KEY },
    );
    expect(b.json().id).toBe(a.json().id);
  });

  it('the same key with a different request -> 422 IDEMPOTENCY_KEY_REUSED', async () => {
    await post(app, order('alice@example.com', [['prod_mug', 1]]), { 'idempotency-key': KEY });
    const res = await post(app, order('alice@example.com', [['prod_mug', 5]]), {
      'idempotency-key': KEY,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await orderCount()).toBe(1);
  });

  it('keys are scoped per customer', async () => {
    const a = await post(app, order('alice@example.com', [['prod_mug', 1]]), {
      'idempotency-key': KEY,
    });
    const b = await post(app, order('dana@example.com', [['prod_mug', 1]]), {
      'idempotency-key': KEY,
    });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json().id).not.toBe(a.json().id);
  });

  it('6 parallel requests with the same key create exactly one order and one reservation', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        post(app, order('alice@example.com', [['prod_mug', 3]]), { 'idempotency-key': KEY }),
      ),
    );
    expect(results.every((r) => r.statusCode === 201 || r.statusCode === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);
    expect(await orderCount()).toBe(1);
    expect(await stock('prod_mug')).toBe(97);
  });

  it('a malformed key -> 400', async () => {
    const res = await post(app, order('alice@example.com', [['prod_mug', 1]]), {
      'idempotency-key': 'short',
    });
    expect(res.statusCode).toBe(400);
  });

  it('a request without a key is never deduplicated', async () => {
    await post(app, order('alice@example.com', [['prod_mug', 1]]));
    await post(app, order('alice@example.com', [['prod_mug', 1]]));
    expect(await orderCount()).toBe(2);
  });
});

describe('clock injection', () => {
  it('uses the injected clock for createdAt/expiresAt', async () => {
    const res = await post(app, order('alice@example.com', [['prod_mug', 1]]));
    expect(res.json().createdAt).toBe(clock.now().toISOString());
    expect(res.json().expiresAt).toBe('2026-01-01T12:10:00.000Z');
  });
});
