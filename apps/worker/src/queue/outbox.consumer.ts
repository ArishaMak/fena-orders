import type { Db, WithId } from 'mongodb';
import type { OutboxEventDoc } from '@fena/core';
import { createOutboxQueue, type ClaimNextOutboxOptions, type OutboxQueue } from './outbox.queue';
import type { BackoffOptions } from './backoff';

export type OutboxEventHandler = (event: WithId<OutboxEventDoc>) => Promise<void>;

export interface WorkerLogger {
  info(objOrMsg: Record<string, unknown> | string, msg?: string): void;
  warn(objOrMsg: Record<string, unknown> | string, msg?: string): void;
  error(objOrMsg: Record<string, unknown> | string, msg?: string): void;
}

export interface OutboxConsumerOptions {
  queue?: OutboxQueue;
  workerId?: string;
  leaseSeconds?: number;
  maxAttempts?: number;
  pollIntervalMs?: number;
  backoff?: BackoffOptions;
  now?: () => Date;
  logger?: WorkerLogger;
}

export interface OutboxConsumer {
  handlers: Map<string, OutboxEventHandler>;
  register(eventType: string, handler: OutboxEventHandler): void;
  processNext(options?: ClaimNextOutboxOptions): Promise<'processed' | 'retry' | 'dead' | 'idle'>;
  drain(options?: ClaimNextOutboxOptions & { maxEvents?: number }): Promise<number>;
  start(): void;
  stop(): Promise<void>;
}

const noopLogger: WorkerLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

export function createOutboxConsumer(db: Db, options: OutboxConsumerOptions = {}): OutboxConsumer {
  const log = options.logger ?? noopLogger;
  const nowFn = options.now ?? (() => new Date());
  const pollIntervalMs = options.pollIntervalMs ?? 1000;
  const leaseSeconds = options.leaseSeconds ?? 60;
  const maxAttempts = options.maxAttempts ?? 8;

  const queue =
    options.queue ??
    createOutboxQueue(db, {
      leaseSeconds,
      maxAttempts,
      backoff: options.backoff,
    });

  const handlers = new Map<string, OutboxEventHandler>();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let activeCycle: Promise<void> | null = null;

  async function processNext(
    claimOptions: ClaimNextOutboxOptions = {},
  ): Promise<'processed' | 'retry' | 'dead' | 'idle'> {
    const currentNow = claimOptions.now ?? nowFn();
    const event = await queue.claimNext({
      workerId: claimOptions.workerId ?? options.workerId,
      leaseSeconds: claimOptions.leaseSeconds ?? leaseSeconds,
      now: currentNow,
    });

    if (!event) {
      return 'idle';
    }

    const handler = handlers.get(event.type);
    if (!handler) {
      const outcome = await queue.failOrRetry(
        event,
        new Error(`No handler registered for outbox event type "${event.type}"`),
        {
          now: nowFn(),
          maxAttempts,
          backoff: options.backoff,
        },
      );
      log.warn(
        { eventId: event._id.toHexString(), type: event.type, outcome },
        'Outbox event failed due to missing handler',
      );
      return outcome;
    }

    try {
      await handler(event);
      await queue.markProcessed(event._id, nowFn());
      log.info(
        {
          eventId: event._id.toHexString(),
          type: event.type,
          dedupeKey: event.dedupeKey,
          attempts: event.attempts,
        },
        'Outbox event processed',
      );
      return 'processed';
    } catch (err: unknown) {
      const outcome = await queue.failOrRetry(event, err, {
        now: nowFn(),
        maxAttempts,
        backoff: options.backoff,
      });
      if (outcome === 'dead') {
        log.error(
          {
            eventId: event._id.toHexString(),
            type: event.type,
            dedupeKey: event.dedupeKey,
            attempts: event.attempts,
            err,
          },
          'Outbox event moved to DLQ (dead)',
        );
      } else {
        log.warn(
          {
            eventId: event._id.toHexString(),
            type: event.type,
            dedupeKey: event.dedupeKey,
            attempts: event.attempts,
            err,
          },
          'Outbox event processing failed; scheduled for retry',
        );
      }
      return outcome;
    }
  }

  async function drain(
    claimOptions: ClaimNextOutboxOptions & { maxEvents?: number } = {},
  ): Promise<number> {
    const maxEvents = claimOptions.maxEvents ?? 100;
    let count = 0;

    while (count < maxEvents) {
      const status = await processNext(claimOptions);
      if (status === 'idle') {
        break;
      }
      count++;
    }

    return count;
  }

  const scheduleNext = () => {
    if (!running) return;
    timer = setTimeout(() => {
      activeCycle = (async () => {
        try {
          await drain({ maxEvents: 20 });
        } catch (err: unknown) {
          log.error({ err }, 'Unexpected error in outbox consumer loop');
        } finally {
          scheduleNext();
        }
      })();
    }, pollIntervalMs);
  };

  return {
    handlers,
    register(eventType: string, handler: OutboxEventHandler): void {
      handlers.set(eventType, handler);
    },
    processNext,
    drain,
    start(): void {
      if (running) return;
      running = true;
      scheduleNext();
    },
    async stop(): Promise<void> {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeCycle) {
        await activeCycle;
      }
    },
  };
}
