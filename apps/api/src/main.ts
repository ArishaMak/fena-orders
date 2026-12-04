import { connectDatabase, createLogger, ensureIndexes, loadConfig, systemClock } from '@fena/core';
import { buildApp } from './app';

const config = loadConfig();
const logger = createLogger(config, 'api');

const database = await connectDatabase(config.MONGO_URI, 'fena-api');
await ensureIndexes(database.db);

const app = await buildApp({ config, database, clock: systemClock, logger });

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down: draining requests');
  try {
    await app.close(); // stops accepting new connections, waits for in-flight requests
    await database.close();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    process.exit(1);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.PORT, host: '0.0.0.0' });
logger.info(
  `API listening on http://localhost:${config.PORT} (docs and routes come in later stages)`,
);
