const { test } = require('node:test');
const assert = require('node:assert/strict');

const createYouporn = require('./youporn');

const provider = createYouporn();

test('YouPorn normalizes valid watch URLs and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/watch/103764461/'),
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(
    provider.normalizePageUrl('/watch/17133601/example-video/'),
    'https://www.you-porn.com/watch/17133601/'
  );

  assert.equal(
    provider.normalizePageUrl('https://example.com/watch/103764461/'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('javascript:alert(1)'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('https://www.you-porn.com/category/bigdick/'),
    null
  );
});

test('YouPorn builds verified search, genre and sort routes', () => {
  assert.equal(
    provider.getInitialUrl(),
    'https://www.you-porn.com/recommended/'
  );

  assert.equal(
    provider.handleSearch({ extra: { search: 'amateur' } }),
    'https://www.you-porn.com/search/?query=amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Big Dick' } }),
    'https://www.you-porn.com/category/bigdick/'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: '18-25' } }),
    'https://www.you-porn.com/category/teens/'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Double Penetration' } }),
    'https://www.you-porn.com/category/doublepenetration/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Newest' } }),
    'https://www.you-porn.com/browse/time/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Top Rated' } }),
    'https://www.you-porn.com/top_rated/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Viewed' } }),
    'https://www.you-porn.com/most_viewed/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Favorited' } }),
    'https://www.you-porn.com/most_favorited/'
  );
});

test('YouPorn uses 28-result logical pagination and preserves query parameters', () => {
  assert.equal(provider.limit, 28);

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 28 },
    }),
    'https://www.you-porn.com/recommended/?page=2'
  );

  assert.equal(
    provider.handlePagination(
      'https://www.you-porn.com/search/?query=amateur',
      { extra: { skip: 56 } }
    ),
    'https://www.you-porn.com/search/?query=amateur&page=3'
  );
});

test('YouPorn reads cards only from the main recommended listing', () => {
  const html = `
    <div data-testid="videoListing">
      <article data-testid="video-box">
        <a
          data-testid="plw_video_thumbnail_link"
          href="/watch/103764461/"
        >
          <img
            data-src="https://pix-cdn77.ypncdn.com/thumbs/sample.jpg"
            alt="Recommended Sample"
          >
        </a>
        <div class="video-title-text">Recommended Sample</div>
        <div class="video-duration tm_video_duration">16:41</div>
      </article>
    </div>

    <div data-testid="home-recommended-videos">
      <a
        data-testid="plw_video_thumbnail_link"
        href="/watch/17133601/"
      >
        <img alt="Homepage Sidebar Sample">
      </a>
    </div>
  `;

  const metas = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/recommended/'
  );

  assert.equal(metas.length, 1);
  assert.equal(
    metas[0].id,
    'https://www.you-porn.com/watch/103764461/'
  );
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Recommended Sample');
  assert.equal(
    metas[0].poster,
    'https://pix-cdn77.ypncdn.com/thumbs/sample.jpg'
  );
  assert.equal(metas[0].posterShape, 'landscape');
});

test('YouPorn uses the separate search and category result containers', () => {
  const html = `
    <div data-testid="searchResults">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/103764461/">
          <img alt="Search Result">
        </a>
        <div class="video-title-text">Search Result</div>
      </article>
    </div>

    <div data-testid="recommendedCategoryVideos">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/17133601/">
          <img alt="Category Recommendation">
        </a>
      </article>
    </div>

    <div data-testid="recommendedCategoryVideoListing">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/103284651/">
          <img alt="Category Result">
        </a>
        <div class="video-title-text">Category Result</div>
      </article>
    </div>
  `;

  const search = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/search/?query=amateur'
  );

  const category = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/category/bigdick/'
  );

  assert.deepEqual(search.map(item => item.name), ['Search Result']);
  assert.deepEqual(category.map(item => item.name), ['Category Result']);
});

test('YouPorn metadata parser reads Open Graph details and keywords', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Sample YouPorn Video | Youporn">
        <meta property="og:image" content="https://cdn.example.com/poster.jpg">
        <meta
          property="og:description"
          content="A sample video description."
        >
        <meta name="keywords" content="amateur, sample tag">
      </head>
      <body>
        <h1>Fallback title</h1>
      </body>
    </html>
  `;

  const id = 'https://www.you-porn.com/watch/103764461/';
  const result = provider.parseVideoPage({ id, html });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample YouPorn Video');
  assert.equal(result.poster, 'https://cdn.example.com/poster.jpg');
  assert.equal(result.posterShape, 'landscape');
  assert.match(result.description, /sample video description/i);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
  assert.equal(result.videoPageUrl, id);
});

test('YouPorn category pagination combines source pages and removes overlaps', async () => {
  const testProvider = createYouporn();

  const makePage = ids => `
    <div data-testid="recommendedCategoryVideoListing">
      ${ids.map(id => `
        <article data-testid="video-box">
          <a data-testid="plw_video_thumbnail_link" href="/watch/${id}/">
            <img alt="Video ${id}">
          </a>
          <div class="video-title-text">Video ${id}</div>
        </article>
      `).join('')}
    </div>
  `;

  const firstIds = Array.from({ length: 30 }, (_, index) => (
    100000000 + index
  ));

  const secondIds = [
    firstIds[29],
    ...Array.from({ length: 30 }, (_, index) => 200000000 + index),
  ];

  const requestedUrls = [];

  testProvider.fetchHtml = async url => {
    requestedUrls.push(url);

    return url.includes('page=2')
      ? makePage(secondIds)
      : makePage(firstIds);
  };

  const result = await testProvider.handleCatalog({
    id: 'youporn',
    type: 'movie',
    extra: {
      genre: 'Big Dick',
      skip: 28,
    },
  });

  assert.equal(result.metas.length, 32);

  assert.equal(
    new Set(result.metas.map(item => item.id)).size,
    32
  );

  assert.equal(
    result.metas[0].id,
    'https://www.you-porn.com/watch/100000028/'
  );

  assert.equal(
    result.metas[2].id,
    'https://www.you-porn.com/watch/200000000/'
  );

  assert.deepEqual(requestedUrls, [
    'https://www.you-porn.com/category/bigdick/',
    'https://www.you-porn.com/category/bigdick/?page=2',
    'https://www.you-porn.com/category/bigdick/?page=3',
  ]);
});

test('YouPorn extracts fresh HLS and MP4 endpoints from player configuration', () => {
  const html = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=test-hls",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=test-mp4",
          "remote": true
        }
      ]
    };
  `;

  const definitions = provider.extractMediaDefinitions(html);
  assert.equal(definitions.length, 2);

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(
    endpoints.hls,
    'https://www.you-porn.com/media/hls/?s=test-hls'
  );

  assert.equal(
    endpoints.mp4,
    'https://www.you-porn.com/media/mp4/?s=test-mp4'
  );
});

test('YouPorn rejects untrusted endpoints and accepts only matching CDN formats', () => {
  const html = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "https:\/\/outside.example\/media\/hls\/?s=bad",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=valid",
          "remote": true
        },
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=",
          "remote": true
        }
      ]
    };
  `;

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(endpoints.hls, undefined);
  assert.equal(
    endpoints.mp4,
    'https://www.you-porn.com/media/mp4/?s=valid'
  );

  const hlsVariants = provider.parseApiVariants([
    {
      quality: '1080',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
    {
      quality: '480',
      videoUrl: 'https://outside.example/sample/master.m3u8',
    },
    {
      quality: '360',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/360P_video.mp4',
    },
  ], 'hls');

  assert.equal(hlsVariants.length, 2);
  assert.deepEqual(
    hlsVariants.map((item) => item.height),
    [1080, 720]
  );

  const mp4Variants = provider.parseApiVariants([
    {
      quality: '1080',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/720P_video.mp4',
    },
    {
      quality: '480',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/master.m3u8',
    },
  ], 'mp4');

  assert.equal(mp4Variants.length, 2);
  assert.deepEqual(
    mp4Variants.map((item) => item.height),
    [1080, 720]
  );
});

test('YouPorn preserves HLS and MP4 alternatives in descending quality order with playback headers', async () => {
  const testProvider = createYouporn();
  const pageUrl = 'https://www.you-porn.com/watch/103764461/';

  const pageHtml = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=test-hls",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=test-mp4",
          "remote": true
        }
      ]
    };
  `;

  const hlsSources = [
    {
      quality: '1080',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
  ];

  const mp4Sources = [
    {
      quality: '1080',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/720P_video.mp4',
    },
  ];

  const requestedUrls = [];

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);

    if (url === pageUrl) return pageHtml;

    const match = url.match(/\/(1080|720)P_/);
    return match ? `#EXTM3U\n#TEST-HEIGHT:${match[1]}\n` : '';
  };

  testProvider.fetchJson = async (url, options) => {
    requestedUrls.push(url);

    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.you-porn.com');

    const pathname = new URL(url).pathname;
    return pathname === '/media/hls/' ? hlsSources : mp4Sources;
  };

  testProvider.parseM3u8 = (content) => {
    const match = content.match(/#TEST-HEIGHT:(\d+)/);
    const height = Number(match?.[1]);

    return height ? [{
      type: 'movie',
      url: 'index-v1-a1.m3u8',
      name: `${height}p`,
      height,
      resolution: `${height}p`,
      bandwidth: height * 1000,
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 4);

  assert.deepEqual(
    result.streams.map((stream) => stream.height),
    [1080, 1080, 720, 720]
  );

  assert.match(result.streams[0].name, /HLS.*1080p/);
  assert.match(result.streams[1].name, /MP4.*1080p/);
  assert.match(result.streams[2].name, /HLS.*720p/);
  assert.match(result.streams[3].name, /MP4.*720p/);

  assert.ok(
    result.streams.every((stream) => (
      stream.url.startsWith('https://') &&
      stream.resolution === `${stream.height}p`
    ))
  );

  for (const stream of result.streams) {
    assert.equal(stream.behaviorHints.notWebReady, true);

    assert.deepEqual(stream.behaviorHints.proxyHeaders.request, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36',
      Referer: pageUrl,
      Origin: 'https://www.you-porn.com',
      Accept: '*/*',
    });
  }

  assert.ok(requestedUrls.includes(pageUrl));
  assert.ok(requestedUrls.includes(
    'https://www.you-porn.com/media/hls/?s=test-hls'
  ));
  assert.ok(requestedUrls.includes(
    'https://www.you-porn.com/media/mp4/?s=test-mp4'
  ));
});

test('YouPorn accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080', videoUrl: 'https://ev-ph.ypncdn.com/manifest-1080p.mpd' },
    { quality: '720', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.ypncdn.com/video-720p.webm' },
    { quality: '480', videoUrl: 'https://ev-ph.ypncdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});
