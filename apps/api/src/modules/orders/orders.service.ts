import { ObjectId, MongoServerError } from 'mongodb';
import type { CreateOrderRequest, EmailDto, QuoteDto } from '@fena/shared';
import {
  AppError,
  calculatePricing,
  computeExpiresAt,
  normalizeCouponCode,
  orderStatusFor,
  resolveUnitPrice,
  selectCoupon,
  vatBpsFor,
  withTransaction,
  type Clock,
  type Config,
  type CustomerDoc,
  type Database,
  type OrderDoc,
} from '@fena/core';
import { fingerprint } from '../../common/idempotency';
import { customersRepository } from '../customers/customers.repository';
import { productsRepository } from '../products/products.repository';
import { decodeCursor, encodeCursor, ordersRepository } from './orders.repository';
import { generateOrderNumber } from './order-number';

export interface OrdersServiceDeps {
  config: Config;
  database: Database;
  clock: Clock;
}

const ORDER_NUMBER_ATTEMPTS = 5;

function isDuplicateKey(err: unknown, indexHint: string): boolean {
  if (!(err instanceof MongoServerError) || err.code !== 11000) return false;
  return indexHint in (err.keyPattern ?? {}) || String(err.message).includes(indexHint);
}

export function createOrdersService({ config, database, clock }: OrdersServiceDeps) {
  const { client, col } = database;
  const products = productsRepository(col);
  const customers = customersRepository(col);
  const orders = ordersRepository(col);

  async function findReplay(customerId: string, key: string, requestFingerprint: string) {
    const existing = await orders.findByIdempotencyKey(customerId, key);
    if (!existing) return null;
    if (existing.requestFingerprint !== requestFingerprint) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used with a different request',
      );
    }
    return existing;
  }

  /**
   * Steps shared by quote and create: products, prices in the customer's currency, coupon
   * eligibility and the pure pricing calculation. No writes happen here.
   */
  async function priceOrder(customer: CustomerDoc, input: CreateOrderRequest) {
    // 3. Products and prices in the customer's currency. The server is the only price authority.
    const found = await products.findByIds(input.items.map((i) => i.productId));
    const byId = new Map(found.map((p) => [p._id, p]));
    const missing = input.items.filter((i) => !byId.has(i.productId)).map((i) => i.productId);
    if (missing.length > 0) {
      throw new AppError('PRODUCT_NOT_FOUND', 'Some products do not exist', {
        productIds: missing,
      });
    }
    const lines = input.items.map((i) => {
      const p = byId.get(i.productId)!;
      return {
        productId: p._id,
        name: p.name,
        category: p.category,
        quantity: i.quantity,
        unitPriceMinor: resolveUnitPrice(p.priceList, customer.orderCurrency, p.name),
      };
    });

    // 4. Coupon eligibility and pricing (pure functions).
    const coupon = input.couponCode
      ? selectCoupon(customer.discountCoupons, input.couponCode, lines)
      : null;
    const pricing = calculatePricing({
      lines,
      coupon: coupon && {
        code: coupon.code,
        discountPercentage: coupon.discountPercentage,
        category: coupon.category,
      },
      vatBps: vatBpsFor(customer.deliveryCountry, config.vatBps),
    });

    return { lines, coupon, pricing };
  }

  async function loadCustomer(email: string): Promise<CustomerDoc> {
    const customer = await customers.findByEmail(email);
    if (!customer) {
      throw new AppError('CUSTOMER_NOT_FOUND', 'No customer with this email address exists');
    }
    return customer;
  }

  /** Read-only price preview: same rules and numbers as `createOrder`, nothing is reserved or consumed. */
  async function quote(input: CreateOrderRequest): Promise<QuoteDto> {
    const customer = await loadCustomer(input.email);
    const { coupon, pricing } = await priceOrder(customer, input);
    return {
      currency: customer.orderCurrency,
      deliveryCountry: customer.deliveryCountry,
      items: pricing.items.map((i) => ({
        productId: i.productId,
        name: i.name,
        category: i.category,
        quantity: i.quantity,
        unitPriceMinor: i.unitPriceMinor,
        lineNetMinor: i.lineNetMinor,
        lineDiscountMinor: i.lineDiscountMinor,
      })),
      coupon: coupon
        ? {
            code: coupon.code,
            discountPercentage: coupon.discountPercentage,
            category: coupon.category,
          }
        : null,
      pricing: {
        subtotalMinor: pricing.subtotalMinor,
        discountMinor: pricing.discountMinor,
        taxableMinor: pricing.taxableMinor,
        vatBps: pricing.vatBps,
        vatMinor: pricing.vatMinor,
        totalMinor: pricing.totalMinor,
      },
    };
  }

  /** The simulated mailbox of one order (what the fake provider "sent"). */
  async function listEmails(id: ObjectId, email: string): Promise<EmailDto[]> {
    const found = await getOrder(id, email); // ownership check, 404 otherwise
    const rows = await col.emails
      .find({ orderId: found._id })
      .sort({ sentAt: 1, _id: 1 })
      .toArray();
    return rows.map((e) => ({
      id: e._id.toHexString(),
      to: e.to,
      subject: e.subject,
      body: e.body,
      sentAt: e.sentAt.toISOString(),
    }));
  }

  async function createOrder(
    input: CreateOrderRequest,
    idempotencyKey?: string,
  ): Promise<{ order: OrderDoc; replayed: boolean }> {
    // 1. Customer must exist (7.1).
    const customer = await loadCustomer(input.email);

    // 2. Idempotent replay: same key + same request returns the original order.
    const requestFingerprint = fingerprint({
      email: input.email,
      items: [...input.items].sort((a, b) => a.productId.localeCompare(b.productId)),
      couponCode: input.couponCode ? normalizeCouponCode(input.couponCode) : null,
    });
    if (idempotencyKey) {
      const replay = await findReplay(customer._id, idempotencyKey, requestFingerprint);
      if (replay) return { order: replay, replayed: true };
    }

    const { coupon, pricing } = await priceOrder(customer, input);

    // 5. Atomic write: reserve stock + redeem coupon + insert order, all or nothing.
    const now = clock.now();
    for (let attempt = 0; attempt < ORDER_NUMBER_ATTEMPTS; attempt++) {
      const order: OrderDoc = {
        _id: new ObjectId(),
        orderNumber: generateOrderNumber(),
        customerId: customer._id,
        customerEmail: customer.email,
        currency: customer.orderCurrency,
        deliveryCountry: customer.deliveryCountry,
        items: pricing.items.map((i) => ({
          productId: i.productId,
          name: i.name,
          category: i.category,
          quantity: i.quantity,
          unitPriceMinor: i.unitPriceMinor,
          lineNetMinor: i.lineNetMinor,
          lineDiscountMinor: i.lineDiscountMinor,
        })),
        coupon: coupon
          ? {
              code: coupon.code,
              discountPercentage: coupon.discountPercentage,
              category: coupon.category,
            }
          : null,
        pricing: {
          subtotalMinor: pricing.subtotalMinor,
          discountMinor: pricing.discountMinor,
          taxableMinor: pricing.taxableMinor,
          vatBps: pricing.vatBps,
          vatMinor: pricing.vatMinor,
          totalMinor: pricing.totalMinor,
        },
        paymentStatus: 'pending',
        orderStatus: orderStatusFor('pending'),
        statusHistory: [{ from: null, to: 'pending', at: now, reason: 'order created' }],
        createdAt: now,
        updatedAt: now,
        expiresAt: computeExpiresAt(now, config.ORDER_EXPIRY_MINUTES),
        ...(idempotencyKey && { idempotencyKey, requestFingerprint }),
        version: 1,
      };

      try {
        await withTransaction(client, async (session) => {
          // Fixed lock order (by product id) avoids write-conflict ping-pong between orders
          // that contain the same products in a different order.
          const byProduct = [...pricing.items].sort((a, b) =>
            a.productId.localeCompare(b.productId),
          );
          for (const item of byProduct) {
            const ok = await products.reserveStock(item.productId, item.quantity, session);
            if (!ok) {
              throw new AppError('INSUFFICIENT_STOCK', `Not enough stock for "${item.name}"`, {
                productId: item.productId,
                requested: item.quantity,
                available: Math.max(0, (await products.currentStock(item.productId, session)) ?? 0),
              });
            }
          }
          if (coupon) {
            const redeemed = await customers.redeemCoupon(
              customer._id,
              coupon.code,
              order._id,
              session,
            );
            if (!redeemed) {
              throw new AppError(
                'COUPON_NOT_APPLICABLE',
                'Coupon has expired or was already used',
                {
                  reason: 'EXPIRED',
                  code: coupon.code,
                },
              );
            }
          }
          await orders.insert(order, session);
        });
        return { order, replayed: false };
      } catch (err) {
        if (isDuplicateKey(err, 'orderNumber')) continue; // astronomically rare: new number, retry
        if (idempotencyKey && isDuplicateKey(err, 'idempotencyKey')) {
          // A parallel request with the same key won the race; our transaction rolled back.
          const replay = await findReplay(customer._id, idempotencyKey, requestFingerprint);
          if (replay) return { order: replay, replayed: true };
        }
        throw err;
      }
    }
    throw new Error('Could not allocate a unique order number');
  }

  async function getOrder(id: ObjectId, email: string): Promise<OrderDoc> {
    const customer = await customers.findByEmail(email);
    const order = customer ? await orders.findForCustomer(id, customer._id) : null;
    // Same answer for "no such order" and "someone else's order" (A3).
    if (!order) throw new AppError('ORDER_NOT_FOUND', 'Order not found');
    return order;
  }

  async function listOrders(email: string, limit: number, cursor?: string) {
    const customer = await customers.findByEmail(email);
    if (!customer)
      throw new AppError('CUSTOMER_NOT_FOUND', 'No customer with this email address exists');
    const { orders: rows, hasMore } = await orders.listForCustomer(
      customer._id,
      limit,
      cursor ? decodeCursor(cursor) : undefined,
    );
    const last = rows[rows.length - 1];
    return { orders: rows, nextCursor: hasMore && last ? encodeCursor(last) : null };
  }

  return { createOrder, quote, getOrder, listOrders, listEmails };
}

export type OrdersService = ReturnType<typeof createOrdersService>;
