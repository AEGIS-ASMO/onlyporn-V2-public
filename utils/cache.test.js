const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BoundedCache } = require('./cache');

test('cache expires values after TTL', () => {
  let now = 100;
  const cache = new BoundedCache({ maxEntries: 3, ttlMs: 10, now: () => now });
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  now = 111;
  assert.equal(cache.get('a'), undefined);
});

test('cache evicts least recently used entry at capacity', () => {
  const cache = new BoundedCache({ maxEntries: 2, ttlMs: 1000 });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // makes a most-recently-used
  cache.set('c', 3);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('c'), 3);
});

test('cache supports explicit deletion and clear', () => {
  const cache = new BoundedCache();
  cache.set('a', 1);
  assert.equal(cache.delete('a'), true);
  cache.set('b', 2);
  cache.clear();
  assert.equal(cache.size, 0);
});
