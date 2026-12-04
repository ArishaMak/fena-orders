import type { ClientSession, MongoClient } from 'mongodb';

/**
 * Runs `fn` inside a transaction.
 *
 * The driver's `withTransaction` already retries the whole callback on
 * `TransientTransactionError` and retries the commit on `UnknownTransactionCommitResult`,
 * so `fn` MUST be safe to run more than once: do reads and writes only through `session`
 * and never perform external side effects (email, HTTP) inside it.
 * Any thrown error (including AppError) aborts the transaction and is rethrown.
 */
export async function withTransaction<T>(
  client: MongoClient,
  fn: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = client.startSession();
  try {
    let result!: T;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
        maxCommitTimeMS: 10_000,
      },
    );
    return result;
  } finally {
    await session.endSession();
  }
}
