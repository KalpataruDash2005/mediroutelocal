// Usage: node scripts/createApiKey.js "Company name". Prints the key once; only its hash is stored.
import { closePostgres } from '../src/config/database/postgres.js';
import { insertClient } from '../src/repositories/postgres/navigation.js';
import { hashKey, newKey } from '../src/services/nav/keys.js';

const name = process.argv[2]?.trim();
const role = process.argv[3]?.trim() === 'admin' ? 'admin' : 'driver';
if (!name) {
  console.error('Usage: node scripts/createApiKey.js "Company name" [driver|admin]');
  process.exitCode = 1;
} else {
  const key = newKey();
  const client = await insertClient({ name, keyHash: hashKey(key), role });
  console.log(`client: ${client.name} (${client.id}) [${client.role}]\nAPI key (shown once): ${key}`);
  await closePostgres();
}
