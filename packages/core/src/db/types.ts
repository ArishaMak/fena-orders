import type { ObjectId } from 'mongodb';
import type {
  Category,
  Country,
  Currency,
  OrderStatus,
  OutboxEventType,
  PaymentStatus,
} from '@fena/shared';

// ---- Existing data (customer / product modules; owned by another team) -----------------------

export interface CouponDoc {
  code: string;
  expired: boolean;
  discountPercentage: number;
  category: Category | null;
  /** Extension (A39): which order currently holds this coupon. */
  redeemedByOrderId?: ObjectId | null;
}

export interface CustomerDoc {
  _id: string;
  name: string;
  /** Stored lowercase and trimmed (A2). */
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
  discountCoupons: CouponDoc[];
}

export interface ProductDoc {
  _id: string;
  name: string;
  shortDescription: string;
  /** May be negative for backorder-enabled products (A18). */
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: Category | null;
  priceList: { gbpMinor?: number; eurMinor?: number };
}

// ---- Orders module (this assessment) ----------------------------------------------------------

export interface OrderItemDoc {
  productId: string;
  /** Snapshot fields (A10): later product changes never affect this order. */
  name: string;
  category: Category | null;
  quantity: number;
  unitPriceMinor: number;
  lineNetMinor: number;
  lineDiscountMinor: number;
}

export interface StatusHistoryEntry {
  from: PaymentStatus | null;
  to: PaymentStatus;
  at: Date;
  reason?: string;
}

export interface OrderDoc {
  _id: ObjectId;
  /** Human-readable, unique, e.g. FN-7K3M9Q2A. */
  orderNumber: string;
  customerId: string;
  customerEmail: string;
  currency: Currency;
  deliveryCountry: Country;
  items: OrderItemDoc[];
  coupon: { code: string; discountPercentage: number; category: Category | null } | null;
  pricing: {
    subtotalMinor: number;
    discountMinor: number;
    taxableMinor: number;
    vatBps: number;
    vatMinor: number;
    totalMinor: number;
  };
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  statusHistory: StatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  paidAt?: Date;
  expiredAt?: Date;
  refundedAt?: Date;
  idempotencyKey?: string;
  requestFingerprint?: string;
  /** Optimistic concurrency counter, incremented on every change. */
  version: number;
}

export interface PaymentDoc {
  _id: ObjectId;
  orderId: ObjectId;
  customerId: string;
  type: 'payment' | 'refund';
  status: 'succeeded' | 'failed';
  amountMinor: number;
  currency: Currency;
  createdAt: Date;
}

export type OutboxStatus = 'pending' | 'processing' | 'processed' | 'dead';

export interface OutboxEventDoc {
  _id: ObjectId;
  type: OutboxEventType;
  aggregateId: ObjectId;
  payload: Record<string, unknown>;
  /** Unique: guarantees one event per business fact. */
  dedupeKey: string;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  lastError?: string;
  createdAt: Date;
  processedAt?: Date;
  /** Set when retries are exhausted or the failure is permanent; kept for manual replay. */
  deadAt?: Date;
}

/** Simulated mailbox written by the fake email provider. */
export interface EmailDoc {
  _id: ObjectId;
  dedupeKey: string;
  orderId: ObjectId;
  to: string;
  subject: string;
  body: string;
  sentAt: Date;
}
