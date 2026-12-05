import type { Db, WithId } from 'mongodb';
import { getCollections, type Collections, type OutboxEventDoc } from '@fena/core';
import { computeNextAttemptAt, type BackoffOptions } from './backoff';

export interface ClaimNextOutboxOptions {
  workerId?: string;
  leaseSeconds?: number;
  now?: Date;
}

export interface FailOutboxEventOptions {
  maxAttempts?: number;
  now?: Date;
  backoff?: BackoffOptions;
}

export interface OutboxQueue {
  claimNext(options?: ClaimNextOutboxOptions): Promise<WithId<OutboxEventDoc> | null>;
  markProcessed(eventId: OutboxEventDoc['_id'], now?: Date): Promise<boolean>;
  failOrRetry(
    event: WithId<OutboxEventDoc>,
    error: unknown,
    options?: FailOutboxEventOptions,
  ): Promise<'retry' | 'dead'>;
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

/**
 * MongoDB-backed outbox queue using lease timestamps (`lockedUntil`) so crashed workers
 * release stuck jobs automatically and multiple consumers never double-claim the same event.
 */
export function createOutboxQueue(
  db: Db,
  defaults: {
    leaseSeconds?: number;
    maxAttempts?: number;
    backoff?: BackoffOptions;
  } = {},
): OutboxQueue {
  const col: Collections = getCollections(db);
  const defaultLeaseSeconds = defaults.leaseSeconds ?? 60;
  const defaultMaxAttempts = defaults.maxAttempts ?? 8;

  return {
    async claimNext(options: ClaimNextOutboxOptions = {}): Promise<WithId<OutboxEventDoc> | null> {
      const now = options.now ?? new Date();
      const leaseSeconds = options.leaseSeconds ?? defaultLeaseSeconds;
      const leaseUntil = new Date(now.getTime() + leaseSeconds * 1000);

      // Eligible if:
      // 1) pending and ready for nextAttemptAt
      // 2) processing, but previous worker's lease expired (crashed mid-flight)
      const claimed = await col.outbox.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'processing', lockedUntil: { $lte: now } },
          ],
        },
        {
          $set: {
            status: 'processing',
            lockedUntil: leaseUntil,
          },
          $inc: {
            attempts: 1,
          },
        },
        {
          sort: { nextAttemptAt: 1, createdAt: 1, _id: 1 },
          returnDocument: 'after',
        },
      );

      return claimed ?? null;
    },

    async markProcessed(eventId: OutboxEventDoc['_id'], now: Date = new Date()): Promise<boolean> {
      const res = await col.outbox.findOneAndUpdate(
        { _id: eventId, status: 'processing' },
        {
          $set: {
            status: 'processed',
            processedAt: now,
            lockedUntil: null,
          },
          $unset: {
            lastError: '',
          },
        },
        { returnDocument: 'after' },
      );

      return Boolean(res);
    },

    async failOrRetry(
      event: WithId<OutboxEventDoc>,
      error: unknown,
      options: FailOutboxEventOptions = {},
    ): Promise<'retry' | 'dead'> {
      const now = options.now ?? new Date();
      const maxAttempts = options.maxAttempts ?? defaultMaxAttempts;
      const backoffOptions = options.backoff ?? defaults.backoff;
      const message = formatErrorMessage(error);

      // Note: `event.attempts` already reflects the incremented attempt from claimNext.
      if (event.attempts >= maxAttempts) {
        await col.outbox.updateOne(
          { _id: event._id, status: 'processing' },
          {
            $set: {
              status: 'dead',
              lockedUntil: null,
              lastError: message,
            },
          },
        );
        return 'dead';
      }

      const nextAttemptAt = computeNextAttemptAt(event.attempts, now, backoffOptions);
      await col.outbox.updateOne(
        { _id: event._id, status: 'processing' },
        {
          $set: {
            status: 'pending',
            nextAttemptAt,
            lockedUntil: null,
            lastError: message,
          },
        },
      );
      return 'retry';
    },
  };
}
