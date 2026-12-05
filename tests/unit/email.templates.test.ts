import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { calculatePricing, type OrderDoc } from '@fena/core';
import {
  renderOrderPaidEmail,
  renderOrderRefundedEmail,
} from '../../apps/worker/src/email/templates';

function sampleOrder(withCoupon: boolean): OrderDoc {
  const p = calculatePricing({
    lines: [
      {
        productId: 'prod_sofa',
        name: 'Corner Sofa',
        category: 'furniture',
        quantity: 1,
        unitPriceMinor: 89_900,
      },
      {
        productId: 'prod_mug',
        name: 'Ceramic Mug',
        category: null,
        quantity: 2,
        unitPriceMinor: 899,
      },
    ],
    coupon: withCoupon ? { code: 'WELCOME10', discountPercentage: 10, category: null } : null,
    vatBps: 2000,
  });
  const at = new Date('2026-01-01T12:00:00Z');
  return {
    _id: new ObjectId(),
    orderNumber: 'FN-ABCD2345',
    customerId: 'cus_gb_alice',
    customerEmail: 'alice@example.com',
    currency: 'GBP',
    deliveryCountry: 'GB',
    items: p.items.map(
      ({
        productId,
        name,
        category,
        quantity,
        unitPriceMinor,
        lineNetMinor,
        lineDiscountMinor,
      }) => ({
        productId,
        name,
        category,
        quantity,
        unitPriceMinor,
        lineNetMinor,
        lineDiscountMinor,
      }),
    ),
    coupon: withCoupon ? { code: 'WELCOME10', discountPercentage: 10, category: null } : null,
    pricing: {
      subtotalMinor: p.subtotalMinor,
      discountMinor: p.discountMinor,
      taxableMinor: p.taxableMinor,
      vatBps: p.vatBps,
      vatMinor: p.vatMinor,
      totalMinor: p.totalMinor,
    },
    paymentStatus: 'paid',
    orderStatus: 'confirmed',
    statusHistory: [],
    createdAt: at,
    updatedAt: at,
    expiresAt: at,
    version: 2,
  };
}

describe('order confirmation email', () => {
  it('contains the order number, products, quantities, VAT and total (7.3)', () => {
    const { subject, body } = renderOrderPaidEmail(sampleOrder(false));
    expect(subject).toBe('Order FN-ABCD2345 confirmed');
    expect(body).toContain('FN-ABCD2345');
    expect(body).toContain('1 x Corner Sofa @ £899.00 = £899.00');
    expect(body).toContain('2 x Ceramic Mug @ £8.99 = £17.98');
    expect(body).toContain('Subtotal:  £916.98');
    expect(body).toContain('VAT (20%): £183.40');
    expect(body).toContain('Total:     £1,100.38');
    expect(body).toContain('Amount paid: £1,100.38');
    expect(body).not.toMatch(/Discount/);
  });

  it('shows the coupon and the discount when one was used', () => {
    const { body } = renderOrderPaidEmail(sampleOrder(true));
    expect(body).toContain('Discount (WELCOME10): -£91.70');
    expect(body).toContain('(discount -£89.90)');
  });
});

describe('refund email', () => {
  it('states that the order was refunded in full, with the amount', () => {
    const { subject, body } = renderOrderRefundedEmail(sampleOrder(false));
    expect(subject).toBe('Order FN-ABCD2345 refunded');
    expect(body).toContain('refunded in full');
    expect(body).toContain('Amount refunded: £1,100.38');
  });
});
