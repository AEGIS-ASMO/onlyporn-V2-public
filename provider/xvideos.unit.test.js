'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXvideos = require('./xvideos');

const PAGE_URL = 'https://www.xvideos.com/video123456/sample-video/';
const MP4_PAGE_URL = 'https://www.xvideos.com/video987654/direct-source/';
const HLS_URL = 'https://cdn.example.com/xvideos/master.m3u8';

function makePageHtml(sourceUrl) {
  return [
    '<meta property="og:title" content="XVideos Video Sample clip">',
    '<meta property="og:image" content="https://images.example.com/xvideos-poster.jpg">',
    '<meta name="description" content="Sample description">',
    '<meta name="keywords" content="sample, test">',
    '<div class="video-tags"><a href="/tags/sample/">Sample tag</a></div>',
    '<script>html5player.setVideoHLS("' + sourceUrl + '");</script>',
  ].join('\n');
}

function makeMasterPlaylist() {
  return [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    'variant-1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"',
    'variant-720/index.m3u8',
  ].join('\n');
}

test('XVideos catalog parsing normalizes cards and removes duplicate video IDs', () => {
  const provider = createXvideos();
  const html = [
    '<div class="thumb-block">',
    '<a href="/video123456/sample-video/" title="XVideos Video Sample clip">',
    '<img data-thumb_url="//thumbs1.xvideos-cdn.com/thumbs/sample_xv_123_t.jpg" alt="Sample clip">',
    '</a>',
    '<div class="thumb-under"><p><a href="/video123456/sample-video/">Sample clip</a></p></div>',
    '</div>',
    '<div class="thumb-block">',
    '<a href="/video123456/sample-video/?from=related" title="Duplicate">',
    '<img data-thumb_url="//thumbs2.xvideos-cdn.com/thumbs/sample_xv_123_t.jpg" alt="Duplicate">',
    '</a>',
    '</div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.xvideos.com/video123456/sample-video');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample clip');
  assert.equal(metas[0].poster, 'https://thumb-cdn77.xvideos-cdn.com/thumbs/sample_xv_123_t.jpg');
});

test('XVideos metadata parsing extracts the player source and page details', () => {
  const provider = createXvideos();
  const parsed = provider.parseVideoPage({ id: PAGE_URL, html: makePageHtml(HLS_URL) });

  assert.equal(parsed.videoPageUrl, HLS_URL);
  assert.equal(parsed.metaResponse.id, PAGE_URL);
  assert.equal(parsed.metaResponse.name, 'Sample clip');
  assert.equal(parsed.metaResponse.description, 'Sample description');
  assert.equal(parsed.metaResponse.poster, 'https://images.example.com/xvideos-poster.jpg');
  assert.deepEqual(parsed.metaResponse.genres, ['sample', 'test']);
  assert.equal(parsed.metaResponse.links[0].name, 'Sample tag');
});

test('XVideos builds search, genre and page URLs consistently', () => {
  const provider = createXvideos();

  assert.equal(provider.handleSearch({ extra: { search: 'sample video' } }), 'https://www.xvideos.com/?k=sample%20video');
  assert.equal(provider.handleGenre({ extra: { genre: 'amateur' } }), 'https://www.xvideos.com/?k=amateur');
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=sample', { extra: { skip: 48 } }),
    'https://www.xvideos.com/?k=sample&p=1'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/', { extra: { skip: 48 } }),
    'https://www.xvideos.com/new/1'
  );
});

test('XVideos expands HLS variants and orders streams by actual playlist resolution', async () => {
  const provider = createXvideos();
  const playlist = makeMasterPlaylist();
  const pageHtml = makePageHtml(HLS_URL);

  provider.fetchHtml = async url => {
    if (url === PAGE_URL) return pageHtml;
    if (url === HLS_URL) return playlist;
    return '';
  };

  const result = await provider.processStreams({ id: PAGE_URL });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.deepEqual(result.streams.map(stream => stream.name), ['XVIDEOS · HLS · 1080p', 'XVIDEOS · HLS · 720p']);
  assert.deepEqual(result.streams.map(stream => stream.url), [
    'https://cdn.example.com/xvideos/variant-1080/index.m3u8',
    'https://cdn.example.com/xvideos/variant-720/index.m3u8',
  ]);
});

test('XVideos preserves direct MP4 fallback without inventing an unknown resolution', async () => {
  const provider = createXvideos();
  const mp4Url = 'https://cdn.example.com/xvideos/video.mp4?token=sample';
  const pageHtml = [
    '<meta property="og:title" content="XVideos Video Direct source">',
    '<script>html5player.setVideoUrlHigh("' + mp4Url + '");</script>',
  ].join('\n');

  provider.fetchHtml = async url => url === MP4_PAGE_URL ? pageHtml : '';
  const result = await provider.processStreams({ id: MP4_PAGE_URL });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, mp4Url);
  assert.equal(result.streams[0].name, 'XVIDEOS · MP4 · High');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
  assert.equal(result.streams[0].quality, undefined);
});

test('XVideos collects HLS, high and low player source alternatives', () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  const parsed = testProvider.parseVideoPage({ id: pageUrl, html });
  assert.deepEqual(
    parsed.videoSources.map(source => [source.format, source.height]),
    [['hls', undefined], ['mp4', 1080], ['mp4', 480]]
  );
});

test('XVideos returns HLS and MP4 alternatives in quality-first order', async () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  testProvider.fetchHtml = async () => html;
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) {
      return { streams: [{ type: 'movie', url: 'https://cdn.example.com/hls-720.m3u8', name: '720p', height: 720 }] };
    }
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720, 480]);
  assert.match(result.streams[0].name, /XVIDEOS.*MP4.*1080p/);
  assert.match(result.streams[1].name, /XVIDEOS.*HLS.*720p/);
});

test('XVideos keeps MP4 alternatives when HLS playlist inspection fails', async () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  testProvider.fetchHtml = async () => [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) throw new Error('HLS playlist unavailable');
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(
    result.streams.filter(stream => /MP4/.test(stream.name)).map(stream => stream.height),
    [1080, 480]
  );
  assert.ok(result.streams.some(stream => /HLS/.test(stream.name)));
});
