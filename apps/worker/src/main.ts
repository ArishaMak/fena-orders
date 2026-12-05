import { connectDatabase, createLogger, ensureIndexes, loadConfig } from '@fena/core';
import { FakeEmailProvider } from './email/email.fake';
import { createOrderPaidEmailHandler } from './handlers/orderPaid.email';
import { createOutboxConsumer } from './queue/outbox.consumer';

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
outboxConsumer.start();

logger.info(
  {
    pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS,
    leaseSeconds: config.OUTBOX_LEASE_SECONDS,
    maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
    emailFailureRate: config.EMAIL_FAILURE_RATE,
  },
  'Worker started with outbox consumer',
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Worker shutting down');
  await outboxConsumer.stop();
  await database.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
