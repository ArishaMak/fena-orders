import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ORDER_LIMITS, type Category } from '@fena/shared';
import {
  AppError,
  calculatePricing,
  resolveUnitPrice,
  type PricingCoupon,
  type PricingLineInput,
} from '@fena/core';

const GB = 2000;
const IE = 2300;

const line = (
  productId: string,
  unitPriceMinor: number,
  quantity = 1,
  category: Category | null = null,
): PricingLineInput => ({ productId, name: productId, category, quantity, unitPriceMinor });

const global = (pct: number): PricingCoupon => ({
  code: 'G',
  discountPercentage: pct,
  category: null,
});
const forCategory = (pct: number, category: Category): PricingCoupon => ({
  code: 'C',
  discountPercentage: pct,
  category,
});

describe('calculatePricing: worked examples', () => {
  it('single item, GB 20 % VAT, no coupon', () => {
    const r = calculatePricing({ lines: [line('sofa', 89_900)], coupon: null, vatBps: GB });
    expect(r).toMatchObject({
      subtotalMinor: 89_900,
      discountMinor: 0,
      taxableMinor: 89_900,
      vatMinor: 17_980,
      totalMinor: 107_880,
    });
  });

  it('IE 23 % VAT rounds half up: 34,998 * 23 % = 8,049.54 -> 8,050', () => {
    const r = calculatePricing({ lines: [line('hp', 17_499, 2)], coupon: null, vatBps: IE });
    expect(r.subtotalMinor).toBe(34_998);
    expect(r.vatMinor).toBe(8_050);
    expect(r.totalMinor).toBe(43_048);
  });

  it('global coupon on a multi-quantity line: 10 % of 2,697 = 269.7 -> 270', () => {
    const r = calculatePricing({ lines: [line('mug', 899, 3)], coupon: global(10), vatBps: GB });
    expect(r.items[0]!.lineDiscountMinor).toBe(270);
    expect(r.taxableMinor).toBe(2_427);
    expect(r.vatMinor).toBe(485); // 485.4 -> 485
    expect(r.totalMinor).toBe(2_912);
  });

  it('category coupon discounts only matching lines', () => {
    const r = calculatePricing({
      lines: [
        line('sofa', 89_900, 1, 'furniture'),
        line('hp', 14_999, 1, 'electronics'),
        line('mug', 899),
      ],
      coupon: forCategory(20, 'furniture'),
      vatBps: GB,
    });
    expect(r.items.map((i) => i.lineDiscountMinor)).toEqual([17_980, 0, 0]);
    expect(r.subtotalMinor).toBe(105_798);
    expect(r.discountMinor).toBe(17_980);
    expect(r.taxableMinor).toBe(87_818);
    expect(r.vatMinor).toBe(17_564); // 17,563.6 -> 17,564
    expect(r.totalMinor).toBe(105_382);
  });

  it('a global coupon also discounts uncategorised items', () => {
    const r = calculatePricing({ lines: [line('mug', 1_000)], coupon: global(50), vatBps: GB });
    expect(r.discountMinor).toBe(500);
  });

  it('works for the customer with GB delivery and EUR prices (A6)', () => {
    const r = calculatePricing({ lines: [line('desk', 39_900)], coupon: null, vatBps: GB });
    expect(r.vatMinor).toBe(7_980); // GB rate applied to EUR price
  });
});

describe('calculatePricing: rounding rules (A9)', () => {
  it('rounds each line discount half up', () => {
    const r = calculatePricing({ lines: [line('a', 5)], coupon: global(10), vatBps: 0 });
    expect(r.discountMinor).toBe(1); // 0.5 -> 1
  });

  it('rounds per line (not on the aggregate), so line items always sum to the order discount', () => {
    const r = calculatePricing({
      lines: [line('a', 5), line('b', 5)],
      coupon: global(10),
      vatBps: 0,
    });
    expect(r.items.map((i) => i.lineDiscountMinor)).toEqual([1, 1]);
    expect(r.discountMinor).toBe(2); // aggregate rounding would have given 1
  });

  it('computes VAT once on the order total, not per line', () => {
    // each line: 5 * 23 % = 1.15 -> 1; per-line rounding would give 2, order-level gives 10 * 23 % = 2.3 -> 2
    // choose values where the two approaches differ: 3 lines of 2 -> 0.46 each -> 0 per line, total 6 * 23 % = 1.38 -> 1
    const r = calculatePricing({
      lines: [line('a', 2), line('b', 2), line('c', 2)],
      coupon: null,
      vatBps: IE,
    });
    expect(r.vatMinor).toBe(1);
  });

  it('100 % coupon yields a zero payable amount', () => {
    const r = calculatePricing({ lines: [line('a', 1_234, 2)], coupon: global(100), vatBps: IE });
    expect(r).toMatchObject({ taxableMinor: 0, vatMinor: 0, totalMinor: 0 });
  });

  it('supports fractional percentages and a 0 % VAT rate', () => {
    const r = calculatePricing({ lines: [line('a', 1_000)], coupon: global(12.5), vatBps: 0 });
    expect(r.discountMinor).toBe(125);
    expect(r.vatMinor).toBe(0);
    expect(r.totalMinor).toBe(875);
  });

  it('keeps the snapshot fields on each priced line (A10)', () => {
    const r = calculatePricing({
      lines: [line('sofa', 100, 2, 'furniture')],
      coupon: null,
      vatBps: GB,
    });
    expect(r.items[0]).toMatchObject({
      productId: 'sofa',
      name: 'sofa',
      category: 'furniture',
      quantity: 2,
      unitPriceMinor: 100,
      lineNetMinor: 200,
    });
  });

  it('does not mutate its input', () => {
    const lines = [line('a', 100)];
    const frozen = Object.freeze(lines.map((l) => Object.freeze({ ...l })));
    expect(() => calculatePricing({ lines: frozen, coupon: global(10), vatBps: GB })).not.toThrow();
  });
});

describe('calculatePricing: input validation', () => {
  const run = (lines: PricingLineInput[]) => () =>
    calculatePricing({ lines, coupon: null, vatBps: GB });

  it('rejects an empty order', () => {
    expect(run([])).toThrow(AppError);
  });

  it('rejects duplicate products', () => {
    expect(run([line('a', 1), line('a', 1)])).toThrow(/Duplicate/);
  });

  it('rejects bad quantities', () => {
    for (const q of [0, -1, 1.5, ORDER_LIMITS.MAX_QUANTITY + 1, Number.NaN]) {
      expect(run([line('a', 100, q)])).toThrow(AppError);
    }
    expect(run([line('a', 100, ORDER_LIMITS.MAX_QUANTITY)])).not.toThrow();
  });

  it('rejects too many distinct lines', () => {
    const many = Array.from({ length: ORDER_LIMITS.MAX_LINES + 1 }, (_, i) => line(`p${i}`, 100));
    expect(run(many)).toThrow(/at most/);
  });

  it('rejects non-integer, negative or absurd prices (no floats in money)', () => {
    for (const p of [10.5, -1, Number.NaN, ORDER_LIMITS.MAX_UNIT_PRICE_MINOR + 1]) {
      expect(run([line('a', p)])).toThrow(AppError);
    }
  });

  it('validation errors map to HTTP 400', () => {
    try {
      run([])();
    } catch (e) {
      expect((e as AppError).httpStatus).toBe(400);
    }
  });

  it('treats corrupt VAT or coupon configuration as a programming error', () => {
    const lines = [line('a', 100)];
    expect(() => calculatePricing({ lines, coupon: null, vatBps: -1 })).toThrow(RangeError);
    expect(() => calculatePricing({ lines, coupon: null, vatBps: 2000.5 })).toThrow(RangeError);
    expect(() => calculatePricing({ lines, coupon: global(0), vatBps: GB })).toThrow(RangeError);
    expect(() => calculatePricing({ lines, coupon: global(101), vatBps: GB })).toThrow(RangeError);
  });
});

describe('resolveUnitPrice (A4, A5)', () => {
  const prices = { gbpMinor: 1_299 };

  it('picks the price matching the customer currency', () => {
    expect(resolveUnitPrice({ gbpMinor: 100, eurMinor: 120 }, 'GBP')).toBe(100);
    expect(resolveUnitPrice({ gbpMinor: 100, eurMinor: 120 }, 'EUR')).toBe(120);
  });

  it('fails with PRICE_NOT_AVAILABLE (422) instead of converting currencies', () => {
    try {
      resolveUnitPrice(prices, 'EUR', 'UK Plug Adapter');
      throw new Error('expected failure');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe('PRICE_NOT_AVAILABLE');
      expect((e as AppError).httpStatus).toBe(422);
      expect((e as AppError).message).toContain('UK Plug Adapter');
    }
  });

  it('rejects corrupt stored prices', () => {
    expect(() => resolveUnitPrice({ gbpMinor: 9.99 }, 'GBP')).toThrow(AppError);
    expect(() => resolveUnitPrice({ gbpMinor: -5 }, 'GBP')).toThrow(AppError);
  });
});

// ---------------------------------------------------------------------------------------------
// Property-based tests: invariants that must hold for ANY input, checked against an independent
// BigInt reference so integer overflow or float drift cannot hide.
// ---------------------------------------------------------------------------------------------
describe('calculatePricing: properties', () => {
  const category = fc.constantFrom<Category | null>('furniture', 'electronics', null);

  const linesArb = fc
    .uniqueArray(fc.integer({ min: 1, max: 10_000 }), {
      minLength: 1,
      maxLength: ORDER_LIMITS.MAX_LINES,
    })
    .chain((ids) =>
      fc.tuple(
        ...ids.map((id) =>
          fc.record({
            productId: fc.constant(`p${id}`),
            name: fc.constant(`Product ${id}`),
            category,
            quantity: fc.integer({ min: 1, max: ORDER_LIMITS.MAX_QUANTITY }),
            unitPriceMinor: fc.integer({ min: 0, max: ORDER_LIMITS.MAX_UNIT_PRICE_MINOR }),
          }),
        ),
      ),
    );

  const couponArb = fc.option(
    fc.record({
      code: fc.constant('X'),
      discountPercentage: fc.oneof(
        fc.integer({ min: 1, max: 100 }),
        fc.double({ min: 0.01, max: 100, noNaN: true }),
      ),
      category,
    }),
    { nil: null },
  );

  const vatArb = fc.constantFrom(0, 500, 2000, 2300, 10_000);

  const halfUp = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);

  it('totals are consistent, integral and never negative', () => {
    fc.assert(
      fc.property(linesArb, couponArb, vatArb, (lines, coupon, vatBps) => {
        const r = calculatePricing({ lines, coupon, vatBps });
        const sum = (f: (i: (typeof r.items)[number]) => number) =>
          r.items.reduce((s, i) => s + f(i), 0);

        expect(r.subtotalMinor).toBe(sum((i) => i.lineNetMinor));
        expect(r.discountMinor).toBe(sum((i) => i.lineDiscountMinor));
        expect(r.taxableMinor).toBe(r.subtotalMinor - r.discountMinor);
        expect(r.totalMinor).toBe(r.taxableMinor + r.vatMinor);
        for (const n of [
          r.subtotalMinor,
          r.discountMinor,
          r.taxableMinor,
          r.vatMinor,
          r.totalMinor,
        ]) {
          expect(Number.isSafeInteger(n)).toBe(true);
          expect(n).toBeGreaterThanOrEqual(0);
        }
        expect(r.discountMinor).toBeLessThanOrEqual(r.subtotalMinor);
        for (const i of r.items) expect(i.lineDiscountMinor).toBeLessThanOrEqual(i.lineNetMinor);
      }),
      { numRuns: 500 },
    );
  });

  it('VAT equals an independent BigInt half-up calculation', () => {
    fc.assert(
      fc.property(linesArb, couponArb, vatArb, (lines, coupon, vatBps) => {
        const r = calculatePricing({ lines, coupon, vatBps });
        expect(BigInt(r.vatMinor)).toBe(halfUp(BigInt(r.taxableMinor) * BigInt(vatBps), 10_000n));
      }),
      { numRuns: 500 },
    );
  });

  it('only eligible lines are discounted, and nothing is discounted without a coupon', () => {
    fc.assert(
      fc.property(linesArb, couponArb, (lines, coupon) => {
        const r = calculatePricing({ lines, coupon, vatBps: GB });
        r.items.forEach((item) => {
          const eligible =
            coupon !== null && (coupon.category === null || coupon.category === item.category);
          if (!eligible) expect(item.lineDiscountMinor).toBe(0);
        });
        if (coupon === null) expect(r.discountMinor).toBe(0);
      }),
      { numRuns: 300 },
    );
  });

  it('is deterministic and independent of line order', () => {
    fc.assert(
      fc.property(linesArb, couponArb, vatArb, (lines, coupon, vatBps) => {
        const a = calculatePricing({ lines, coupon, vatBps });
        const b = calculatePricing({ lines: [...lines].reverse(), coupon, vatBps });
        expect(calculatePricing({ lines, coupon, vatBps })).toEqual(a);
        expect(b.subtotalMinor).toBe(a.subtotalMinor);
        expect(b.discountMinor).toBe(a.discountMinor);
        expect(b.vatMinor).toBe(a.vatMinor);
        expect(b.totalMinor).toBe(a.totalMinor);
      }),
      { numRuns: 200 },
    );
  });
});
