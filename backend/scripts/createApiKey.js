// Usage: node scripts/createApiKey.js "Company name". Prints the key once; only its hash is stored.
import { closePostgres } from '../src/config/database/postgres.js';
import { insertClient } from '../src/repositories/postgres/navigation.js';
import { hashKey, newKey } from '../src/services/nav/keys.js';

const name = process.argv[2]?.trim();
if (!name) {
  console.error('Usage: node scripts/createApiKey.js "Company name"');
  process.exitCode = 1;
} else {
  const key = newKey();
  const client = await insertClient({ name, keyHash: hashKey(key) });
  console.log(`client: ${client.name} (${client.id})\nAPI key (shown once): ${key}`);
  await closePostgres();
}
