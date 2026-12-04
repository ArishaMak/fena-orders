import { loadConfig } from '../config/env';
import { connectDatabase } from '../db/client';
import { ensureIndexes } from '../db/indexes';
import { seedDatabase } from '../db/seed';

const config = loadConfig();
if (config.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV=production (seeding deletes all data).');
  process.exit(1);
}

const database = await connectDatabase(config.MONGO_URI, 'fena-cli');
try {
  await ensureIndexes(database.db);
  const result = await seedDatabase(database);
  console.log(`Seeded ${result.customers} customers and ${result.products} products.`);
} finally {
  await database.close();
}
