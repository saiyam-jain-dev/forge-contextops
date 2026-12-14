import { createHash } from 'node:crypto';
import { MemoryStorage } from '../local/memoryStorage.js';

// Keep issue text, comments and page bodies in this invocation only.
// The sole persistent operation is a private draft, keyed by installation-local KVS and viewer.
export function createForgeStorageAdapter(kvs, accountId) {
  const memory = new MemoryStorage();
  const draftKey = key => {
    if (!accountId) throw new Error('Sign in to Jira to stage a private draft.');
    return 'draft:' + createHash('sha256').update(JSON.stringify([accountId, key])).digest('hex');
  };
  return {
    async get(key) {
      if (!key.startsWith('patch:')) return memory.get(key);
      return accountId ? kvs.get(draftKey(key)) : undefined;
    },
    async set(key, value) {
      if (!key.startsWith('patch:')) return memory.set(key, value);
      return kvs.set(draftKey(key), value);
    },
    setMany: entries => memory.setMany(entries)
  };
}
