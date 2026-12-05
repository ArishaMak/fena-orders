import type { Collections } from '@fena/core';
import type { EmailPort } from '../email/email.port';
import type { HandlerMap } from '../queue/outbox.consumer';
import { orderPaidEmailHandler } from './orderPaid.email';
import { orderRefundedEmailHandler } from './orderRefunded.email';

export function createHandlers(col: Collections, email: EmailPort): HandlerMap {
  return {
    OrderPaid: orderPaidEmailHandler(col, email),
    OrderRefunded: orderRefundedEmailHandler(col, email),
    // A32: no customer email on expiry in this iteration. The event is still emitted (and
    // consumed here) so abandoned-cart reminders can be added later without touching the API.
    OrderExpired: async () => undefined,
  };
}
