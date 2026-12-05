import { ObjectId, type Db } from 'mongodb';
import { getCollections, type EmailDoc } from '@fena/core';
import type { EmailPort, SendEmailInput, SendEmailResult } from './email.port';

export interface FakeEmailProviderOptions {
  /** Probability of simulated transient failure in [0, 1]. */
  failureRate?: number;
  random?: () => number;
  now?: () => Date;
}

export class FakeEmailProvider implements EmailPort {
  private readonly failureRate: number;
  private readonly random: () => number;
  private readonly now: () => Date;

  constructor(
    private readonly db: Db,
    options: FakeEmailProviderOptions = {},
  ) {
    this.failureRate = Math.min(1, Math.max(0, options.failureRate ?? 0));
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => new Date());
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    if (this.failureRate > 0 && this.random() < this.failureRate) {
      throw new Error(`Simulated email delivery failure for ${input.dedupeKey}`);
    }

    const col = getCollections(this.db);
    const sentAt = this.now();
    const orderObjectId = new ObjectId(input.orderId);

    const doc: EmailDoc = {
      _id: new ObjectId(),
      dedupeKey: input.dedupeKey,
      orderId: orderObjectId,
      to: input.to,
      subject: input.subject,
      body: input.body,
      sentAt,
    };

    try {
      await col.emails.insertOne(doc);
      return { messageId: doc._id.toHexString(), delivered: true };
    } catch (err: unknown) {
      // Duplicate key on `dedupeKey` means this email was already recorded.
      const isDuplicateKey =
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: unknown }).code === 11000;

      if (isDuplicateKey) {
        const existing = await col.emails.findOne({ dedupeKey: input.dedupeKey });
        return {
          messageId: existing?._id.toHexString() ?? doc._id.toHexString(),
          delivered: true,
        };
      }

      throw err;
    }
  }
}
