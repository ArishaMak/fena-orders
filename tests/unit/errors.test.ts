import { describe, expect, it } from 'vitest';
import { AppError } from '@fena/core';

describe('AppError', () => {
  it('maps codes to HTTP statuses in one place', () => {
    expect(new AppError('CUSTOMER_NOT_FOUND', 'x').httpStatus).toBe(404);
    expect(new AppError('INSUFFICIENT_STOCK', 'x').httpStatus).toBe(409);
    expect(new AppError('COUPON_NOT_APPLICABLE', 'x').httpStatus).toBe(422);
    expect(new AppError('VALIDATION_ERROR', 'x').httpStatus).toBe(400);
  });
});
