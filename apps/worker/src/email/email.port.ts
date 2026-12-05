import type { ObjectId } from 'mongodb';

export interface EmailMessage {
  /**
   * Identifies the notification, not the attempt: retries of the same event reuse it, so a
   * provider (or the fake) can drop duplicates and the customer gets exactly one email.
   */
  dedupeKey: string;
  orderId: ObjectId;
  to: string;
  subject: string;
  body: string;
}

/** Everything the worker needs from an email provider. Real SES/SendGrid adapters implement this. */
export interface EmailPort {
  send(message: EmailMessage): Promise<void>;
}
