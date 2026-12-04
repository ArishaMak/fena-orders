import type { Currency } from './enums';

/**
 * All money is an integer in minor units (pence / cents). No floats in the pricing path.
 * Rates are expressed in basis points (1 bps = 0.01 %), so 23 % = 2300.
 */

/** Integer division rounding half up. Only for non-negative integers. */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new RangeError('divRoundHalfUp expects integers');
  }
  if (numerator < 0 || denominator <= 0) {
    throw new RangeError('divRoundHalfUp expects numerator >= 0 and denominator > 0');
  }
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** amountMinor * bps / 10000, rounded half up. */
export function mulBpsHalfUp(amountMinor: number, bps: number): number {
  return divRoundHalfUp(amountMinor * bps, 10_000);
}

export function percentToBps(percent: number): number {
  return Math.round(percent * 100);
}

/** Display helper only. Never used for calculations. */
export function formatMinor(amountMinor: number, currency: Currency, locale = 'en-GB'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amountMinor / 100);
}
