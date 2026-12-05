import { createLogger, loadConfig, type Config, type FakeClock } from '@fena/core';
import { FakeEmailProvider } from '../../apps/worker/src/email/email.fake';
import { createWorker } from '../../apps/worker/src/worker';
import type { TestDatabase } from './testDatabase';

/**
 * A worker wired to the in-memory database and a fake clock. Timers are NOT started: tests call
 * `consumer.drain()` / `expireOrders()` directly, so time and ordering are fully deterministic.
 *
 * Defaults: first retry after 10 s, then 40 s, 160 s (random = 1 -> no jitter reduction),
 * 60 s lease, 5 attempts.
 */
export function buildTestWorker(
  testDb: TestDatabase,
  clock: FakeClock,
  overrides: Partial<Config> = {},
  random: () => number = () => 1,
) {
  const config: Config = {
    ...loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      OUTBOX_BACKOFF_BASE_SECONDS: '10',
      OUTBOX_LEASE_SECONDS: '60',
      OUTBOX_MAX_ATTEMPTS: '5',
    }),
    ...overrides,
  };
  const logger = createLogger(config, 'test-worker');
  const email = new FakeEmailProvider({ col: testDb.database.col, clock, logger });
  const worker = createWorker({ config, database: testDb.database, clock, logger, email, random });
  return { worker, email, config, logger };
}
