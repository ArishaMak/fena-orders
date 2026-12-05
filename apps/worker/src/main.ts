import { connectDatabase, createLogger, ensureIndexes, loadConfig } from '@fena/core';
import { FakeEmailProvider } from './email/email.fake';
import { createOrderPaidEmailHandler } from './handlers/orderPaid.email';
import { createOrderRefundedEmailHandler } from './handlers/orderRefunded.email';
import { createOutboxConsumer } from './queue/outbox.consumer';
import { createExpireOrdersJob } from './scheduler/expireOrders.job';
import { createExpiryScheduler } from './scheduler/scheduler';

const config = loadConfig();
const logger = createLogger(config, 'worker');
const database = await connectDatabase(config.MONGO_URI, 'fena-worker');
await ensureIndexes(database.db);

const emailProvider = new FakeEmailProvider(database.db, {
  failureRate: config.EMAIL_FAILURE_RATE,
});

const outboxConsumer = createOutboxConsumer(database.db, {
  leaseSeconds: config.OUTBOX_LEASE_SECONDS,
  maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
  pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS,
  logger,
});

outboxConsumer.register('OrderPaid', createOrderPaidEmailHandler(database.db, emailProvider));
outboxConsumer.register(
  'OrderRefunded',
  createOrderRefundedEmailHandler(database.db, emailProvider),
);
outboxConsumer.start();

const expireOrdersJob = createExpireOrdersJob(database.db, database.client, {
  batchSize: config.EXPIRY_BATCH_SIZE,
});
const expiryScheduler = createExpiryScheduler(expireOrdersJob, {
  intervalSeconds: config.EXPIRY_SCAN_INTERVAL_SECONDS,
  logger,
});
expiryScheduler.start();

logger.info(
  {
    pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS,
    leaseSeconds: config.OUTBOX_LEASE_SECONDS,
    maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
    emailFailureRate: config.EMAIL_FAILURE_RATE,
    expiryScanIntervalSeconds: config.EXPIRY_SCAN_INTERVAL_SECONDS,
    expiryBatchSize: config.EXPIRY_BATCH_SIZE,
  },
  'Worker started with outbox consumer and expiry scheduler',
);

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, exitCode }, 'Worker shutting down');
  try {
    await expiryScheduler.stop();
    await outboxConsumer.stop();
    await database.close();
  } catch (err: unknown) {
    logger.error({ err }, 'Error during worker shutdown');
    exitCode = 1;
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => void shutdown('SIGINT', 0));
process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason: unknown) => {
  logger.error({ reason }, 'Unhandled rejection in worker');
  void shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err: unknown) => {
  logger.error({ err }, 'Uncaught exception in worker');
  void shutdown('uncaughtException', 1);
});
