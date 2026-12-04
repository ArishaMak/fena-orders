import type { Category } from '@fena/shared';
import { AppError } from '../errors';
import type { CouponDoc } from '../db/types';

export type CouponLike = Pick<CouponDoc, 'code' | 'expired' | 'discountPercentage' | 'category'>;

export type CouponRejectionReason =
  'NOT_FOUND' | 'EXPIRED' | 'INVALID_DISCOUNT' | 'NO_ELIGIBLE_ITEMS';

/** Codes are matched case-insensitively and trimmed (A41). */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/** `category = null` covers the whole basket; otherwise only items of that category (A13). */
export function couponAppliesToCategory(
  coupon: Pick<CouponLike, 'category'>,
  itemCategory: Category | null,
): boolean {
  return coupon.category === null || coupon.category === itemCategory;
}

function reject(reason: CouponRejectionReason, message: string, code: string): never {
  throw new AppError('COUPON_NOT_APPLICABLE', message, { reason, code });
}

/**
 * Picks the coupon the customer asked for, or throws `COUPON_NOT_APPLICABLE` with a reason.
 *
 * `customerCoupons` are the coupons stored on the ordering customer, so a coupon that belongs
 * to somebody else is simply "not found" (A11) and its existence is not revealed.
 * A coupon that would discount nothing is rejected instead of being silently consumed (A13).
 */
export function selectCoupon(
  customerCoupons: readonly CouponLike[],
  requestedCode: string,
  items: ReadonlyArray<{ category: Category | null }>,
): CouponLike {
  const code = normalizeCouponCode(requestedCode);
  const coupon = customerCoupons.find((c) => normalizeCouponCode(c.code) === code);

  if (!coupon) return reject('NOT_FOUND', 'Coupon not found for this customer', code);
  if (coupon.expired) return reject('EXPIRED', 'Coupon has expired or was already used', code);

  const pct = coupon.discountPercentage;
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    return reject('INVALID_DISCOUNT', 'Coupon has an invalid discount', code);
  }
  if (!items.some((i) => couponAppliesToCategory(coupon, i.category))) {
    return reject(
      'NO_ELIGIBLE_ITEMS',
      `Coupon only applies to ${coupon.category ?? 'all'} products and none are in the order`,
      code,
    );
  }
  return coupon;
}
