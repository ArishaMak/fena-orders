import { ApiError } from './client';

/** Turns an API error into a sentence for the customer. Codes are stable, messages are not. */
export function errorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Something went wrong. Please try again.';
  const d = (err.details ?? {}) as Record<string, unknown>;

  switch (err.code) {
    case 'NETWORK_ERROR':
      return 'Cannot reach the server. Check your connection and try again.';
    case 'CUSTOMER_NOT_FOUND':
      return 'We could not find a customer with this email address.';
    case 'ORDER_NOT_FOUND':
      return 'This order was not found.';
    case 'PRODUCT_NOT_FOUND':
      return 'Some products in your cart no longer exist. Please remove them.';
    case 'PRICE_NOT_AVAILABLE':
      return `${err.message}. Remove it from the cart to continue.`;
    case 'INSUFFICIENT_STOCK':
      return typeof d.available === 'number'
        ? `${err.message}: you asked for ${String(d.requested)}, only ${d.available} left.`
        : err.message;
    case 'COUPON_NOT_APPLICABLE':
      return couponReason(d.reason) ?? err.message;
    case 'ORDER_EXPIRED':
      return 'The payment window has closed. This order has expired and can no longer be paid.';
    case 'ALREADY_REFUNDED':
      return 'This order has already been refunded.';
    case 'INVALID_STATE_TRANSITION':
      return 'This action is not available for the order in its current state.';
    case 'IDEMPOTENCY_KEY_REUSED':
      return 'This checkout was already submitted with different contents. Please reload and try again.';
    case 'VALIDATION_ERROR':
      return 'Some of the entered data is invalid. Please check and try again.';
    default:
      return err.status >= 500
        ? 'The server had a problem. Please try again in a moment.'
        : err.message;
  }
}

function couponReason(reason: unknown): string | undefined {
  switch (reason) {
    case 'NOT_FOUND':
      return 'This coupon is not available for your account.';
    case 'EXPIRED':
      return 'This coupon has expired or was already used.';
    case 'NO_ELIGIBLE_ITEMS':
      return 'This coupon does not apply to any product in your cart.';
    case 'INVALID_DISCOUNT':
      return 'This coupon cannot be used.';
    default:
      return undefined;
  }
}

export const isCouponError = (err: unknown): boolean =>
  err instanceof ApiError && err.code === 'COUPON_NOT_APPLICABLE';
