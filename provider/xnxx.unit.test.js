'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXnxx = require('./xnxx');

const PAGE_URL = 'https://www.xnxx.com/video-123456/sample-video/';
const MP4_PAGE_URL = 'https://www.xnxx.com/video-987654/direct-source/';
const HLS_URL = 'https://cdn.example.com/xnxx/master.m3u8';

function makePageHtml(sourceUrl) {
  return [
    '<meta property="og:title" content="XNXX Sample clip">',
    '<meta property="og:image" content="https://images.example.com/xnxx-poster.jpg">',
    '<meta name="description" content="Sample description">',
    '<meta name="keywords" content="sample, test">',
    '<script>html5player.setVideoHLS("' + sourceUrl + '");</script>',
  ].join('\n');
}

function makeMasterPlaylist() {
  return [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    'variant-1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"',
    'variant-720/index.m3u8',
  ].join('\n');
}

test('XNXX catalog parsing normalizes thumbnails and deduplicates video cards', () => {
  const provider = createXnxx();
  const html = [
    '<div class="thumb-block">',
    '<a href="/video-123456/sample-video/"><img data-src="https://images.xnxx-cdn.com/thumbs/sample.5.jpg" alt="Sample clip"></a>',
    '<div class="thumb-under"><p><a href="/video-123456/sample-video/">  Sample   clip </a></p></div>',
    '</div>',
    '<div class="thumb-block">',
    '<a href="/video-123456/sample-video/?from=related"><img data-src="https://images.xnxx-cdn.com/thumbs/sample.5.jpg"></a>',
    '</div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.xnxx.com/video-123456/sample-video');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample clip');
  assert.match(metas[0].poster, /\/thumbs169ll\/sample\.\d+\.jpg$/);
});

test('XNXX metadata parsing extracts the player source and page details', () => {
  const provider = createXnxx();
  const parsed = provider.parseVideoPage({ id: PAGE_URL, html: makePageHtml(HLS_URL) });

  assert.equal(parsed.videoPageUrl, HLS_URL);
  assert.equal(parsed.metaResponse.id, PAGE_URL);
  assert.equal(parsed.metaResponse.name, 'Sample clip');
  assert.equal(parsed.metaResponse.description, 'Sample description');
  assert.equal(parsed.metaResponse.poster, 'https://images.example.com/xnxx-poster.jpg');
  assert.deepEqual(parsed.metaResponse.genres, ['sample', 'test']);
});

test('XNXX builds search, category and page URLs consistently', () => {
  const provider = createXnxx();

  assert.equal(provider.handleSearch({ extra: { search: 'sample video' } }), 'https://www.xnxx.com/search/sample+video/');
  assert.equal(provider.handleGenre({ extra: { genre: 'hits' } }), 'https://www.xnxx.com/hits');
  assert.equal(provider.handleGenre({ extra: { genre: 'amateur' } }), 'https://www.xnxx.com/search/amateur/');
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/search/sample+video/', { extra: { skip: 48, search: 'sample video' } }),
    'https://www.xnxx.com/search/sample+video/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/hits', { extra: { skip: 48 } }),
    'https://www.xnxx.com/hits/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/todays-selection', { extra: { skip: 48 } }),
    'https://www.xnxx.com/todays-selection/1'
  );
});

test('XNXX expands HLS variants and orders streams by actual playlist resolution', async () => {
  const provider = createXnxx();
  const playlist = makeMasterPlaylist();
  const pageHtml = makePageHtml(HLS_URL);

  provider.fetchHtml = async url => {
    if (url === PAGE_URL) return pageHtml;
    if (url === HLS_URL) return playlist;
    return '';
  };

  const result = await provider.processStreams({ id: PAGE_URL });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.deepEqual(result.streams.map(stream => stream.name), ['XNXX 1080p', 'XNXX 720p']);
  assert.deepEqual(result.streams.map(stream => stream.url), [
    'https://cdn.example.com/xnxx/variant-1080/index.m3u8',
    'https://cdn.example.com/xnxx/variant-720/index.m3u8',
  ]);
});

test('XNXX preserves direct MP4 fallback without guessing a resolution', async () => {
  const provider = createXnxx();
  const mp4Url = 'https://cdn.example.com/xnxx/video.mp4?token=sample';
  const pageHtml = [
    '<meta property="og:title" content="XNXX Direct source">',
    '<script>html5player.setVideoUrlHigh("' + mp4Url + '");</script>',
  ].join('\n');

  provider.fetchHtml = async url => url === MP4_PAGE_URL ? pageHtml : '';
  const result = await provider.processStreams({ id: MP4_PAGE_URL });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, mp4Url);
  assert.equal(result.streams[0].name, 'XNXX unknown');
  assert.equal(result.streams[0].quality, 'unknown');
});
