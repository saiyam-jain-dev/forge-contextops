/**
 * In-memory StoragePort mirroring Forge KVS transaction limits for local execution and tests.
 */
export class MemoryStorage {
  constructor() {
    this.store = new Map();
    this.writeBatches = [];
  }

  async get(key) {
    const val = this.store.get(key);
    return val === undefined ? undefined : structuredClone(val);
  }

  async set(key, value) {
    this.store.set(key, structuredClone(value));
  }

  async setMany(entries) {
    if (entries.length > 25) {
      throw new Error(`KVS transaction limit exceeded: ${entries.length} > 25`);
    }
    const seen = new Set();
    for (const { key } of entries) {
      if (seen.has(key)) {
        throw new Error(`Duplicate key in transaction: ${key}`);
      }
      seen.add(key);
    }
    this.writeBatches.push(entries.length);
    for (const { key, value } of entries) {
      this.store.set(key, structuredClone(value));
    }
  }

  keys() {
    return Array.from(this.store.keys());
  }
}
