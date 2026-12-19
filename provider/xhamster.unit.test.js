const { test } = require('node:test');
const assert = require('node:assert/strict');

const createXhamster = require('./xhamster');
const Provider = require('./provider');
const { catalogs } = require('../catalog');
const catalog = require('../catalog/xhamster.json');

const provider = createXhamster();
const expectedCategories = [
  "18 Year Old",
  "69",
  "Amateur",
  "American",
  "Anal",
  "Asian",
  "ASMR",
  "Ass to Mouth",
  "Babe",
  "Babysitter",
  "BBW",
  "Big Ass",
  "Big Cock",
  "Big Tits",
  "Blonde",
  "Blowjob",
  "Brunette",
  "Bukkake",
  "Cheating",
  "Close-up",
  "Compilation",
  "Cosplay",
  "Cougar",
  "Cowgirl",
  "Creampie",
  "Cuckold",
  "Cum in Mouth",
  "Cum Swallowing",
  "Cumshot",
  "Deep Throat",
  "Erotica",
  "European",
  "Extreme Insertion",
  "Face Fuck",
  "Funny",
  "Game",
  "Gaping",
  "Girlfriend",
  "Hentai",
  "Housewife",
  "Interracial",
  "JAV",
  "Latina",
  "Massage",
  "MILF",
  "Mom",
  "Old & Young",
  "Parody",
  "PAWG",
  "POV",
  "Pregnant",
  "Redhead",
  "Rimjob",
  "Role Play",
  "School Uniform",
  "Squirting",
  "Student",
  "Taboo",
  "Teacher",
  "Teen",
  "Threesome",
  "Uncensored",
  "Uniform",
  "Wife",
  "Yoga"
];
const expectedPinned = ["60FPS","Best (Daily)","Best (Weekly)","Best (Monthly)","Trending"];

test('XHamster is exposed as one catalog with only the selected categories', () => {
  const xhamsterCatalogs = catalogs.filter(item => item.id.startsWith('xhamster'));

  assert.equal(xhamsterCatalogs.length, 1);
  assert.equal(xhamsterCatalogs[0].id, 'xhamster');
  assert.equal(xhamsterCatalogs[0].name, 'OnlyPorn: Xhamster');

  const genre = catalog.extra.find(item => item.name === 'genre');
  assert.deepEqual(genre.options, [...expectedPinned, ...expectedCategories]);
  assert.deepEqual(genre.options.slice(0, expectedPinned.length), expectedPinned);
});

test('XHamster uses Newest for the homepage and category routes', () => {
  assert.equal(
    provider.getInitialUrl('xhamster'),
    'https://xhamster.com/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: {} }),
    'https://xhamster.com/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Amateur' } }),
    'https://xhamster.com/categories/amateur/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Close-up' } }),
    'https://xhamster.com/categories/close-up/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Old & Young' } }),
    'https://xhamster.com/categories/old-young/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Big Ass' } }),
    'https://xhamster.com/categories/big-ass/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: '60FPS' } }),
    'https://xhamster.com/4k/newest?fps=60'
  );

  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/newest?fps=60',
      { extra: { skip: 40 } }
    ),
    'https://xhamster.com/4k/2?fps=60'
  );
  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/2?fps=60',
      { extra: { skip: 80 } }
    ),
    'https://xhamster.com/4k/3?fps=60'
  );
  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/2?fps=60',
      { extra: { skip: 0 } }
    ),
    'https://xhamster.com/4k/newest?fps=60'
  );
});

test('XHamster maps Best feeds under the 4K path and exposes Trending', () => {
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Daily)' } }),
    'https://xhamster.com/4k/best/daily'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Weekly)' } }),
    'https://xhamster.com/4k/best/weekly'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Monthly)' } }),
    'https://xhamster.com/4k/best/monthly'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Trending' } }),
    'https://xhamster.com/4k'
  );
});

test('XHamster keeps the 60FPS filter and existing search route', () => {
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: '60FPS' } }),
    'https://xhamster.com/4k/newest?fps=60'
  );
  assert.equal(
    provider.handleSearch({ extra: { search: 'two words' } }),
    'https://xhamster.com/search/two%20words/'
  );
});

test('XHamster parses the embedded player source and video metadata', () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const streamUrl = 'https://cdn.example.com/xhamster/master.m3u8';
  const payload = {
    videoEntity: { title: 'Sample XHamster video' },
    videoModel: {
      description: 'Sample description',
      thumbURL: 'https://images.example.com/xhamster-poster.jpg',
    },
    xplayerSettings: {
      sources: { hls: { h264: { url: streamUrl } } },
    },
  };

  const parsed = testProvider.parseVideoPage({
    id: pageUrl,
    html: 'window.initials = ' + JSON.stringify(payload) + ';',
  });

  assert.equal(parsed.id, pageUrl);
  assert.equal(parsed.name, 'Sample XHamster video');
  assert.equal(parsed.description, 'Sample description');
  assert.equal(parsed.poster, 'https://images.example.com/xhamster-poster.jpg');
  assert.equal(parsed.videoPageUrl, streamUrl);
});

test('XHamster collects all advertised HLS, DASH and MP4 source variants', () => {
  const testProvider = createXhamster();
  const sources = testProvider.extractMediaSources({
    xplayerSettings: {
      sources: {
        hls: {
          h264: { url: 'https://cdn.example.com/master.m3u8', codec: 'h264' },
        },
        dash: {
          h265: { url: 'https://cdn.example.com/manifest.mpd', height: 1080 },
        },
        mp4: {
          high: { url: 'https://cdn.example.com/video-1080p.mp4' },
          low: { url: 'https://cdn.example.com/video-480p.mp4' },
        },
      },
    },
  });

  assert.deepEqual(
    sources.map(source => source.format),
    ['hls', 'dash', 'mp4', 'mp4']
  );
  assert.deepEqual(
    sources.map(source => source.height),
    [undefined, 1080, 1080, 480]
  );
});

test('XHamster expands HLS and retains MP4/DASH fallbacks with playback headers', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    xplayerSettings: {
      sources: {
        hls: { h264: { url: 'https://cdn.example.com/master.m3u8' } },
        dash: { auto: { url: 'https://cdn.example.com/manifest.mpd', height: 1080 } },
        mp4: { high: { url: 'https://cdn.example.com/video-720p.mp4' } },
      },
    },
  };

  testProvider.fetchHtml = async url => {
    assert.equal(url, pageUrl);
    return 'window.initials = ' + JSON.stringify(payload) + ';';
  };
  testProvider.getStreams = async () => ({
    streams: [{
      type: 'movie',
      url: 'https://cdn.example.com/hls-1080.m3u8',
      name: '1080p',
      height: 1080,
      resolution: '1080p',
      behaviorHints: { notWebReady: true },
    }],
  });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [1080, 1080, 720]
  );
  assert.match(result.streams[0].name, /XHamster.*HLS.*1080p/);
  assert.ok(result.streams.every(stream =>
    stream.behaviorHints.notWebReady === true &&
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/' &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://xhamster.com'
  ));
});

test('XHamster stream transformation resolves URLs and preserves playback headers', () => {
  const testProvider = createXhamster();
  const stream = testProvider.transformStream(
    'https://cdn.example.com/xhamster/master.m3u8',
    {
      type: 'movie',
      url: '../720/index.m3u8',
      name: '720p',
      behaviorHints: {
        notWebReady: true,
        proxyHeaders: { request: { 'X-Test-Header': 'preserved' } },
      },
    }
  );

  assert.equal(stream.url, 'https://cdn.example.com/720/index.m3u8');
  assert.equal(stream.behaviorHints.notWebReady, true);
  assert.equal(stream.behaviorHints.proxyHeaders.request.Referer, 'https://xhamster.com/');
  assert.equal(stream.behaviorHints.proxyHeaders.request.Origin, 'https://xhamster.com');
  assert.equal(stream.behaviorHints.proxyHeaders.request['User-Agent'], 'Mozilla/5.0');
  assert.equal(stream.behaviorHints.proxyHeaders.request['X-Test-Header'], 'preserved');
});

test('XHamster retains its HLS master URL when playlist inspection fails', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    xplayerSettings: {
      sources: {
        hls: { h264: { url: 'https://cdn.example.com/master.m3u8' } },
        mp4: { high: { url: 'https://cdn.example.com/video-720p.mp4' } },
      },
    },
  };
  testProvider.fetchHtml = async () => 'window.initials = ' + JSON.stringify(payload) + ';';
  testProvider.getStreams = async () => ({ streams: [] });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.ok(result.streams.some(stream => stream.url === 'https://cdn.example.com/master.m3u8'));
  assert.ok(result.streams.some(stream => stream.url.endsWith('video-720p.mp4')));
});

test('XHamster extracts plain videoModel source URLs when player settings are absent', () => {
  const testProvider = createXhamster();
  const sources = testProvider.extractMediaSources({
    videoModel: {
      sources: {
        mp4: {
          '1080p': 'https://video-cf.xhcdn.com/sample/1080p.h264.mp4',
          '720p': 'https://video-cf.xhcdn.com/sample/720p.h264.mp4',
          '480p': 'https://video-cf.xhcdn.com/sample/480p.h264.mp4',
        },
        download: {
          '1080p': 'https://video-cf.xhcdn.com/download/1080p.mp4',
        },
      },
    },
  });

  assert.deepEqual(
    sources.map(source => [source.format, source.height]),
    [['mp4', 1080], ['mp4', 720], ['mp4', 480]]
  );
  assert.equal(
    sources.some(source => source.url.includes('/download/')),
    false
  );
});



test('XHamster discovers direct page-level HLS and MP4 sources while excluding thumbnail clips', () => {
  const testProvider = createXhamster();
  const html = [
    'https://video-nss.xhmediacdn.com/token/media=hls4/multi=3840x2160:2160p,1920x1080:1080p/_TPL_.h264.mp4.m3u8',
    'https://video7.xhmediacdn.com/key=abc/end=123/720p.h264.mp4',
    'https://video7.xhmediacdn.com/key=def/end=123/480p.h264.mp4',
    'https://thumb-v3.xhmediacdn.com/a/poster/526x298.78.t.mp4',
    'https://thumb-v6.xhmediacdn.com/a/poster/526x298.94.3.5.t.av1.mp4',
  ].join(' ');

  const sources = testProvider.extractPageMediaSources(html);

  assert.deepEqual(
    sources.map(source => [source.format, source.height || null]),
    [['hls', null], ['mp4', 720], ['mp4', 480]]
  );
  assert.ok(sources.every(source => !source.url.includes('thumb-v')));
});

test('XHamster combines page-level HLS qualities with direct MP4 fallbacks', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const hlsUrl =
    'https://video-nss.xhmediacdn.com/token/media=hls4/multi=3840x2160:2160p/_TPL_.h264.mp4.m3u8';
  const html = [
    hlsUrl,
    'https://video7.xhmediacdn.com/key=720/end=123/720p.h264.mp4',
    'https://video7.xhmediacdn.com/key=480/end=123/480p.h264.mp4',
    'https://thumb-v3.xhmediacdn.com/a/poster/526x298.78.t.mp4',
  ].join(' ');

  testProvider.fetchHtml = async () => html;
  testProvider.getStreams = async ({ videoPageUrl }) => {
    assert.equal(videoPageUrl, hlsUrl);
    return {
      streams: [2160, 1080, 720, 480, 240, 144].map(height => ({
        type: 'movie',
        url: 'https://video-nss.xhmediacdn.com/variant/' + height + 'p/index.m3u8',
        name: height + 'p',
        height,
        resolution: height + 'p',
        behaviorHints: { notWebReady: true },
      })),
    };
  };

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 8);
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [2160, 1080, 720, 720, 480, 480, 240, 144]
  );
  assert.ok(result.streams.every(stream =>
    !stream.url.includes('thumb-v') &&
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/'
  ));
});

test('XHamster emits videoModel MP4 renditions as ordered streams with playback headers', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    videoModel: {
      title: 'Sample XHamster video',
      sources: {
        mp4: {
          '720p': 'https://video-cf.xhcdn.com/sample/720p.h264.mp4',
          '1080p': 'https://video-cf.xhcdn.com/sample/1080p.h264.mp4',
        },
      },
    },
  };

  testProvider.fetchHtml = async () =>
    'window.initials = ' + JSON.stringify(payload) + ';';

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.ok(result.streams.every(stream =>
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/' &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://xhamster.com'
  ));
});

test('XHamster does not retry or probe the alternate hostname after an unqualified 429', async () => {
  const originalFetchHtml = Provider.prototype.fetchHtml;
  const requests = [];
  Provider.prototype.fetchHtml = async function (url) {
    requests.push(url);
    const error = new Error('Too many requests');
    error.response = { status: 429, headers: {} };
    throw error;
  };

  try {
    const testProvider = createXhamster();
    const result = await testProvider.fetchHtml(
      'https://xhamster.com/4k/newest?audit-429=no-retry'
    );

    assert.equal(result, '');
    assert.deepEqual(requests, [
      'https://xhamster.com/4k/newest?audit-429=no-retry',
    ]);
  } finally {
    Provider.prototype.fetchHtml = originalFetchHtml;
  }
});

test('XHamster retries a 429 once on the same host only with a short Retry-After', async () => {
  const originalFetchHtml = Provider.prototype.fetchHtml;
  const requests = [];
  Provider.prototype.fetchHtml = async function (url) {
    requests.push(url);
    if (requests.length === 1) {
      const error = new Error('Too many requests');
      error.response = {
        status: 429,
        headers: { 'retry-after': '0.001' },
      };
      throw error;
    }
    return 'x'.repeat(1001);
  };

  try {
    const testProvider = createXhamster();
    const result = await testProvider.fetchHtml(
      'https://xhamster.com/4k/newest?audit-429=short-retry'
    );

    assert.equal(result.length, 1001);
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
  } finally {
    Provider.prototype.fetchHtml = originalFetchHtml;
  }
});

test('XHamster stops recursive embedded-catalog traversal at its intended candidate cap', () => {
  const testProvider = createXhamster();
  testProvider.limit = 2;
  const videos = Array.from({ length: 20 }, (_, index) => ({
    pageURL: '/videos/catalog-cap-' + index,
    title: 'Catalog video ' + index,
    imageURL: 'https://images.example.com/' + index + '.jpg',
  }));
  const html = 'window.initials = ' + JSON.stringify({ nested: { videos } }) + ';';

  const metas = testProvider.getCatalogMetas(html);

  assert.equal(metas.length, 4);
});
