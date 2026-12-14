import { chunkOperations } from '../core/rateLimiter.js';

/**
 * Adapts @forge/kvs (v1+) to ContextOpsService's StoragePort interface.
 */
export function createForgeStorageAdapter(kvs) {
  return {
    async get(key) {
      return kvs.get(key);
    },
    async set(key, value) {
      await kvs.set(key, value);
    },
    async setMany(entries) {
      const chunks = chunkOperations(entries, 20);
      for (const chunk of chunks) {
        if (typeof kvs.transact === 'function') {
          await kvs.transact(
            chunk.map(({ key, value }) => ({ set: { key, value } }))
          );
        } else {
          await Promise.all(chunk.map(({ key, value }) => kvs.set(key, value)));
        }
      }
    }
  };
}
