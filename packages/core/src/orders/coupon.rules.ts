import type { Category } from '@fena/shared';
import type { CouponDoc } from '../db/types';

export interface CouponLineItemInput {
  category: Category | null;
  lineNetMinor: number;
}

export interface CouponEvaluationResult {
  applicable: boolean;
  reason?:
    | 'COUPON_NOT_FOUND'
    | 'COUPON_EXPIRED'
    | 'COUPON_ALREADY_REDEEMED'
    | 'INVALID_DISCOUNT_PERCENTAGE'
    | 'NO_ELIGIBLE_ITEMS';
  discountPercentage: number;
  eligibleMinor: number;
}

/**
 * Evaluates whether a customer coupon can be applied to the given order lines.
 * - If coupon.category is null, it applies to all order lines.
 * - If coupon.category is 'furniture' or 'electronics', it applies only to matching lines.
 */
export function evaluateCoupon(
  coupon: CouponDoc | null | undefined,
  items: readonly CouponLineItemInput[],
): CouponEvaluationResult {
  if (!coupon) {
    return {
      applicable: false,
      reason: 'COUPON_NOT_FOUND',
      discountPercentage: 0,
      eligibleMinor: 0,
    };
  }

  if (coupon.expired) {
    return {
      applicable: false,
      reason: 'COUPON_EXPIRED',
      discountPercentage: 0,
      eligibleMinor: 0,
    };
  }

  if (coupon.redeemedByOrderId !== undefined && coupon.redeemedByOrderId !== null) {
    return {
      applicable: false,
      reason: 'COUPON_ALREADY_REDEEMED',
      discountPercentage: 0,
      eligibleMinor: 0,
    };
  }

  if (
    !Number.isFinite(coupon.discountPercentage) ||
    coupon.discountPercentage <= 0 ||
    coupon.discountPercentage > 100
  ) {
    return {
      applicable: false,
      reason: 'INVALID_DISCOUNT_PERCENTAGE',
      discountPercentage: 0,
      eligibleMinor: 0,
    };
  }

  const eligibleMinor = items.reduce((sum, item) => {
    const matchesCategory = coupon.category === null || item.category === coupon.category;
    return matchesCategory ? sum + item.lineNetMinor : sum;
  }, 0);

  if (eligibleMinor <= 0) {
    return {
      applicable: false,
      reason: 'NO_ELIGIBLE_ITEMS',
      discountPercentage: coupon.discountPercentage,
      eligibleMinor: 0,
    };
  }

  return {
    applicable: true,
    discountPercentage: coupon.discountPercentage,
    eligibleMinor,
  };
}
