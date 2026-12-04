import {
  ORDER_LIMITS,
  PRICE_FIELD_BY_CURRENCY,
  mulBpsHalfUp,
  percentToBps,
  type Category,
  type Currency,
} from '@fena/shared';
import { AppError } from '../errors';
import { couponAppliesToCategory } from './coupon.rules';

export interface PricingLineInput {
  productId: string;
  name: string;
  category: Category | null;
  quantity: number;
  /** Ex-VAT price in minor units, already resolved for the order currency. */
  unitPriceMinor: number;
}

export interface PricedLine extends PricingLineInput {
  lineNetMinor: number;
  lineDiscountMinor: number;
}

export interface PricingCoupon {
  code: string;
  discountPercentage: number;
  category: Category | null;
}

export interface PricingInput {
  lines: readonly PricingLineInput[];
  coupon: PricingCoupon | null;
  vatBps: number;
}

export interface PricingResult {
  items: PricedLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxableMinor: number;
  vatBps: number;
  vatMinor: number;
  totalMinor: number;
}

/**
 * Price of a product in the customer's currency (A4, A5).
 * No FX conversion exists, so a missing price makes the product unavailable to that customer.
 */
export function resolveUnitPrice(
  priceList: { gbpMinor?: number; eurMinor?: number },
  currency: Currency,
  productName = 'product',
): number {
  const price = priceList[PRICE_FIELD_BY_CURRENCY[currency]];
  if (
    price === undefined ||
    !Number.isInteger(price) ||
    price < 0 ||
    price > ORDER_LIMITS.MAX_UNIT_PRICE_MINOR
  ) {
    throw new AppError(
      'PRICE_NOT_AVAILABLE',
      `"${productName}" has no valid price in ${currency}`,
      {
        currency,
      },
    );
  }
  return price;
}

function invalid(message: string, details?: unknown): never {
  throw new AppError('VALIDATION_ERROR', message, details);
}

function validateLines(lines: readonly PricingLineInput[]): void {
  if (lines.length === 0) invalid('An order needs at least one item');
  if (lines.length > ORDER_LIMITS.MAX_LINES) {
    invalid(`An order can contain at most ${ORDER_LIMITS.MAX_LINES} different products`);
  }
  const seen = new Set<string>();
  for (const l of lines) {
    if (seen.has(l.productId)) invalid('Duplicate product in order', { productId: l.productId });
    seen.add(l.productId);
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > ORDER_LIMITS.MAX_QUANTITY) {
      invalid(`Quantity must be an integer between 1 and ${ORDER_LIMITS.MAX_QUANTITY}`, {
        productId: l.productId,
      });
    }
    if (
      !Number.isInteger(l.unitPriceMinor) ||
      l.unitPriceMinor < 0 ||
      l.unitPriceMinor > ORDER_LIMITS.MAX_UNIT_PRICE_MINOR
    ) {
      invalid('Invalid unit price', { productId: l.productId });
    }
  }
}

/**
 * Pure pricing function: no I/O, no clock, no floats (ADR-07, A8-A10).
 *
 *   lineNet      = unitPrice * quantity
 *   lineDiscount = round_half_up(lineNet * pct)      only for lines the coupon applies to
 *   taxable      = sum(lineNet - lineDiscount)
 *   vat          = round_half_up(taxable * vatRate)  once per order
 *   total        = taxable + vat
 */
export function calculatePricing(input: PricingInput): PricingResult {
  const { lines, coupon, vatBps } = input;
  if (!Number.isInteger(vatBps) || vatBps < 0 || vatBps > 10_000) {
    throw new RangeError(`Invalid VAT rate: ${String(vatBps)} bps`);
  }
  validateLines(lines);

  let discountBps = 0;
  if (coupon) {
    discountBps = percentToBps(coupon.discountPercentage);
    if (!Number.isFinite(coupon.discountPercentage) || discountBps <= 0 || discountBps > 10_000) {
      throw new RangeError(`Invalid coupon discount: ${String(coupon.discountPercentage)} %`);
    }
  }

  const items: PricedLine[] = lines.map((l) => {
    const lineNetMinor = l.unitPriceMinor * l.quantity;
    const lineDiscountMinor =
      coupon && couponAppliesToCategory(coupon, l.category)
        ? mulBpsHalfUp(lineNetMinor, discountBps)
        : 0;
    return { ...l, lineNetMinor, lineDiscountMinor };
  });

  const subtotalMinor = items.reduce((sum, i) => sum + i.lineNetMinor, 0);
  const discountMinor = items.reduce((sum, i) => sum + i.lineDiscountMinor, 0);
  const taxableMinor = subtotalMinor - discountMinor;
  const vatMinor = mulBpsHalfUp(taxableMinor, vatBps);

  return {
    items,
    subtotalMinor,
    discountMinor,
    taxableMinor,
    vatBps,
    vatMinor,
    totalMinor: taxableMinor + vatMinor,
  };
}
