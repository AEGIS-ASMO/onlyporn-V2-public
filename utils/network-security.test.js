
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns');

const {
  isPublicAddress,
  safeLookup,
  validateRedirectOptions,
} = require('./network-security');

test('blocks private and reserved IPv4 addresses', () => {
  const blocked = [
    '0.0.0.1',
    '10.0.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '224.0.0.1',
  ];

  for (const address of blocked) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test('allows public IPv4 addresses', () => {
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('1.1.1.1'), true);
});

test('blocks private and reserved IPv6 addresses', () => {
  const blocked = [
    '::1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '2002::1',
  ];

  for (const address of blocked) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test('allows globally routable IPv6 addresses', () => {
  assert.equal(
    isPublicAddress('2606:4700:4700::1111'),
    true
  );
});

test('rejects redirects using unsupported protocols', () => {
  assert.throws(
    () => validateRedirectOptions({
      protocol: 'file:',
      hostname: 'example.com',
    })
  );
});

test('rejects redirects to local destinations', () => {
  assert.throws(
    () => validateRedirectOptions({
      protocol: 'http:',
      hostname: 'localhost',
    })
  );

  assert.throws(
    () => validateRedirectOptions({
      protocol: 'http:',
      hostname: '127.0.0.1',
    })
  );

  assert.throws(
    () => validateRedirectOptions({
      protocol: 'http:',
      hostname: '169.254.169.254',
    })
  );
});

test('rejects redirects containing URL credentials', () => {
  assert.throws(
    () => validateRedirectOptions({
      protocol: 'https:',
      hostname: 'example.com',
      auth: 'user:password',
    })
  );
});

test('allows redirects to public HTTPS hosts', () => {
  assert.doesNotThrow(
    () => validateRedirectOptions({
      protocol: 'https:',
      hostname: 'cdn.example.com',
    })
  );
});

test('safeLookup rejects loopback destinations', async () => {
  await assert.rejects(
    new Promise((resolve, reject) => {
      safeLookup('127.0.0.1', {}, (error, address, family) => {
        if (error) return reject(error);
        resolve({ address, family });
      });
    }),
    { code: 'EACCES' }
  );
});

test('safeLookup accepts public IPv4 destinations', async () => {
  const result = await new Promise((resolve, reject) => {
    safeLookup('8.8.8.8', {}, (error, address, family) => {
      if (error) return reject(error);
      resolve({ address, family });
    });
  });

  assert.equal(result.address, '8.8.8.8');
  assert.equal(result.family, 4);
});

test('safeLookup rejects a hostname when DNS returns both public and private addresses', async () => {
  const originalLookup = dns.lookup;

  dns.lookup = (_hostname, _options, callback) => {
    callback(null, [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
  };

  try {
    await assert.rejects(
      new Promise((resolve, reject) => {
        safeLookup('mixed-answer.example', { all: true }, (error, addresses) => {
          if (error) return reject(error);
          resolve(addresses);
        });
      }),
      { code: 'EACCES' }
    );
  } finally {
    dns.lookup = originalLookup;
  }
});
