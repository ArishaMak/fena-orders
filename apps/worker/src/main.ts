import { connectDatabase, createLogger, ensureIndexes, loadConfig } from '@fena/core';

const config = loadConfig();
const logger = createLogger(config, 'worker');
const database = await connectDatabase(config.MONGO_URI, 'fena-worker');
await ensureIndexes(database.db);

// Stage 6/7: outbox consumer and expiry scheduler are started here.
logger.info('Worker started (no jobs registered yet)');

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Worker shutting down');
  await database.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
