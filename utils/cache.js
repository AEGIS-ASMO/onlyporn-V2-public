
'use strict';

/**
 * Estimate the memory occupied by a cached value.
 * Strings and Buffers are the main values cached by this addon.
 */
function estimateBytes(value) {
  if (typeof value === 'string') {
    return Buffer.byteLength(value, 'utf8');
  }

  if (Buffer.isBuffer(value)) {
    return value.byteLength;
  }

  try {
    const serialized = JSON.stringify(value);
    return serialized === undefined
      ? 0
      : Buffer.byteLength(serialized, 'utf8');
  } catch {
    return 0;
  }
}

/**
 * Process-local TTL + LRU cache with entry and memory limits.
 */
class BoundedCache {
  constructor({
    maxEntries = 500,
    ttlMs = 5000,
    maxBytes = Infinity,
    now = Date.now,
  } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new TypeError('maxEntries must be a positive integer');
    }

    if (typeof maxBytes !== 'number' || maxBytes <= 0) {
      throw new TypeError('maxBytes must be a positive number');
    }

    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.maxBytes = maxBytes;
    this.now = now;

    this.entries = new Map();
    this.currentBytes = 0;
  }

  get size() {
    return this.entries.size;
  }

  get(key) {
    // Remove expired entries opportunistically, without background timers.
    this.pruneExpired();

    const entry = this.entries.get(key);

    if (!entry) return undefined;

    // Reinsert to mark as most recently used.
    this.entries.delete(key);
    this.entries.set(key, entry);

    return entry.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    if (ttlMs <= 0) {
      this.delete(key);
      return value;
    }

    const sizeBytes = estimateBytes(value);

    // Replace any existing entry before checking the new value's size.
    this.delete(key);

    // Oversized responses are returned but not retained in memory.
    if (sizeBytes > this.maxBytes) {
      return value;
    }

    this.entries.set(key, {
      value,
      expiresAt: this.now() + ttlMs,
      sizeBytes,
    });

    this.currentBytes += sizeBytes;

    this.pruneExpired();

    while (
      this.entries.size > this.maxEntries ||
      this.currentBytes > this.maxBytes
    ) {
      const oldest = this.entries.keys().next();

      if (oldest.done) break;

      this.delete(oldest.value);
    }

    return value;
  }

  delete(key) {
    const entry = this.entries.get(key);

    if (!entry) return false;

    this.currentBytes = Math.max(
      0,
      this.currentBytes - entry.sizeBytes
    );

    return this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
    this.currentBytes = 0;
  }

  pruneExpired() {
    const now = this.now();

    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.delete(key);
      }
    }
  }
}

module.exports = { BoundedCache };