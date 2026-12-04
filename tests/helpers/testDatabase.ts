import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { connectDatabase, ensureIndexes, seedDatabase, type Database } from '@fena/core';

export interface TestDatabase {
  database: Database;
  uri: string;
  /** Wipes data and reloads the seed. Call in beforeEach for isolation. */
  reset(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Real MongoDB replica set in memory: real transactions, real indexes, no manual setup.
 * Nothing is mocked at the database level on purpose (ADR-03 relies on real semantics).
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri('fena_test');
  const database = await connectDatabase(uri, 'fena-test');
  await ensureIndexes(database.db);
  await seedDatabase(database);
  return {
    database,
    uri,
    reset: async () => {
      await seedDatabase(database);
    },
    stop: async () => {
      await database.close();
      await replSet.stop();
    },
  };
}
