import type { OutboxEventType } from '@fena/shared';
import type { Logger, OutboxEventDoc } from '@fena/core';
import { OutboxQueue, PermanentError, type Settlement } from './outbox.queue';

export type EventHandler = (event: OutboxEventDoc) => Promise<void>;
export type HandlerMap = Partial<Record<OutboxEventType, EventHandler>>;

export interface OutboxConsumerOptions {
  queue: OutboxQueue;
  handlers: HandlerMap;
  logger: Logger;
  /** Parallel processing loops inside one worker process. */
  concurrency?: number;
}

export class OutboxConsumer {
  constructor(private readonly o: OutboxConsumerOptions) {}

  /** Claims and settles one event. Returns `none` when nothing is due. */
  async processNext(): Promise<Settlement | 'none'> {
    const { queue, handlers, logger } = this.o;
    const event = await queue.claimNext();
    if (!event) return 'none';
    const log = logger.child({
      eventId: event._id.toHexString(),
      type: event.type,
      attempt: event.attempts,
    });

    // Poison protection: an event that keeps killing its worker is reclaimed after every lease
    // expiry and its attempts keep growing. Stop before running it again.
    if (event.attempts > queue.maxAttempts) {
      log.error('event exceeded max attempts without settling (worker crashes?), dead-lettering');
      return queue.markFailed(
        event,
        new PermanentError('exceeded max attempts (worker crashed repeatedly)'),
      );
    }

    const handler = handlers[event.type];
    if (!handler) {
      log.error('no handler registered, dead-lettering');
      return queue.markFailed(event, new PermanentError(`no handler for ${event.type}`));
    }

    try {
      await handler(event);
    } catch (err) {
      const result = await queue.markFailed(event, err);
      if (result === 'dead') log.error({ err }, 'event dead-lettered');
      else if (result === 'retry') log.warn({ err }, 'event failed, retry scheduled');
      else log.warn({ err }, 'event failed after its lease was taken over, ignoring');
      return result;
    }

    const result = await queue.markProcessed(event);
    if (result === 'lost') log.warn('lease was taken over while processing; result discarded');
    else log.info('event processed');
    return result;
  }

  /** Processes due events until none are left (or `max` handled). Returns how many were handled. */
  async drain(max = Number.POSITIVE_INFINITY): Promise<number> {
    const loops = Math.max(1, this.o.concurrency ?? 1);
    let handled = 0;
    const loop = async () => {
      while (handled < max) {
        handled++; // reserve a slot before awaiting so parallel loops respect `max`
        const r = await this.processNext();
        if (r === 'none') {
          handled--;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: loops }, loop));
    return handled;
  }
}

export { PermanentError };
