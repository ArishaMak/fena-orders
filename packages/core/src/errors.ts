/** Stable, machine-readable error codes with their HTTP status in one place. */
const HTTP_STATUS = {
  VALIDATION_ERROR: 400,
  CUSTOMER_NOT_FOUND: 404,
  PRODUCT_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  NOT_FOUND: 404,
  PRICE_NOT_AVAILABLE: 422,
  COUPON_NOT_APPLICABLE: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  INSUFFICIENT_STOCK: 409,
  ORDER_EXPIRED: 409,
  INVALID_STATE_TRANSITION: 409,
  ALREADY_REFUNDED: 409,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof HTTP_STATUS;

/**
 * Expected business error. Throwing it inside a transaction aborts the transaction.
 * The API maps it to `{ code, message, details }` with the matching HTTP status.
 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code];
  }
}
