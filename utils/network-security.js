
'use strict';

const dns = require('node:dns');
const net = require('node:net');

// IPv4 ranges that must never be contacted by the addon.
const blockedIPv4 = new net.BlockList();

const blockedIPv4Ranges = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

for (const [subnet, prefix] of blockedIPv4Ranges) {
  blockedIPv4.addSubnet(subnet, prefix, 'ipv4');
}

// Only globally routable IPv6 unicast addresses are permitted.
const publicIPv6 = new net.BlockList();
publicIPv6.addSubnet('2000::', 3, 'ipv6');

const blockedIPv6 = new net.BlockList();

const blockedIPv6Ranges = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

for (const [subnet, prefix] of blockedIPv6Ranges) {
  blockedIPv6.addSubnet(subnet, prefix, 'ipv6');
}

function isPublicAddress(address) {
  const family = net.isIP(address);

  if (family === 4) {
    return !blockedIPv4.check(address, 'ipv4');
  }

  if (family === 6) {
    return (
      publicIPv6.check(address, 'ipv6') &&
      !blockedIPv6.check(address, 'ipv6')
    );
  }

  return false;
}

function blockedError(hostname) {
  const error = new Error(
    `Connection blocked for non-public destination: ${hostname}`
  );

  error.code = 'EACCES';

  return error;
}

/**
 * DNS lookup that rejects non-public destinations.
 * Also works for redirects because the lookup option is
 * retained by the underlying HTTP redirect handler.
 */
function safeLookup(hostname, options, callback) {
  const lookupOptions =
    typeof options === 'number'
      ? { family: options }
      : (options || {});

  const requestedFamily =
    lookupOptions.family === 'IPv4'
      ? 4
      : lookupOptions.family === 'IPv6'
        ? 6
        : (lookupOptions.family || 0);

  dns.lookup(
    hostname,
    {
      all: true,
      family: 0,
      hints: lookupOptions.hints,
      order: 'verbatim',
    },
    (error, addresses) => {
      if (error) {
        return callback(error);
      }

      const candidates = requestedFamily
        ? addresses.filter(item => item.family === requestedFamily)
        : addresses;

      if (!candidates.length) {
        return callback(blockedError(hostname));
      }

      // Reject the destination if any address available for
      // the requested family is non-public.
      if (candidates.some(item => !isPublicAddress(item.address))) {
        return callback(blockedError(hostname));
      }

      if (lookupOptions.all) {
        return callback(null, candidates);
      }

      const selected = candidates[0];

      return callback(
        null,
        selected.address,
        selected.family
      );
    }
  );
}

/**
 * Synchronous validation performed before following redirects.
 */
function validateRedirectOptions(options = {}) {
  const protocol = String(options.protocol || '').toLowerCase();

  if (!['http:', 'https:'].includes(protocol)) {
    throw new Error('Blocked redirect using unsupported protocol');
  }

  if (options.auth) {
    throw new Error('Blocked redirect containing URL credentials');
  }

  let hostname = options.hostname;

  if (!hostname && options.host) {
    try {
      hostname = new URL(
        `${protocol}//${options.host}`
      ).hostname;
    } catch {
      throw new Error('Blocked redirect with invalid hostname');
    }
  }

  hostname = String(hostname || '')
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();

  if (!hostname) {
    throw new Error('Blocked redirect with missing hostname');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Blocked redirect to local hostname');
  }

  // Check literal IP addresses immediately.
  if (net.isIP(hostname) && !isPublicAddress(hostname)) {
    throw blockedError(hostname);
  }
}

module.exports = {
  isPublicAddress,
  safeLookup,
  validateRedirectOptions,
};
