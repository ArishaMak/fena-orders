import { describe, expect, it } from 'vitest';
import { divRoundHalfUp, formatMinor, mulBpsHalfUp, percentToBps } from '@fena/shared';

describe('divRoundHalfUp', () => {
  it.each([
    [0, 10, 0],
    [4, 10, 0],
    [5, 10, 1], // exactly half rounds up
    [14, 10, 1],
    [15, 10, 2],
    [100, 3, 33],
    [200, 3, 67],
  ])('%i / %i -> %i', (n, d, expected) => {
    expect(divRoundHalfUp(n, d)).toBe(expected);
  });

  it('rejects negative or non-integer input', () => {
    expect(() => divRoundHalfUp(-1, 10)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1.5, 10)).toThrow(RangeError);
    expect(() => divRoundHalfUp(1, 0)).toThrow(RangeError);
  });
});

describe('mulBpsHalfUp (VAT maths without floats)', () => {
  it('computes 20 % and 23 % exactly', () => {
    expect(mulBpsHalfUp(10_000, 2000)).toBe(2000);
    expect(mulBpsHalfUp(10_000, 2300)).toBe(2300);
  });

  it('rounds half up on the boundary', () => {
    expect(mulBpsHalfUp(1, 5000)).toBe(1); // 0.5 -> 1
    expect(mulBpsHalfUp(3, 5000)).toBe(2); // 1.5 -> 2
    expect(mulBpsHalfUp(2, 2300)).toBe(0); // 0.46 -> 0
  });

  it('stays exact where float arithmetic would drift', () => {
    // 0.07 * 100 === 7.000000000000001 in floating point
    expect(mulBpsHalfUp(100, 700)).toBe(7);
  });
});

describe('percentToBps / formatMinor', () => {
  it('converts percent to basis points', () => {
    expect(percentToBps(20)).toBe(2000);
    expect(percentToBps(23)).toBe(2300);
    expect(percentToBps(12.5)).toBe(1250);
  });

  it('formats minor units for display', () => {
    expect(formatMinor(89_900, 'GBP')).toBe('£899.00');
    expect(formatMinor(1_049, 'EUR', 'en-IE')).toBe('€10.49');
  });
});
