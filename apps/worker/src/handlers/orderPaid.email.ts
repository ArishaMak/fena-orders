import { ObjectId, type Db, type WithId } from 'mongodb';
import { getCollections, type OrderDoc, type OutboxEventDoc } from '@fena/core';
import type { Currency } from '@fena/shared';
import type { EmailPort } from '../email/email.port';
import { renderOrderConfirmationEmail } from '../email/templates';

function extractOrderId(event: WithId<OutboxEventDoc>): ObjectId {
  if (event.aggregateId instanceof ObjectId) {
    return event.aggregateId;
  }
  const payloadOrderId = event.payload?.orderId;
  if (typeof payloadOrderId === 'string' && ObjectId.isValid(payloadOrderId)) {
    return new ObjectId(payloadOrderId);
  }
  return new ObjectId(String(event.aggregateId));
}

function resolveEmailPayload(
  event: WithId<OutboxEventDoc>,
  order: WithId<OrderDoc> | null,
): {
  orderId: string;
  orderNumber: string;
  to: string;
  currency: Currency;
  totalMinor: number;
  itemsCount?: number;
} {
  const payload = event.payload ?? {};
  const orderId = extractOrderId(event).toHexString();

  const orderNumber =
    order?.orderNumber ?? (typeof payload.orderNumber === 'string' ? payload.orderNumber : orderId);

  const to =
    order?.customerEmail ??
    (typeof payload.customerEmail === 'string'
      ? payload.customerEmail
      : typeof payload.email === 'string'
        ? payload.email
        : '');

  if (!to) {
    throw new Error(
      `Cannot determine recipient email for OrderPaid event ${event._id.toHexString()}`,
    );
  }

  const currency = (order?.currency ?? (payload.currency === 'EUR' ? 'EUR' : 'GBP')) as Currency;

  const totalMinor =
    order?.pricing?.totalMinor ?? (typeof payload.totalMinor === 'number' ? payload.totalMinor : 0);

  const itemsCount = Array.isArray(order?.items)
    ? order.items.reduce((acc, item) => acc + item.quantity, 0)
    : undefined;

  return {
    orderId,
    orderNumber,
    to,
    currency,
    totalMinor,
    itemsCount,
  };
}

export function createOrderPaidEmailHandler(db: Db, emailPort: EmailPort) {
  const col = getCollections(db);

  return async function handleOrderPaidEmail(event: WithId<OutboxEventDoc>): Promise<void> {
    const orderObjectId = extractOrderId(event);
    const order = await col.orders.findOne({ _id: orderObjectId });
    const data = resolveEmailPayload(event, order);
    const rendered = renderOrderConfirmationEmail({
      orderNumber: data.orderNumber,
      orderId: data.orderId,
      customerEmail: data.to,
      currency: data.currency,
      totalMinor: data.totalMinor,
      itemsCount: data.itemsCount,
    });

    await emailPort.send({
      dedupeKey: event.dedupeKey,
      orderId: data.orderId,
      to: data.to,
      subject: rendered.subject,
      body: rendered.body,
    });
  };
}
