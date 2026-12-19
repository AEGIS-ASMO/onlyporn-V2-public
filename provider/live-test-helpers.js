'use strict';

const assert = require('node:assert/strict');
const Provider = require('./provider');

function assertPlayableStreams(streams, providerName) {
  assert.ok(Array.isArray(streams), providerName + ': stream response must be an array');
  assert.ok(streams.length > 0, providerName + ': no playable streams returned');

  streams.forEach((stream, index) => {
    const label = providerName + ': stream ' + (index + 1);
    assert.ok(stream && typeof stream === 'object', label + ' is invalid');
    assert.equal(stream.type, Provider.TYPE, label + ' has an unexpected type');
    assert.ok(typeof stream.name === 'string' && stream.name.trim(), label + ' has no display name');
    assert.ok(typeof stream.url === 'string' && stream.url.trim(), label + ' has no URL');

    const url = new URL(stream.url);
    assert.ok(['http:', 'https:'].includes(url.protocol), label + ' uses an unsupported URL protocol');
  });
}

module.exports = { assertPlayableStreams };
