import type { Clock, Config, Database, Logger } from '@fena/core';
import type { EmailPort } from './email/email.port';
import { createHandlers } from './handlers';
import { OutboxConsumer } from './queue/outbox.consumer';
import { OutboxQueue } from './queue/outbox.queue';
import { createExpireOrdersJob } from './scheduler/expireOrders.job';
import { createPeriodicJob } from './scheduler/scheduler';

export interface WorkerDeps {
  config: Config;
  database: Database;
  clock: Clock;
  logger: Logger;
  email: EmailPort;
  random?: () => number;
}

/**
 * Wires the two background responsibilities. Locally they run in one process; in production
 * `consumer` and `expireOrders` can be deployed as separate services (same code, different entry).
 */
export function createWorker(deps: WorkerDeps) {
  const { config, database, clock, logger, email, random } = deps;

  const queue = new OutboxQueue({
    col: database.col,
    clock,
    leaseMs: config.OUTBOX_LEASE_SECONDS * 1000,
    maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
    backoff: {
      baseMs: config.OUTBOX_BACKOFF_BASE_SECONDS * 1000,
      factor: 4,
      maxMs: config.OUTBOX_BACKOFF_MAX_SECONDS * 1000,
    },
    ...(random && { random }),
  });
  const consumer = new OutboxConsumer({
    queue,
    handlers: createHandlers(database.col, email),
    logger: logger.child({ component: 'outbox' }),
    concurrency: 2,
  });
  const expireOrders = createExpireOrdersJob({
    database,
    clock,
    config,
    logger: logger.child({ component: 'expiry' }),
  });

  const jobs = [
    createPeriodicJob({
      name: 'outbox-consumer',
      intervalMs: config.OUTBOX_POLL_INTERVAL_MS,
      run: () => consumer.drain(config.OUTBOX_BATCH_SIZE),
      logger,
    }),
    createPeriodicJob({
      name: 'expire-orders',
      intervalMs: config.EXPIRY_SCAN_INTERVAL_SECONDS * 1000,
      run: expireOrders,
      logger,
    }),
  ];

  return {
    queue,
    consumer,
    expireOrders,
    start: () => jobs.forEach((j) => j.start()),
    /** Graceful: stops scheduling, lets in-flight work finish. */
    stop: async () => {
      await Promise.all(jobs.map((j) => j.stop()));
    },
  };
}
