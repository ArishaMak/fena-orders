import type { Clock, Collections, OutboxEventDoc } from '@fena/core';
import { computeBackoffMs, type BackoffPolicy } from './backoff';

/** Throw from a handler when retrying cannot help (missing order, unknown event type...). */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentError';
  }
}

export interface OutboxQueueOptions {
  col: Collections;
  clock: Clock;
  /** How long a claimed event is exclusively owned before another worker may take it over. */
  leaseMs: number;
  maxAttempts: number;
  backoff: BackoffPolicy;
  random?: () => number;
}

export type Settlement = 'processed' | 'retry' | 'dead' | 'lost';

/**
 * Queue semantics on top of the `outbox_events` collection (ADR-04, ADR-15):
 *
 *  - claim:   atomic findOneAndUpdate -> status `processing` + lease. Two workers can never
 *             claim the same event.
 *  - crash:   a `processing` event whose lease expired is claimable again.
 *  - fencing: `attempts` is incremented by every claim and acts as a fencing token. A worker
 *             that was too slow (lease expired, event re-claimed) can no longer complete or fail
 *             the event: its update matches nothing, so it cannot overwrite the newer result.
 *  - retry:   exponential backoff with jitter, then `dead` (dead-letter, kept for replay).
 */
export class OutboxQueue {
  readonly maxAttempts: number;

  constructor(private readonly o: OutboxQueueOptions) {
    this.maxAttempts = o.maxAttempts;
  }

  private get outbox() {
    return this.o.col.outbox;
  }

  async claimNext(): Promise<OutboxEventDoc | null> {
    const now = this.o.clock.now();
    return this.outbox.findOneAndUpdate(
      {
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: now } },
          { status: 'processing', lockedUntil: { $lte: now } }, // worker died or stalled
        ],
      },
      {
        $set: { status: 'processing', lockedUntil: new Date(now.getTime() + this.o.leaseMs) },
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
    );
  }

  /** Ownership filter: only the current holder of this exact claim may settle the event. */
  private owned(event: Pick<OutboxEventDoc, '_id' | 'attempts'>) {
    return { _id: event._id, status: 'processing' as const, attempts: event.attempts };
  }

  async markProcessed(event: OutboxEventDoc): Promise<Settlement> {
    const res = await this.outbox.updateOne(this.owned(event), {
      $set: { status: 'processed', processedAt: this.o.clock.now(), lockedUntil: null },
      $unset: { lastError: '' },
    });
    return res.matchedCount === 1 ? 'processed' : 'lost';
  }

  /** Records a failure: schedules a retry with backoff, or dead-letters when exhausted/permanent. */
  async markFailed(event: OutboxEventDoc, err: unknown): Promise<Settlement> {
    const now = this.o.clock.now();
    const lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const permanent = err instanceof PermanentError;

    if (permanent || event.attempts >= this.o.maxAttempts) {
      const res = await this.outbox.updateOne(this.owned(event), {
        $set: { status: 'dead', deadAt: now, lockedUntil: null, lastError },
      });
      return res.matchedCount === 1 ? 'dead' : 'lost';
    }

    const delay = computeBackoffMs(event.attempts, this.o.backoff, this.o.random);
    const res = await this.outbox.updateOne(this.owned(event), {
      $set: {
        status: 'pending',
        nextAttemptAt: new Date(now.getTime() + delay),
        lockedUntil: null,
        lastError,
      },
    });
    return res.matchedCount === 1 ? 'retry' : 'lost';
  }

  /** Operator action: puts a dead event back into the queue with a fresh attempt budget. */
  async replayDead(eventId: OutboxEventDoc['_id']): Promise<boolean> {
    const res = await this.outbox.updateOne(
      { _id: eventId, status: 'dead' },
      {
        $set: {
          status: 'pending',
          attempts: 0,
          nextAttemptAt: this.o.clock.now(),
          lockedUntil: null,
        },
        $unset: { lastError: '', deadAt: '' },
      },
    );
    return res.matchedCount === 1;
  }
}
