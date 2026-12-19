'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createTube8 = require('./tube8');

const provider = createTube8();

test('Tube8 normalizes valid video pages and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/porn-video/318448501/'),
    'https://www.tube8.es/porn-video/318448501/'
  );
  assert.equal(
    provider.normalizePageUrl('https://www.tube8.com/porn-video/318448501/'),
    'https://www.tube8.es/porn-video/318448501/'
  );
  assert.equal(
    provider.normalizePageUrl('https://example.com/porn-video/318448501/'),
    null
  );
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
  assert.equal(provider.activate('tube8'), true);
});

test('Tube8 builds recommended, search, category and sort routes', () => {
  assert.equal(provider.limit, 36);
  assert.equal(provider.getInitialUrl(), 'https://www.tube8.es/suggestions.html');
  assert.equal(
    provider.handleSearch({ extra: { search: 'amateur' } }),
    'https://www.tube8.es/searches.html?q=amateur'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Double Penetration' } }),
    'https://www.tube8.es/cat/doublepenetration/'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Newest' } }),
    'https://www.tube8.es/newest.html'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Top Rated' } }),
    'https://www.tube8.es/top.html'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Viewed' } }),
    'https://www.tube8.es/mostviewed.html'
  );
});

test('Tube8 extracts only unique thumbnail anchors from the main listing', () => {
  const html = [
    '<div class="video_listing full-row-thumbs topRightPlace">',
    ' <div class="video-box pc js_video-box">',
    '  <a class="video-box-image" data-testid="plw_video_thumbnail_link" href="/porn-video/318782461/" title="Am I your type? Text me 😊">',
    '   <img data-src="https://pix-cdn77.t8cdn.com/thumbs/sample.jpg" alt="Am I your type? Text me 😊">',
    '  </a>',
    '  <div class="thumb-info-wrapper"><a class="video-title-text" href="/porn-video/318782461/">Title duplicate</a></div>',
    ' </div>',
    ' <div class="video-box"><a href="/porn-video/318782391/"><img alt="Missing test id"></a></div>',
    '</div>',
    '<div class="sidebar"><a data-testid="plw_video_thumbnail_link" href="/porn-video/999999999/"><img alt="Sidebar item"></a></div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html, 'https://www.tube8.es/newest.html');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.tube8.es/porn-video/318782461/');
  assert.equal(metas[0].name, 'Am I your type? Text me 😊');
  assert.equal(metas[0].poster, 'https://pix-cdn77.t8cdn.com/thumbs/sample.jpg');
});

test('Tube8 extracts search-template article cards with title links', () => {
  const html = [
    '<div class="search-results">',
    ' <article class="video-box pc js_video-box">',
    '  <a class="tm_video_link" href="/porn-video/318782461/">',
    '   <img data-poster="https://pix-cdn77.t8cdn.com/thumbs/search.jpg" alt="Search result title">',
    '  </a>',
    '  <a class="video-title-text" href="/porn-video/318782461/">Search result title</a>',
    ' </article>',
    '</div>',
  ].join('\\n');

  const metas = provider.getCatalogMetas(html, 'https://www.tube8.es/searches.html?q=wife');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.tube8.es/porn-video/318782461/');
  assert.equal(metas[0].name, 'Search result title');
  assert.equal(metas[0].poster, 'https://pix-cdn77.t8cdn.com/thumbs/search.jpg');
});

test('Tube8 parses Open Graph metadata and tags', () => {
  const id = 'https://www.tube8.es/porn-video/318448501/';
  const parsed = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="Sample Tube8 Video | Tube8">',
      '<meta property="og:image" content="https://pix-cdn77.t8cdn.com/poster.jpg">',
      '<meta property="og:description" content="A test description">',
      '<meta name="keywords" content="amateur, sample tag">',
    ].join('\n'),
  });

  assert.equal(parsed.id, id);
  assert.equal(parsed.name, 'Sample Tube8 Video');
  assert.equal(parsed.poster, 'https://pix-cdn77.t8cdn.com/poster.jpg');
  assert.deepEqual(parsed.genres, ['amateur', 'sample tag']);
});

test('Tube8 discovers HLS and MP4 endpoints from either media definition property', () => {
  const html = [
    'playerConfig = {',
    '"mediaDefinition": [{"format":"hls","videoUrl":"\\/media\\/hls\\/?s=test-hls","remote":true}],',
    '"mediaDefinitions": [',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=test-mp4","remote":true},',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=local","remote":false}',
    ']}',
  ].join('\n');
  const endpoints = provider.extractMediaEndpoints(html, 'https://www.tube8.es/porn-video/318448501/');
  assert.equal(endpoints.hls, 'https://www.tube8.es/media/hls/?s=test-hls');
  assert.equal(endpoints.mp4, 'https://www.tube8.es/media/mp4/?s=test-mp4');
});

test('Tube8 accepts only t8cdn HLS and MP4 variants in quality order', () => {
  const hls = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/720P_master.mp4/master.m3u8' },
    { quality: '1080', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/1080P_master.mp4/master.m3u8' },
    { quality: '480', videoUrl: 'https://outside.example/hls/480P_master.m3u8' },
  ], 'hls');
  const mp4 = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/720P_video.mp4' },
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/1080P_video.mp4' },
    { quality: '480', videoUrl: 'https://outside.example/videos/480P_video.mp4' },
  ], 'mp4');

  assert.deepEqual(hls.map(item => item.height), [1080, 720]);
  assert.deepEqual(mp4.map(item => item.height), [1080, 720]);
});

test('Tube8 preserves HLS and MP4 quality alternatives with playback headers', async () => {
  const testProvider = createTube8();
  const pageUrl = 'https://www.tube8.es/porn-video/318448501/';
  const pageHtml = [
    'playerConfig = {',
    '"mediaDefinitions": [',
    '{"format":"hls","videoUrl":"\\/media\\/hls\\/?s=test-hls","remote":true},',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=test-mp4","remote":true}',
    ']}',
  ].join('\n');
  const hlsSources = [
    { quality: '1080', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/1080P_master.mp4/master.m3u8' },
    { quality: '720', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/720P_master.mp4/master.m3u8' },
  ];
  const mp4Sources = [
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/1080P_video.mp4' },
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/720P_video.mp4' },
  ];

  testProvider.fetchHtml = async url => {
    if (url === pageUrl) return pageHtml;
    const match = url.match(/\/(1080|720)P_/);
    return match ? '#EXTM3U\n#TEST-HEIGHT:' + match[1] + '\n' : '';
  };
  testProvider.fetchJson = async (url, options) => {
    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.tube8.es');
    return new URL(url).pathname === '/media/hls/' ? hlsSources : mp4Sources;
  };
  testProvider.parseM3u8 = content => {
    const height = Number(content.match(/#TEST-HEIGHT:(\d+)/)?.[1]);
    return height ? [{
      type: 'movie',
      url: 'index-v1-a1.m3u8',
      name: height + 'p',
      height,
      resolution: height + 'p',
      bandwidth: height * 1000,
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(result.streams.map(item => item.height), [1080, 1080, 720, 720]);
  assert.match(result.streams[0].name, /Tube8.*HLS.*1080p/);
  assert.match(result.streams[1].name, /Tube8.*MP4.*1080p/);
  assert.ok(result.streams.every(item =>
    item.behaviorHints.proxyHeaders.request.Referer === pageUrl &&
    item.behaviorHints.proxyHeaders.request.Origin === 'https://www.tube8.es'
  ));
});

test('Tube8 accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/manifest-1080p.mpd' },
    { quality: '720', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/video-720p.webm' },
    { quality: '480', videoUrl: 'https://ev-ph.t8cdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});
