import { describe, expect, it } from 'vitest';
import { loadConfig, vatBpsFor } from '@fena/core';

const rates = loadConfig({}).vatBps;

describe('vatBpsFor', () => {
  it('uses the delivery country, not the currency (A6)', () => {
    expect(vatBpsFor('GB', rates)).toBe(2000);
    expect(vatBpsFor('IE', rates)).toBe(2300);
  });

  it('follows configuration', () => {
    expect(vatBpsFor('IE', { GB: 2000, IE: 2150 })).toBe(2150);
  });

  it('rejects unsupported countries and corrupt rates', () => {
    expect(() => vatBpsFor('FR' as never, rates)).toThrow(RangeError);
    expect(() => vatBpsFor('GB', { GB: -1, IE: 2300 })).toThrow(RangeError);
    expect(() => vatBpsFor('GB', { GB: 20.5, IE: 2300 })).toThrow(RangeError);
    expect(() => vatBpsFor('GB', { GB: 10_001, IE: 2300 })).toThrow(RangeError);
  });
});
