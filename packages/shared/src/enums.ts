// Domain enums shared by API, worker and web.
export const COUNTRIES = ['GB', 'IE'] as const;
export type Country = (typeof COUNTRIES)[number];

export const CURRENCIES = ['GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CATEGORIES = ['furniture', 'electronics'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Source of truth for the payment lifecycle (see docs/decisions.md, ADR-06). */
export const PAYMENT_STATUSES = ['pending', 'failed', 'paid', 'expired', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Business-level status, kept separate for future fulfilment features. */
export const ORDER_STATUSES = ['created', 'confirmed', 'cancelled', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const OUTBOX_EVENT_TYPES = ['OrderPaid', 'OrderExpired', 'OrderRefunded'] as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

/** Currency used by a customer -> key of Product.priceList */
export const PRICE_FIELD_BY_CURRENCY = { GBP: 'gbpMinor', EUR: 'eurMinor' } as const;
