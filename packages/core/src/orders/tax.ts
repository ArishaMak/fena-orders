import { mulBpsHalfUp, type Country } from '@fena/shared';

/** Standard VAT rates in basis points (1 bps = 0.01%). */
export const STANDARD_VAT_BPS_BY_COUNTRY: Record<Country, number> = {
  GB: 2000, // 20%
  IE: 2300, // 23%
};

export function getStandardVatBps(country: Country): number {
  return STANDARD_VAT_BPS_BY_COUNTRY[country];
}

/** Calculates VAT in minor currency units from a non-negative taxable amount. */
export function calculateVatMinor(taxableMinor: number, country: Country): number {
  if (!Number.isInteger(taxableMinor) || taxableMinor < 0) {
    throw new RangeError('taxableMinor must be a non-negative integer');
  }
  const vatBps = getStandardVatBps(country);
  return mulBpsHalfUp(taxableMinor, vatBps);
}
