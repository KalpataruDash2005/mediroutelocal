import { MongoClient } from 'mongodb';
import { env } from '../env.js';
import { collections } from '../../models/mongo/index.js';

let client;
let ready;

async function ensureCollection(db, { name, validator, indexes }) {
  try {
    await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
  } catch (error) {
    if (error.codeName !== 'NamespaceExists') throw error;
    await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
  }
  for (const { key, ...options } of indexes) {
    await db.collection(name).createIndex(key, options);
  }
}

async function connect() {
  client = new MongoClient(env.MONGODB_URL, {
    serverSelectionTimeoutMS: 3000,
    connectTimeoutMS: 3000,
    ignoreUndefined: true,
  });
  await client.connect();
  const db = client.db(env.MONGODB_DB);
  for (const definition of collections) await ensureCollection(db, definition);
  return db;
}

/** Connects on first use and applies validators and indexes once. A failed attempt is retried next call. */
export function getMongoDb() {
  ready ??= connect().catch(async (error) => {
    ready = undefined;
    await client?.close().catch(() => {});
    throw error;
  });
  return ready;
}

export async function pingMongo() {
  try {
    const db = await getMongoDb();
    await db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function closeMongo() {
  ready = undefined;
  await client?.close();
  client = undefined;
}
