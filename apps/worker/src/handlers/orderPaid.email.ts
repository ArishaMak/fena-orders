import type { Collections, OutboxEventDoc } from '@fena/core';
import type { EmailPort } from '../email/email.port';
import { renderOrderPaidEmail } from '../email/templates';
import { PermanentError } from '../queue/outbox.queue';

export function orderPaidEmailHandler(col: Collections, email: EmailPort) {
  return async (event: OutboxEventDoc): Promise<void> => {
    const order = await col.orders.findOne({ _id: event.aggregateId });
    if (!order) throw new PermanentError(`order ${event.aggregateId.toHexString()} not found`);
    const { subject, body } = renderOrderPaidEmail(order);
    // Failures propagate: the queue retries. The event's dedupeKey makes retries safe.
    await email.send({
      dedupeKey: event.dedupeKey,
      orderId: order._id,
      to: order.customerEmail,
      subject,
      body,
    });
  };
}
