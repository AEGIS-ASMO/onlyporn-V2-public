const { test } = require('node:test');
const assert = require('node:assert/strict');

const createRedtube = require('./redtube');

const provider = createRedtube();

test('RedTube accepts valid video-page URLs and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/189047421'),
    'https://www.redtube.net/189047421'
  );

  assert.equal(
    provider.normalizePageUrl('https://www.redtube.com/189047421'),
    'https://www.redtube.com/189047421'
  );

  assert.equal(
    provider.normalizePageUrl('https://example.com/189047421'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('javascript:alert(1)'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('https://www.redtube.net/category/example'),
    null
  );
});

test('RedTube builds page-number pagination from the catalog offset', () => {
  assert.equal(
    provider.getInitialUrl(),
    'https://www.redtube.net/recommended'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 0 },
    }),
    'https://www.redtube.net/recommended'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 32 },
    }),
    'https://www.redtube.net/recommended?page=2'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 64 },
    }),
    'https://www.redtube.net/recommended?page=3'
  );
});

test('RedTube catalog parser extracts main recommendation cards and ignores sidebar links', () => {
  const html = `
    <div id="recommended_videos">
      <a data-testid="plw_video_thumbnail_link" href="/189047421">
        <img
          data-src="//ei-ph.rdtcdn.com/thumbs/sample.jpg"
          alt="Sample Video"
        >
      </a>
      <a data-testid="plw_video_thumbnail_link" href="/103851831">
        <img
          src="https://ei-ph.rdtcdn.com/thumbs/second.jpg"
          alt="Second Sample"
        >
      </a>
      <a data-testid="plw_video_thumbnail_link" href="/189047421">
        <img alt="Duplicate Sample">
      </a>
    </div>

    <div id="porn_videos_panel">
      <a data-testid="plw_video_thumbnail_link" href="/43671551">
        <img alt="Sidebar Recommendation">
      </a>
    </div>

    <a href="/profile/example">Profile link</a>
    <a href="https://outside.example/123456">External link</a>
  `;

  const metas = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/recommended'
  );

  assert.equal(metas.length, 2);
  assert.equal(metas[0].id, 'https://www.redtube.net/189047421');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample Video');
  assert.equal(
    metas[0].poster,
    'https://ei-ph.rdtcdn.com/thumbs/sample.jpg'
  );
  assert.equal(metas[0].posterShape, 'landscape');

  assert.equal(metas[1].id, 'https://www.redtube.net/103851831');
  assert.equal(metas[1].name, 'Second Sample');
});

test('RedTube uses the correct main listing container for search and categories', () => {
  const html = `
    <div class="videolist_results">
      <div class="page_load_listing">
        <a data-testid="plw_video_thumbnail_link" href="/194033601">
          <img alt="Search Result">
        </a>
      </div>
    </div>

    <ul id="block_browse">
      <a data-testid="plw_video_thumbnail_link" href="/318474911">
        <img alt="Category Result">
      </a>
    </ul>

    <div id="porn_videos_panel">
      <a data-testid="plw_video_thumbnail_link" href="/43671551">
        <img alt="Sidebar Recommendation">
      </a>
    </div>
  `;

  const searchResults = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/?search=sample'
  );

  const categoryResults = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/redtube/amateur'
  );

  assert.deepEqual(
    searchResults.map((item) => item.name),
    ['Search Result']
  );

  assert.deepEqual(
    categoryResults.map((item) => item.name),
    ['Category Result']
  );
});

test('RedTube metadata parser reads Open Graph details and keywords', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Sample RedTube Video | RedTube.com">
        <meta property="og:image" content="//ei-ph.rdtcdn.com/poster.jpg">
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

  const id = 'https://www.redtube.net/189047421';
  const result = provider.parseVideoPage({ id, html });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample RedTube Video');
  assert.equal(
    result.poster,
    'https://ei-ph.rdtcdn.com/poster.jpg'
  );
  assert.equal(result.posterShape, 'landscape');
  assert.match(result.description, /sample video description/i);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
  assert.equal(result.videoPageUrl, id);
});

test('RedTube extracts fresh HLS and MP4 endpoints from player configuration', () => {
  const html = String.raw`
    page_params.generalVideoConfig = {
      mainRoll: {
        mediaDefinition: [
          {
            "format": "hls",
            "videoUrl": "\/media\/hls?s=test-hls",
            "remote": true
          },
          {
            "format": "mp4",
            "videoUrl": "\/media\/mp4?s=test-mp4",
            "remote": true
          }
        ]
      }
    };
  `;

  const definitions = provider.extractMediaDefinitions(html);
  assert.equal(definitions.length, 2);

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.redtube.net/189047421'
  );

  assert.equal(
    endpoints.hls,
    'https://www.redtube.net/media/hls?s=test-hls'
  );
  assert.equal(
    endpoints.mp4,
    'https://www.redtube.net/media/mp4?s=test-mp4'
  );
});

test('RedTube accepts only matching CDN URLs and media formats', () => {
  const variants = provider.parseApiVariants([
    {
      quality: 1080,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
    {
      quality: 480,
      videoUrl: 'https://outside.example/sample/master.m3u8',
    },
    {
      quality: 360,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/360P_video.mp4',
    },
  ], 'hls');

  assert.equal(variants.length, 2);
  assert.deepEqual(
    variants.map((item) => item.height),
    [1080, 720]
  );
});

test('RedTube preserves HLS and MP4 alternatives in descending quality order', async () => {
  const testProvider = createRedtube();
  const pageUrl = 'https://www.redtube.net/189047421';

  const pageHtml = String.raw`
    page_params.generalVideoConfig = {
      mainRoll: {
        mediaDefinition: [
          {
            "format": "hls",
            "videoUrl": "\/media\/hls?s=test-hls",
            "remote": true
          },
          {
            "format": "mp4",
            "videoUrl": "\/media\/mp4?s=test-mp4",
            "remote": true
          }
        ]
      }
    };
  `;

  const hlsSources = [
    {
      quality: 1080,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: 720,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
  ];

  const mp4Sources = [
    {
      quality: 1080,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: 720,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/720P_video.mp4',
    },
  ];

  testProvider.fetchHtml = async (url) => {
    if (url === pageUrl) return pageHtml;

    const match = url.match(/\/(1080|720)P_/);
    return match ? `#EXTM3U\n#TEST-HEIGHT:${match[1]}\n` : '';
  };

  testProvider.fetchJson = async (url) => {
    const pathname = new URL(url).pathname;
    return pathname === '/media/hls' ? hlsSources : mp4Sources;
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
      Origin: 'https://www.redtube.net',
      Accept: '*/*',
    });
  }
});

test('RedTube builds the verified search and category routes', () => {
  assert.equal(
    provider.handleSearch({ extra: { search: ' amateur ' } }),
    'https://www.redtube.net/?search=amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Amateur' } }),
    'https://www.redtube.net/redtube/amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Big Ass' } }),
    'https://www.redtube.net/redtube/bigass'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Step Fantasy' } }),
    'https://www.redtube.net/redtube/stepfantasy'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: '18-25' } }),
    'https://www.redtube.net/redtube/teens'
  );
});

test('RedTube pagination preserves search and category filters', () => {
  assert.equal(
    provider.handlePagination(
      'https://www.redtube.net/?search=amateur',
      { extra: { skip: 36 } }
    ),
    'https://www.redtube.net/?search=amateur&page=2'
  );

  assert.equal(
    provider.handlePagination(
      'https://www.redtube.net/redtube/amateur',
      { extra: { skip: 36 } }
    ),
    'https://www.redtube.net/redtube/amateur?page=2'
  );
});

test('RedTube does not truncate legitimate cards returned by the source listing', () => {
  const cards = Array.from({ length: 40 }, (_, index) => `
    <a
      data-testid="plw_video_thumbnail_link"
      href="/${100000000 + index}"
    >
      <img
        alt="Sample ${index}"
        src="https://ei-ph.rdtcdn.com/thumbs/${index}.jpg"
      >
    </a>
  `).join('');

  const metas = provider.getCatalogMetas(
    `<ul id="block_browse">${cards}</ul>`,
    'https://www.redtube.net/redtube/amateur'
  );

  assert.equal(provider.limit, 32);
  assert.equal(metas.length, 40);
});

test('RedTube category pagination combines variable-sized source pages without dropping results', async () => {
  const testProvider = createRedtube();
  const requestedUrls = [];

  const makeCategoryPage = (start, count) => `
    <ul id="block_browse">
      ${Array.from({ length: count }, (_, index) => {
        const id = start + index;
        return `
          <a data-testid="plw_video_thumbnail_link" href="/${id}">
            <img alt="Category ${id}">
          </a>
        `;
      }).join('')}
    </ul>
  `;

  const pages = {
    'https://www.redtube.net/redtube/amateur':
      makeCategoryPage(100000001, 35),
    'https://www.redtube.net/redtube/amateur?page=2':
      makeCategoryPage(200000001, 36),
    'https://www.redtube.net/redtube/amateur?page=3':
      makeCategoryPage(300000001, 35),
  };

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);
    return pages[url] || '';
  };

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { genre: 'Amateur', skip: 32 },
  });

  assert.equal(result.metas.length, 74);
  assert.deepEqual(requestedUrls, [
    'https://www.redtube.net/redtube/amateur',
    'https://www.redtube.net/redtube/amateur?page=2',
    'https://www.redtube.net/redtube/amateur?page=3',
    'https://www.redtube.net/redtube/amateur?page=4',
  ]);

  assert.deepEqual(
    result.metas.slice(0, 3).map((item) => item.id),
    [
      'https://www.redtube.net/100000033',
      'https://www.redtube.net/100000034',
      'https://www.redtube.net/100000035',
    ]
  );

  assert.equal(
    result.metas[3].id,
    'https://www.redtube.net/200000001'
  );

  assert.equal(
    result.metas[31].id,
    'https://www.redtube.net/200000029'
  );
  assert.equal(
    result.metas[73].id,
    'https://www.redtube.net/300000035'
  );
});

test('RedTube category pagination deduplicates repeated IDs across source pages', async () => {
  const testProvider = createRedtube();

  const makePage = (ids) => `
    <ul id="block_browse">
      ${ids.map((id) => `
        <a data-testid="plw_video_thumbnail_link" href="/${id}">
          <img alt="Video ${id}">
        </a>
      `).join('')}
    </ul>
  `;

  const pageOneIds = Array.from({ length: 35 }, (_, index) => (
    400000001 + index
  ));

  const pageTwoIds = [
    pageOneIds[34],
    ...Array.from({ length: 35 }, (_, index) => 500000001 + index),
  ];

  testProvider.fetchHtml = async (url) => (
    url.endsWith('page=2')
      ? makePage(pageTwoIds)
      : makePage(pageOneIds)
  );

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { genre: 'Amateur', skip: 32 },
  });

  assert.equal(result.metas.length, 38);
  assert.equal(
    new Set(result.metas.map((item) => item.id)).size,
    38
  );
});

test('RedTube search pagination uses direct 32-result website pages', async () => {
  const testProvider = createRedtube();
  const requestedUrls = [];
  const pageHtml = `
    <div class="videolist_results">
      <div class="page_load_listing">
        ${Array.from({ length: 32 }, (_, index) => `
          <a
            data-testid="plw_video_thumbnail_link"
            href="/${600000001 + index}"
          >
            <img alt="Search result ${index}">
          </a>
        `).join('')}
      </div>
    </div>
  `;

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);
    return pageHtml;
  };

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { search: 'amateur', skip: 32 },
  });

  assert.deepEqual(requestedUrls, [
    'https://www.redtube.net/?search=amateur&page=2',
    'https://www.redtube.net/?search=amateur&page=3',
  ]);
  assert.equal(result.metas.length, 32);
});

test('RedTube accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080p', videoUrl: 'https://ev-ph.rdtcdn.com/manifest-1080p.mpd' },
    { quality: '720p', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720p', videoUrl: 'https://ev-ph.rdtcdn.com/video-720p.webm' },
    { quality: '480p', videoUrl: 'https://ev-ph.rdtcdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});
