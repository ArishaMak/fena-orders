import { COUNTRIES, type Country } from '@fena/shared';

/**
 * VAT rate (basis points) for an order's delivery country (A7).
 * The rates come from configuration (`Config.vatBps`), never from literals in business code.
 */
export function vatBpsFor(country: Country, rates: Readonly<Record<Country, number>>): number {
  if (!COUNTRIES.includes(country)) {
    throw new RangeError(`Unsupported delivery country: ${String(country)}`);
  }
  const bps = rates[country];
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError(`Invalid VAT rate for ${country}: ${String(bps)} bps`);
  }
  return bps;
}
