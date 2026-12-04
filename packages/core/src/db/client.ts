import { MongoClient, type Db } from 'mongodb';
import type {
  CustomerDoc,
  EmailDoc,
  OrderDoc,
  OutboxEventDoc,
  PaymentDoc,
  ProductDoc,
} from './types';

export function getCollections(db: Db) {
  return {
    customers: db.collection<CustomerDoc>('customers'),
    products: db.collection<ProductDoc>('products'),
    orders: db.collection<OrderDoc>('orders'),
    payments: db.collection<PaymentDoc>('payments'),
    outbox: db.collection<OutboxEventDoc>('outbox_events'),
    emails: db.collection<EmailDoc>('emails'),
  };
}
export type Collections = ReturnType<typeof getCollections>;

export interface Database {
  client: MongoClient;
  db: Db;
  col: Collections;
  close(): Promise<void>;
}

/** Transactions only work on a replica set. Fail fast with an actionable message. */
async function assertReplicaSet(db: Db): Promise<void> {
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName) {
    throw new Error(
      'MongoDB is not running as a replica set, so transactions are unavailable.\n' +
        'Start it with `docker compose up -d`, or run mongod with --replSet rs0 and execute ' +
        'rs.initiate() once. Make sure MONGO_URI contains ?replicaSet=rs0.',
    );
  }
}

export async function connectDatabase(uri: string, appName = 'fena-orders'): Promise<Database> {
  const client = new MongoClient(uri, {
    appName,
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 5_000,
    retryWrites: true,
    writeConcern: { w: 'majority' },
  });
  try {
    await client.connect();
    const db = client.db();
    await assertReplicaSet(db);
    return { client, db, col: getCollections(db), close: () => client.close() };
  } catch (err) {
    await client.close().catch(() => undefined);
    throw err;
  }
}
