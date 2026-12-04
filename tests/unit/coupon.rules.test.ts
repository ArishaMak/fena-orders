import { describe, expect, it } from 'vitest';
import {
  AppError,
  SEED_CUSTOMERS,
  couponAppliesToCategory,
  normalizeCouponCode,
  selectCoupon,
  type CouponLike,
} from '@fena/core';

const furniture = { category: 'furniture' as const };
const electronics = { category: 'electronics' as const };
const uncategorised = { category: null };

const coupons: CouponLike[] = [
  { code: 'WELCOME10', expired: false, discountPercentage: 10, category: null },
  { code: 'FURN20', expired: false, discountPercentage: 20, category: 'furniture' },
  { code: 'OLD50', expired: true, discountPercentage: 50, category: null },
  { code: 'ZERO', expired: false, discountPercentage: 0, category: null },
  { code: 'TOOMUCH', expired: false, discountPercentage: 150, category: null },
];

function reasonOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('COUPON_NOT_APPLICABLE');
    expect((e as AppError).httpStatus).toBe(422);
    return (e as AppError).details instanceof Object
      ? ((e as AppError).details as { reason: string }).reason
      : 'none';
  }
  throw new Error('expected selectCoupon to throw');
}

describe('normalizeCouponCode', () => {
  it('trims and upper-cases (A41)', () => {
    expect(normalizeCouponCode('  welcome10 ')).toBe('WELCOME10');
  });
});

describe('couponAppliesToCategory', () => {
  it('null category covers everything, including uncategorised items', () => {
    expect(couponAppliesToCategory({ category: null }, 'furniture')).toBe(true);
    expect(couponAppliesToCategory({ category: null }, null)).toBe(true);
  });
  it('category coupon covers only that category', () => {
    expect(couponAppliesToCategory({ category: 'furniture' }, 'furniture')).toBe(true);
    expect(couponAppliesToCategory({ category: 'furniture' }, 'electronics')).toBe(false);
    expect(couponAppliesToCategory({ category: 'furniture' }, null)).toBe(false);
  });
});

describe('selectCoupon', () => {
  it('returns a global coupon for any basket', () => {
    expect(selectCoupon(coupons, 'WELCOME10', [electronics]).code).toBe('WELCOME10');
  });

  it('matches the code case-insensitively and ignores surrounding spaces', () => {
    expect(selectCoupon(coupons, ' welcome10 ', [furniture]).code).toBe('WELCOME10');
  });

  it('accepts a category coupon when at least one item matches', () => {
    expect(selectCoupon(coupons, 'FURN20', [electronics, furniture]).code).toBe('FURN20');
  });

  it('rejects a category coupon when no item matches, so it is not silently consumed (A13)', () => {
    expect(reasonOf(() => selectCoupon(coupons, 'FURN20', [electronics, uncategorised]))).toBe(
      'NO_ELIGIBLE_ITEMS',
    );
  });

  it('rejects an expired or already used coupon', () => {
    expect(reasonOf(() => selectCoupon(coupons, 'OLD50', [furniture]))).toBe('EXPIRED');
  });

  it("treats a coupon that is not in the customer's list as not found (A11)", () => {
    expect(reasonOf(() => selectCoupon(coupons, 'ELEC15', [electronics]))).toBe('NOT_FOUND');
    expect(reasonOf(() => selectCoupon([], 'WELCOME10', [furniture]))).toBe('NOT_FOUND');
  });

  it('rejects corrupt discount values instead of pricing with them', () => {
    expect(reasonOf(() => selectCoupon(coupons, 'ZERO', [furniture]))).toBe('INVALID_DISCOUNT');
    expect(reasonOf(() => selectCoupon(coupons, 'TOOMUCH', [furniture]))).toBe('INVALID_DISCOUNT');
  });

  it('works against the real seed data: each customer sees only their own coupons', () => {
    const alice = SEED_CUSTOMERS.find((c) => c._id === 'cus_gb_alice')!;
    const brian = SEED_CUSTOMERS.find((c) => c._id === 'cus_ie_brian')!;
    expect(selectCoupon(alice.discountCoupons, 'FURN20', [furniture]).discountPercentage).toBe(20);
    expect(reasonOf(() => selectCoupon(brian.discountCoupons, 'FURN20', [furniture]))).toBe(
      'NOT_FOUND',
    );
  });
});
