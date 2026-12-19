'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');
const createXhamster = require('./xhamster');
const createXvideos = require('./xvideos');
const createXnxx = require('./xnxx');
const createTnaflix = require('./tnaflix');
const createRedtube = require('./redtube');
const createYouporn = require('./youporn');
const createTube8 = require('./tube8');
const createPornhub = require('./pornhub');
const createUpornia = require('./upornia');

function sourcePageFromUrl(value) {
  const url = new URL(value);

  if (url.searchParams.has('page')) {
    return Number(url.searchParams.get('page')) || 1;
  }

  if (url.searchParams.has('p')) {
    return (Number(url.searchParams.get('p')) || 0) + 1;
  }

  const packed = url.searchParams.get('params') || url.pathname;
  const packedPage = packed.match(/\.\.(\d+)\.all/);
  if (packedPage) return Number(packedPage[1]) || 1;

  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments.at(-1);
  if (!/^\d+$/.test(last || '')) return 1;

  if (['new', 'todays-selection'].includes(segments.at(-2))) {
    return Number(last) + 1;
  }

  return Number(last) || 1;
}

const htmlProviders = [
  ['Eporner', createEporner, 'eporner', null],
  ['XHamster', createXhamster, 'xhamster', null],
  ['XVideos', createXvideos, 'xvideos', null],
  ['XNXX', createXnxx, 'xnxx', null],
  ['TNAFlix', createTnaflix, 'tnaflix', null],
  ['RedTube category', createRedtube, 'redtube', { genre: 'Amateur' }],
  ['YouPorn', createYouporn, 'youporn', null],
  ['Tube8', createTube8, 'tube8', null],
  ['Pornhub', createPornhub, 'pornhub', null],
];

for (const [label, createProvider, catalogId, extra] of htmlProviders) {
  test(label + ' returns the requested 100-item catalog window', async () => {
    const provider = createProvider();

    provider.getCatalogMetas = html => JSON.parse(html);
    provider.fetchHtml = async url => {
      const page = sourcePageFromUrl(url);
      const start = (page - 1) * provider.limit;
      return JSON.stringify(Array.from(
        { length: provider.limit },
        (_, index) => ({
          id: 'https://catalog.example/' + catalogId + '/' + (start + index),
          name: 'Video ' + (start + index),
        })
      ));
    };

    const result = await provider.handleCatalog({
      id: catalogId,
      type: 'movie',
      extra: { ...(extra || {}), skip: 100 },
    });

    assert.equal(result.metas.length, 100);
    assert.equal(result.metas[0].name, 'Video 100');
    assert.equal(result.metas[99].name, 'Video 199');
  });
}

test('Upornia returns the requested 100-item API window without fetching earlier pages', async () => {
  const provider = createUpornia();
  const requestedPages = [];

  provider.fetchJson = async url => {
    const page = sourcePageFromUrl(url);
    requestedPages.push(page);
    const start = (page - 1) * provider.limit;
    return {
      total_count: 1000,
      videos: Array.from({ length: provider.limit }, (_, index) => ({
        video_id: String(6300000 + start + index),
        dir: 'video-' + (start + index),
        title: 'Video ' + (start + index),
      })),
    };
  };

  const result = await provider.handleCatalog({
    id: 'upornia',
    type: 'movie',
    extra: { sort: 'Newest', skip: 100 },
  });

  assert.equal(result.metas.length, 100);
  assert.equal(result.metas[0].name, 'Video 100');
  assert.equal(result.metas[99].name, 'Video 199');
  assert.deepEqual(requestedPages, [3, 4, 5, 6]);
});
