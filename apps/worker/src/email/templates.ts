import { formatMinor } from '@fena/shared';
import type { OrderDoc } from '@fena/core';

export interface RenderedEmail {
  subject: string;
  body: string;
}

const money = (order: OrderDoc, minor: number) => formatMinor(minor, order.currency);
const vatLabel = (bps: number) => `VAT (${(bps / 100).toString().replace(/\.0+$/, '')}%)`;

function orderLines(order: OrderDoc): string[] {
  const lines = order.items.map(
    (i) =>
      `  ${i.quantity} x ${i.name} @ ${money(order, i.unitPriceMinor)} = ${money(order, i.lineNetMinor)}` +
      (i.lineDiscountMinor > 0 ? ` (discount -${money(order, i.lineDiscountMinor)})` : ''),
  );
  const p = order.pricing;
  return [
    ...lines,
    '',
    `  Subtotal:  ${money(order, p.subtotalMinor)}`,
    ...(p.discountMinor > 0
      ? [
          `  Discount${order.coupon ? ` (${order.coupon.code})` : ''}: -${money(order, p.discountMinor)}`,
        ]
      : []),
    `  ${vatLabel(p.vatBps)}: ${money(order, p.vatMinor)}`,
    `  Total:     ${money(order, p.totalMinor)}`,
  ];
}

/** Plain text on purpose: the content is what matters here, not the layout. */
export function renderOrderPaidEmail(order: OrderDoc): RenderedEmail {
  return {
    subject: `Order ${order.orderNumber} confirmed`,
    body: [
      'Thank you for your order. Your payment was received.',
      '',
      `Order number: ${order.orderNumber}`,
      `Delivery country: ${order.deliveryCountry}`,
      '',
      'Items:',
      ...orderLines(order),
      '',
      `Amount paid: ${money(order, order.pricing.totalMinor)}`,
    ].join('\n'),
  };
}

export function renderOrderRefundedEmail(order: OrderDoc): RenderedEmail {
  return {
    subject: `Order ${order.orderNumber} refunded`,
    body: [
      'Your order has been refunded in full.',
      '',
      `Order number: ${order.orderNumber}`,
      '',
      'Items:',
      ...orderLines(order),
      '',
      `Amount refunded: ${money(order, order.pricing.totalMinor)}`,
    ].join('\n'),
  };
}
