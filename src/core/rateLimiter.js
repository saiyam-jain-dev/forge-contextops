/**
 * Token-bucket rate limiter paired with Retry-After aware exponential backoff.
 */
export class RateLimiter {
  constructor({
    capacity = 20,
    refillPerSecond = 10,
    maxRetries = 3,
    baseDelayMs = 150,
    maxDelayMs = 3000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now()
  } = {}) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.refillPerSecond = refillPerSecond;
    this.maxRetries = maxRetries;
    this.baseDelayMs = baseDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.sleep = sleep;
    this.now = now;
    this.lastRefillAt = now();
  }

  refill() {
    const current = this.now();
    const elapsedSec = Math.max(0, (current - this.lastRefillAt) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsedSec * this.refillPerSecond);
      this.lastRefillAt = current;
    }
  }

  async acquire(cost = 1) {
    while (true) {
      this.refill();
      if (this.tokens >= cost) {
        this.tokens -= cost;
        return;
      }
      const deficit = cost - this.tokens;
      const waitMs = Math.max(10, Math.ceil((deficit / this.refillPerSecond) * 1000));
      await this.sleep(waitMs);
    }
  }

  computeBackoffMs(attempt, retryAfterHeader) {
    if (retryAfterHeader !== undefined && retryAfterHeader !== null) {
      const numeric = Number(retryAfterHeader);
      if (Number.isFinite(numeric) && numeric >= 0) {
        return Math.min(this.maxDelayMs, Math.max(10, numeric * 1000));
      }
    }
    const exp = this.baseDelayMs * (2 ** attempt);
    const deterministicJitter = ((attempt + 1) * 37) % 75;
    return Math.min(this.maxDelayMs, exp + deterministicJitter);
  }

  async execute(fn) {
    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.acquire(1);
      try {
        const result = await fn();
        if (result && typeof result.status === 'number' && (result.status === 429 || result.status === 503)) {
          if (attempt === this.maxRetries) {
            return result;
          }
          const retryAfter = typeof result.headers?.get === 'function'
            ? result.headers.get('retry-after')
            : result.headers?.['retry-after'];
          await this.sleep(this.computeBackoffMs(attempt, retryAfter));
          continue;
        }
        return result;
      } catch (err) {
        lastError = err;
        const status = err?.status || err?.statusCode;
        const retryable = status === 429 || status === 503 || err?.retryable === true;
        if (!retryable || attempt === this.maxRetries) {
          throw err;
        }
        await this.sleep(this.computeBackoffMs(attempt, err?.retryAfter));
      }
    }
    throw lastError;
  }
}

/**
 * Split an array of storage operations into Forge KVS safe chunks (max 25 ops/tx).
 */
export function chunkOperations(items, maxPerChunk = 20) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const size = Math.max(1, Math.min(25, maxPerChunk));
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
