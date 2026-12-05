import { connectDatabase, createLogger, ensureIndexes, loadConfig, systemClock } from '@fena/core';
import { FakeEmailProvider } from './email/email.fake';
import { createWorker } from './worker';

const config = loadConfig();
const logger = createLogger(config, 'worker');
const database = await connectDatabase(config.MONGO_URI, 'fena-worker');
await ensureIndexes(database.db);

const email = new FakeEmailProvider({
  col: database.col,
  clock: systemClock,
  logger,
  failureRate: config.EMAIL_FAILURE_RATE,
});
const worker = createWorker({ config, database, clock: systemClock, logger, email });
worker.start();
logger.info(
  {
    expiryScanSeconds: config.EXPIRY_SCAN_INTERVAL_SECONDS,
    outboxPollMs: config.OUTBOX_POLL_INTERVAL_MS,
    emailFailureRate: config.EMAIL_FAILURE_RATE,
  },
  'Worker started: outbox consumer and order expiry are running',
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Worker shutting down: waiting for in-flight jobs');
  try {
    await worker.stop();
    await database.close();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    process.exit(1);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
