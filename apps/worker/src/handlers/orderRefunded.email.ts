import { ObjectId, type Db, type WithId } from 'mongodb';
import { getCollections, type OrderDoc, type OutboxEventDoc } from '@fena/core';
import type { Currency } from '@fena/shared';
import type { EmailPort } from '../email/email.port';
import { renderOrderRefundedEmail } from '../email/templates';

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

export function createOrderRefundedEmailHandler(db: Db, emailPort: EmailPort) {
  const col = getCollections(db);

  return async function handleOrderRefundedEmail(event: WithId<OutboxEventDoc>): Promise<void> {
    const orderObjectId = extractOrderId(event);
    const order = await col.orders.findOne({ _id: orderObjectId });
    const payload = event.payload ?? {};

    const to =
      (typeof payload.to === 'string' && payload.to) ||
      order?.customerEmail ||
      (typeof payload.customerEmail === 'string' ? payload.customerEmail : '') ||
      (typeof payload.email === 'string' ? payload.email : '');

    if (!to) {
      throw new Error(
        `Cannot determine recipient email for OrderRefunded event ${event._id.toHexString()}`,
      );
    }

    const orderNumber =
      (typeof payload.orderNumber === 'string' && payload.orderNumber) ||
      order?.orderNumber ||
      orderObjectId.toHexString();

    const currency = (order?.currency ?? (payload.currency === 'EUR' ? 'EUR' : 'GBP')) as Currency;

    const refundedAmountMinor =
      typeof payload.refundedAmountMinor === 'number'
        ? payload.refundedAmountMinor
        : (order?.pricing?.totalMinor ?? 0);

    const rendered = renderOrderRefundedEmail({
      orderNumber,
      orderId: orderObjectId.toHexString(),
      customerEmail: to,
      currency,
      refundedAmountMinor,
    });

    await emailPort.send({
      dedupeKey: event.dedupeKey,
      orderId: orderObjectId.toHexString(),
      to,
      subject: rendered.subject,
      body: rendered.body,
    });
  };
}
