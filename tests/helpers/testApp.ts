import { FakeClock, createLogger, loadConfig, type Config } from '@fena/core';
import { buildApp } from '../../apps/api/src/app';
import type { TestDatabase } from './testDatabase';

export async function buildTestApp(testDb: TestDatabase, overrides: Partial<Config> = {}) {
  const config = { ...loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }), ...overrides };
  const clock = new FakeClock(new Date('2026-01-01T12:00:00Z'));
  const app = await buildApp({
    config,
    database: testDb.database,
    clock,
    logger: createLogger(config, 'test'),
  });
  return { app, clock, config };
}
