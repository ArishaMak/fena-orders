import { z } from 'zod';
import { ORDER_LIMITS } from './limits';
import type { Category, Country, Currency, OrderStatus, PaymentStatus } from './enums';

/** Emails are trimmed and lower-cased before validation (A2). */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** `.strict()`: unknown keys (for example a client-sent `price` or `total`) are rejected, not ignored. */
export const createOrderRequestSchema = z
  .object({
    email: emailSchema,
    items: z
      .array(
        z
          .object({
            productId: z.string().trim().min(1).max(64),
            quantity: z.number().int().min(1).max(ORDER_LIMITS.MAX_QUANTITY),
          })
          .strict(),
      )
      .min(1)
      .max(ORDER_LIMITS.MAX_LINES),
    couponCode: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

export const listOrdersQuerySchema = z.object({
  email: emailSchema,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});

export const orderAccessQuerySchema = z.object({ email: emailSchema });
export const orderIdParamsSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/, 'Invalid order id'),
});

export const payOrderRequestSchema = z
  .object({ email: emailSchema, outcome: z.enum(['success', 'fail']) })
  .strict();
export type PayOrderRequest = z.infer<typeof payOrderRequestSchema>;

export const refundOrderRequestSchema = z.object({ email: emailSchema }).strict();

export const listProductsQuerySchema = z.object({
  currency: z.enum(['GBP', 'EUR']).optional(),
});

// ---- Response DTOs (shared with the web app) --------------------------------------------------

export type OrderAction = 'pay' | 'refund';

export interface OrderItemDto {
  productId: string;
  name: string;
  category: Category | null;
  quantity: number;
  unitPriceMinor: number;
  lineNetMinor: number;
  lineDiscountMinor: number;
}

export interface OrderDto {
  id: string;
  orderNumber: string;
  customerEmail: string;
  currency: Currency;
  deliveryCountry: Country;
  items: OrderItemDto[];
  coupon: { code: string; discountPercentage: number; category: Category | null } | null;
  pricing: {
    subtotalMinor: number;
    discountMinor: number;
    taxableMinor: number;
    vatBps: number;
    vatMinor: number;
    totalMinor: number;
  };
  /** Effective status: an unpaid order past its deadline is already reported as `expired` (A24). */
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  availableActions: OrderAction[];
  createdAt: string;
  expiresAt: string;
  paidAt?: string;
  expiredAt?: string;
  refundedAt?: string;
  statusHistory: { from: PaymentStatus | null; to: PaymentStatus; at: string; reason?: string }[];
}

export interface OrderListDto {
  items: OrderDto[];
  nextCursor: string | null;
}

export interface ProductDto {
  id: string;
  name: string;
  shortDescription: string;
  category: Category | null;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  /** Can be ordered right now (in stock or backorder allowed). */
  available: boolean;
  priceList: { gbpMinor?: number; eurMinor?: number };
  /** Present when `?currency=` is given; null when the product has no price in that currency. */
  priceMinor?: number | null;
}

/** Read-only price preview (nothing reserved). Same input as order creation. */
export interface QuoteDto {
  currency: Currency;
  deliveryCountry: Country;
  items: OrderItemDto[];
  coupon: OrderDto['coupon'];
  pricing: OrderDto['pricing'];
}

/**
 * Stand-in for an authenticated session (auth is out of scope): what the UI needs to know about
 * the customer it is acting for. Only coupons that can still be used are listed.
 */
export interface CustomerProfileDto {
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  coupons: { code: string; discountPercentage: number; category: Category | null }[];
}

/** One message in the simulated mailbox. */
export interface EmailDto {
  id: string;
  to: string;
  subject: string;
  body: string;
  sentAt: string;
}
