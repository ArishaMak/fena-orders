import { describe, expect, it } from 'vitest';
import { loadConfig } from '@fena/core';

describe('loadConfig', () => {
  it('applies defaults and derives VAT in basis points', () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3000);
    expect(config.ORDER_EXPIRY_MINUTES).toBe(10);
    expect(config.vatBps).toEqual({ GB: 2000, IE: 2300 });
  });

  it('coerces numeric strings', () => {
    const config = loadConfig({ PORT: '4000', VAT_IE_PERCENT: '21.5', ORDER_EXPIRY_MINUTES: '1' });
    expect(config.PORT).toBe(4000);
    expect(config.vatBps.IE).toBe(2150);
    expect(config.ORDER_EXPIRY_MINUTES).toBe(1);
  });

  it('fails fast with a readable message on invalid values', () => {
    expect(() => loadConfig({ PORT: 'abc', EMAIL_FAILURE_RATE: '2' })).toThrow(
      /Invalid environment configuration[\s\S]*PORT[\s\S]*EMAIL_FAILURE_RATE/,
    );
  });
});
