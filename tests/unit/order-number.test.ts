import { describe, expect, it } from 'vitest';
import { generateOrderNumber } from '../../apps/api/src/modules/orders/order-number';
import { fingerprint, parseIdempotencyKey } from '../../apps/api/src/common/idempotency';

describe('generateOrderNumber', () => {
  it('has the FN-XXXXXXXX format without ambiguous characters', () => {
    for (let i = 0; i < 200; i++)
      expect(generateOrderNumber()).toMatch(/^FN-[ABCDEFGHJKMNPQRSTVWXYZ2-9]{8}$/);
  });
  it('rarely collides', () => {
    expect(new Set(Array.from({ length: 5000 }, generateOrderNumber)).size).toBe(5000);
  });
});

describe('idempotency helpers', () => {
  it('fingerprint ignores key order but not values', () => {
    expect(fingerprint({ a: 1, b: [{ y: 2, x: 1 }] })).toBe(
      fingerprint({ b: [{ x: 1, y: 2 }], a: 1 }),
    );
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
  });
  it('accepts valid keys and rejects bad ones', () => {
    expect(parseIdempotencyKey(undefined)).toBeUndefined();
    expect(parseIdempotencyKey('abc12345')).toBe('abc12345');
    for (const bad of ['short', 'has space in it', 'x'.repeat(129), 'semi;colon;key']) {
      expect(() => parseIdempotencyKey(bad)).toThrow();
    }
  });
});
