import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const SHARED_MONGO_ENV = 'LOALOGS_SHARED_MONGO_URI';

function sanitizePrefix(dbPrefix) {
  const cleaned = String(dbPrefix || 'test').replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 30);
  return cleaned || 'test';
}

function withDatabaseName(baseUri, dbName) {
  const url = new URL(baseUri);
  url.pathname = `/${dbName}`;
  return url.toString();
}

/**
 * Open an isolated MongoDB target for a test file: reuses the shared
 * MongoMemoryReplSet when LOALOGS_SHARED_MONGO_URI is set by the test runner,
 * or starts a standalone in-memory instance when invoked directly.
 *
 * @param {{ dbPrefix?: string, replSet?: boolean }} [options]
 * @returns {Promise<{ uri: string, close: (opts?: { disconnect?: () => Promise<void> }) => Promise<void> }>}
 */
export async function openTestMongo({ dbPrefix = 'test', replSet = false } = {}) {
  const sharedUri = process.env[SHARED_MONGO_ENV];
  if (sharedUri) {
    const dbName = `${sanitizePrefix(dbPrefix)}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const uri = withDatabaseName(sharedUri, dbName);
    return {
      uri,
      async close({ disconnect = () => mongoose.disconnect() } = {}) {
        try {
          if (mongoose.connection.readyState === 1) {
            await mongoose.connection.dropDatabase().catch(() => {});
          }
        } finally {
          await disconnect();
        }
      },
    };
  }

  const { MongoMemoryReplSet, MongoMemoryServer } = await import('mongodb-memory-server');
  const server = replSet
    ? await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    : await MongoMemoryServer.create();
  const uri = dbPrefix ? server.getUri(sanitizePrefix(dbPrefix)) : server.getUri();
  return {
    uri,
    async close({ disconnect = () => mongoose.disconnect() } = {}) {
      try {
        await disconnect();
      } finally {
        await server.stop();
      }
    },
  };
}
