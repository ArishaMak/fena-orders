import { MongoServerError, ObjectId } from 'mongodb';
import type { Clock, Collections, Logger } from '@fena/core';
import type { EmailMessage, EmailPort } from './email.port';

export interface FakeEmailOptions {
  col: Collections;
  clock: Clock;
  logger: Logger;
  /** Probability (0..1) that a send fails before anything is delivered. */
  failureRate?: number;
  random?: () => number;
}

/**
 * Simulated provider: "delivers" by writing to the `emails` collection (a local mailbox) and
 * logging. It can fail on demand, which is how retries are demonstrated:
 *
 *  - `EMAIL_FAILURE_RATE` in .env: random outages.
 *  - `failNext(n)`: the next n sends fail before delivery.
 *  - `failAfterSendNext(n)`: the next n sends DELIVER and then report an error (a timeout after
 *    the provider accepted the message). The retry must not produce a second email.
 */
export class FakeEmailProvider implements EmailPort {
  private scriptedFailures = 0;
  private scriptedAckFailures = 0;
  readonly attempts: string[] = [];

  constructor(private readonly o: FakeEmailOptions) {}

  failNext(n: number): void {
    this.scriptedFailures = n;
  }

  failAfterSendNext(n: number): void {
    this.scriptedAckFailures = n;
  }

  async send(message: EmailMessage): Promise<void> {
    this.attempts.push(message.dedupeKey);

    if (this.scriptedFailures > 0) {
      this.scriptedFailures--;
      throw new Error('SMTP 421 service temporarily unavailable (simulated)');
    }
    const rate = this.o.failureRate ?? 0;
    if (rate > 0 && (this.o.random ?? Math.random)() < rate) {
      throw new Error('SMTP 421 service temporarily unavailable (simulated random failure)');
    }

    try {
      await this.o.col.emails.insertOne({
        _id: new ObjectId(),
        dedupeKey: message.dedupeKey,
        orderId: message.orderId,
        to: message.to,
        subject: message.subject,
        body: message.body,
        sentAt: this.o.clock.now(),
      });
      this.o.logger.info({ to: message.to, subject: message.subject }, 'email sent (simulated)');
    } catch (err) {
      if (err instanceof MongoServerError && err.code === 11000) {
        // Same notification delivered before: treat as success, never send a second email.
        this.o.logger.info({ dedupeKey: message.dedupeKey }, 'duplicate email suppressed');
        return;
      }
      throw err;
    }

    if (this.scriptedAckFailures > 0) {
      this.scriptedAckFailures--;
      throw new Error('connection reset before acknowledgement (simulated)');
    }
  }
}
