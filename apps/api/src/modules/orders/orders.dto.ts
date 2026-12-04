import { effectiveStatus, availableActions, orderStatusFor, type OrderDoc } from '@fena/core';
import type { OrderDto } from '@fena/shared';

const iso = (d: Date | undefined) => d?.toISOString();

/** Maps a stored order to the API shape, applying read-time expiry correction (A24). */
export function toOrderDto(order: OrderDoc, now: Date): OrderDto {
  const status = effectiveStatus(order.paymentStatus, order.expiresAt, now);
  return {
    id: order._id.toHexString(),
    orderNumber: order.orderNumber,
    customerEmail: order.customerEmail,
    currency: order.currency,
    deliveryCountry: order.deliveryCountry,
    items: order.items.map((i) => ({
      productId: i.productId,
      name: i.name,
      category: i.category,
      quantity: i.quantity,
      unitPriceMinor: i.unitPriceMinor,
      lineNetMinor: i.lineNetMinor,
      lineDiscountMinor: i.lineDiscountMinor,
    })),
    coupon: order.coupon,
    pricing: order.pricing,
    paymentStatus: status,
    orderStatus: orderStatusFor(status),
    availableActions: availableActions(order.paymentStatus, order.expiresAt, now),
    createdAt: order.createdAt.toISOString(),
    expiresAt: order.expiresAt.toISOString(),
    ...(order.paidAt && { paidAt: iso(order.paidAt) }),
    ...(order.expiredAt && { expiredAt: iso(order.expiredAt) }),
    ...(order.refundedAt && { refundedAt: iso(order.refundedAt) }),
    statusHistory: order.statusHistory.map((h) => ({
      from: h.from,
      to: h.to,
      at: h.at.toISOString(),
      ...(h.reason && { reason: h.reason }),
    })),
  };
}
