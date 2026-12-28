'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const manifest = require('../manifest');
const logger = require('../logger');
const { loadProvider } = require('./index');
const serveHTTP = require('../server-sdk');

test('Stremio HTTP routes dispatch manifest, catalog, metadata and stream requests', async t => {
  const provider = loadProvider('eporner');
  const originalHandlers = {
    handleCatalog: provider.handleCatalog,
    handleMeta: provider.handleMeta,
    handleStream: provider.handleStream,
  };
  const originalLoggerError = logger.error;
  const observed = {};
  const videoId = 'https://www.eporner.com/video-test/';
  const catalogMeta = {
    id: videoId,
    type: 'movie',
    name: 'Protocol test catalog item',
    poster: 'https://images.example.com/catalog.jpg',
  };
  const detailMeta = {
    id: videoId,
    type: 'movie',
    name: 'Protocol test detail item',
  };
  const stream = {
    url: 'https://cdn.example.com/protocol-test.mp4',
    name: '1080p MP4',
  };

  provider.handleCatalog = async args => {
    observed.catalog = args;
    return { metas: [catalogMeta] };
  };
  provider.handleMeta = async args => {
    observed.meta = args;
    return { meta: detailMeta };
  };
  provider.handleStream = async args => {
    observed.stream = args;
    return { streams: [stream] };
  };

  let server;
  t.after(async () => {
    provider.handleCatalog = originalHandlers.handleCatalog;
    provider.handleMeta = originalHandlers.handleMeta;
    provider.handleStream = originalHandlers.handleStream;
    logger.error = originalLoggerError;

    if (!server) return;
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });
  });

  const originalInfo = console.info;
  const originalLog = console.log;
  let addonInterface;
  let listening;
  try {
    console.info = () => {};
    addonInterface = require('../addon');
  } finally {
    console.info = originalInfo;
  }

  try {
    console.log = () => {};
    listening = await serveHTTP(addonInterface, { port: 0 });
  } finally {
    console.log = originalLog;
  }
  server = listening.server;

  const origin = new URL(listening.url).origin;
  const requestJson = async path => {
    const response = await fetch(origin + path, {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200, path + ' should return HTTP 200');
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      '*',
      path + ' should retain the Stremio CORS policy'
    );
    assert.match(
      response.headers.get('content-type') || '',
      /application\/json/i,
      path + ' should return JSON'
    );
    return response.json();
  };

  assert.deepEqual(await requestJson('/manifest.json'), manifest);

  const encodedVideoId = encodeURIComponent(videoId);
  assert.deepEqual(
    await requestJson('/catalog/movie/eporner.json'),
    { metas: [catalogMeta] }
  );
  assert.deepEqual(observed.catalog, {
    type: 'movie',
    id: 'eporner',
    extra: {},
  });

  assert.deepEqual(
    await requestJson('/catalog/movie/eporner/search=amateur%20wife.json'),
    { metas: [catalogMeta] }
  );
  assert.equal(observed.catalog.type, 'movie');
  assert.equal(observed.catalog.id, 'eporner');
  assert.equal(observed.catalog.extra.search, 'amateur wife');
  assert.deepEqual({ ...observed.catalog.extra }, { search: 'amateur wife' });

  assert.deepEqual(
    await requestJson('/meta/movie/' + encodedVideoId + '.json'),
    { meta: detailMeta }
  );
  assert.deepEqual(observed.meta, {
    type: 'movie',
    id: videoId,
    extra: {},
  });

  assert.deepEqual(
    await requestJson('/stream/movie/' + encodedVideoId + '.json'),
    { streams: [stream] }
  );
  assert.deepEqual(observed.stream, {
    type: 'movie',
    id: videoId,
    extra: {},
  });

  // The addon catches provider failures and serves protocol-compatible empty resources.
  logger.error = () => {};
  provider.handleCatalog = async () => { throw new Error('catalog fixture failure'); };
  provider.handleMeta = async () => { throw new Error('metadata fixture failure'); };
  provider.handleStream = async () => { throw new Error('stream fixture failure'); };

  assert.deepEqual(await requestJson('/catalog/movie/eporner.json'), { metas: [] });
  assert.deepEqual(
    await requestJson('/meta/movie/' + encodedVideoId + '.json'),
    { meta: {} }
  );
  assert.deepEqual(
    await requestJson('/stream/movie/' + encodedVideoId + '.json'),
    { streams: [] }
  );
});
