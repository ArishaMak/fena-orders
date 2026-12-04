import { loadConfig } from '../config/env';
import { connectDatabase } from '../db/client';
import { ensureIndexes } from '../db/indexes';

const config = loadConfig();
const database = await connectDatabase(config.MONGO_URI, 'fena-cli');
try {
  await ensureIndexes(database.db);
  console.log('Indexes are up to date.');
} finally {
  await database.close();
}
