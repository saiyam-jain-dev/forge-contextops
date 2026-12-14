import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, chunkOperations } from '../src/core/rateLimiter.js';

test('RateLimiter retries on 429 using Retry-After header and succeeds', async () => {
  const sleeps = [];
  let calls = 0;
  const limiter = new RateLimiter({
    capacity: 5,
    refillPerSecond: 100,
    maxRetries: 2,
    sleep: async (ms) => {
      sleeps.push(ms);
    }
  });

  const res = await limiter.execute(async () => {
    calls += 1;
    if (calls === 1) {
      return {
        status: 429,
        headers: { get: (h) => (h === 'retry-after' ? '0.2' : null) }
      };
    }
    return { status: 200, ok: true };
  });

  assert.equal(calls, 2);
  assert.equal(res.status, 200);
  assert.equal(sleeps[0], 200);
});

test('RateLimiter stops after maxRetries on persistent 503', async () => {
  let calls = 0;
  const limiter = new RateLimiter({
    capacity: 10,
    refillPerSecond: 100,
    maxRetries: 2,
    baseDelayMs: 5,
    sleep: async () => {}
  });

  const res = await limiter.execute(async () => {
    calls += 1;
    return { status: 503, headers: {} };
  });

  assert.equal(calls, 3);
  assert.equal(res.status, 503);
});

test('chunkOperations caps batch size at 25 for Forge KVS transactions', () => {
  const items = Array.from({ length: 53 }, (_, i) => ({ key: `k-${i}`, value: i }));
  const chunks = chunkOperations(items, 20);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 20);
  assert.equal(chunks[1].length, 20);
  assert.equal(chunks[2].length, 13);

  const clamped = chunkOperations(items, 99);
  assert.equal(clamped[0].length, 25);
});
