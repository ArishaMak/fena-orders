import { describe, expect, it } from 'vitest';
import { ORDER_LIMITS } from '@fena/shared';
import { cartReducer, type CartLine } from '../../apps/web/src/state/cart';
import { errorMessage } from '../../apps/web/src/api/errors';
import { ApiError } from '../../apps/web/src/api/client';

const add = (s: CartLine[], productId: string, quantity: number) =>
  cartReducer(s, { type: 'add', productId, quantity });

describe('cartReducer (limits A20)', () => {
  it('adds, merges quantities of the same product and keeps one line per product', () => {
    let s = add([], 'a', 2);
    s = add(s, 'a', 3);
    s = add(s, 'b', 1);
    expect(s).toEqual([
      { productId: 'a', quantity: 5 },
      { productId: 'b', quantity: 1 },
    ]);
  });

  it('never exceeds the maximum quantity per line', () => {
    expect(add(add([], 'a', 90), 'a', 90)[0]!.quantity).toBe(ORDER_LIMITS.MAX_QUANTITY);
    expect(add([], 'a', 1000)[0]!.quantity).toBe(ORDER_LIMITS.MAX_QUANTITY);
  });

  it('ignores non-positive and fractional additions sensibly', () => {
    expect(add([], 'a', 0)).toEqual([]);
    expect(add([], 'a', -3)).toEqual([]);
    expect(add([], 'a', 2.9)[0]!.quantity).toBe(2);
  });

  it('refuses a new line when the cart already has the maximum number of products', () => {
    let s: CartLine[] = [];
    for (let i = 0; i < ORDER_LIMITS.MAX_LINES; i++) s = add(s, `p${i}`, 1);
    expect(add(s, 'extra', 1)).toBe(s);
    expect(add(s, 'p0', 1)[0]!.quantity).toBe(2); // existing lines can still grow
  });

  it('set updates a line, and a quantity below 1 removes it', () => {
    const s = add(add([], 'a', 2), 'b', 1);
    expect(cartReducer(s, { type: 'set', productId: 'a', quantity: 7 })[0]!.quantity).toBe(7);
    expect(
      cartReducer(s, { type: 'set', productId: 'a', quantity: 0 }).map((l) => l.productId),
    ).toEqual(['b']);
  });

  it('remove and clear', () => {
    const s = add(add([], 'a', 2), 'b', 1);
    expect(cartReducer(s, { type: 'remove', productId: 'a' })).toEqual([
      { productId: 'b', quantity: 1 },
    ]);
    expect(cartReducer(s, { type: 'clear' })).toEqual([]);
  });
});

describe('errorMessage', () => {
  const e = (code: string, message = 'm', details?: unknown, status = 409) =>
    new ApiError(status, code, message, details);

  it('explains stock problems with the numbers', () => {
    expect(
      errorMessage(
        e('INSUFFICIENT_STOCK', 'Not enough stock for "TV"', { requested: 4, available: 3 }),
      ),
    ).toBe('Not enough stock for "TV": you asked for 4, only 3 left.');
  });

  it('explains every coupon rejection reason', () => {
    const reasons = ['NOT_FOUND', 'EXPIRED', 'NO_ELIGIBLE_ITEMS', 'INVALID_DISCOUNT'];
    const texts = reasons.map((reason) =>
      errorMessage(e('COUPON_NOT_APPLICABLE', 'x', { reason }, 422)),
    );
    expect(new Set(texts).size).toBe(4);
    expect(texts.every((t) => !t.includes('COUPON_NOT_APPLICABLE'))).toBe(true);
  });

  it('never leaks raw server errors for 5xx or unknown errors', () => {
    expect(errorMessage(e('INTERNAL_ERROR', 'stack trace here', undefined, 500))).not.toContain(
      'stack',
    );
    expect(errorMessage(new Error('boom'))).toBe('Something went wrong. Please try again.');
    expect(errorMessage(e('NETWORK_ERROR', 'x', undefined, 0))).toContain(
      'Cannot reach the server',
    );
  });
});
