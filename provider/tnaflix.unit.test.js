const { test } = require('node:test');
const assert = require('node:assert/strict');

const createTnaflix = require('./tnaflix');

const provider = createTnaflix();

test('TNAFlix builds known category and sort routes', () => {
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Amateur Porn' } }),
    'https://www.tnaflix.com/amateur-porn'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Anal & Ass Fucking (Most Recent)' } }),
    'https://www.tnaflix.com/anal-porn/most-recent'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'MILF (Top Rated)' } }),
    'https://www.tnaflix.com/milf-porn/top-rated'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Featured' } }),
    'https://www.tnaflix.com/'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Most Recent' } }),
    'https://www.tnaflix.com/new'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Top Rated' } }),
    'https://www.tnaflix.com/toprated'
  );
});

test('TNAFlix uses numbered path pagination and search query pagination', () => {
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/amateur-porn', {
      extra: { skip: 48 },
    }),
    'https://www.tnaflix.com/amateur-porn/2'
  );

  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/amateur-porn/most-recent', {
      extra: { skip: 96 },
    }),
    'https://www.tnaflix.com/amateur-porn/most-recent/3'
  );

  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/search.php?what=sample', {
      extra: { skip: 48 },
    }),
    'https://www.tnaflix.com/search.php?what=sample&page=2'
  );
});

test('TNAFlix resolves the page search form when one is available', async () => {
  const testProvider = createTnaflix();
  testProvider.fetchHtml = async () => `
    <form action="/find" method="get">
      <input type="search" name="q" placeholder="Search videos">
    </form>
  `;

  assert.equal(
    await testProvider.handleSearch('two words & more'),
    'https://www.tnaflix.com/find?q=two+words+%26+more'
  );
});

test('TNAFlix search has a legacy public-route fallback when no form is exposed', async () => {
  const testProvider = createTnaflix();
  testProvider.fetchHtml = async () => '<html><body>No form</body></html>';

  const result = new URL(await testProvider.handleSearch('two words'));
  assert.equal(result.pathname, '/search.php');
  assert.equal(result.searchParams.get('what'), 'two words');
  assert.equal(result.searchParams.get('sb'), 'relevance');
});


test('TNAFlix ignores search forms pointing outside its own domain', async () => {
  const testProvider = createTnaflix();
  testProvider.fetchHtml = async () => `
    <form action="https://outside.example/search" method="get">
      <input type="search" name="q" placeholder="Search videos">
    </form>
  `;

  const result = new URL(await testProvider.handleSearch('two words'));
  assert.equal(result.hostname, 'www.tnaflix.com');
  assert.equal(result.pathname, '/search.php');
  assert.equal(result.searchParams.get('what'), 'two words');
});

test('TNAFlix catalog parser creates canonical preview metadata and deduplicates cards', () => {
  const html = `
    <div class="video-card">
      <a href="/amateur-porn/example-clip/video12345" title="Example Clip">
        <img data-src="//img.tnaflix.com/thumbs/example.jpg" alt="Example Clip">
      </a>
      <a href="/amateur-porn/example-clip/video12345">Example Clip</a>
    </div>
    <div class="video-card">
      <a href="https://www.tnaflix.com/amateur-porn/other-clip/video67890">
        <img src="https://img.tnaflix.com/thumbs/other.jpg" alt="Other Clip">
      </a>
    </div>
    <a href="https://outside.example/video99999">Not a TNAFlix item</a>
    <a href="/profile/uploader">Profile</a>
  `;

  const metas = provider.getCatalogMetas(html, 'https://www.tnaflix.com/amateur-porn');

  assert.equal(metas.length, 2);
  assert.equal(metas[0].id, 'https://www.tnaflix.com/amateur-porn/example-clip/video12345');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Example Clip');
  assert.equal(metas[0].poster, 'https://img.tnaflix.com/thumbs/example.jpg');
  assert.equal(metas[0].posterShape, 'landscape');
  assert.equal(metas[1].name, 'Other Clip');
});


test('TNAFlix catalog handler combines category selection and page offset', async () => {
  const testProvider = createTnaflix();
  let requestedUrl;
  testProvider.fetchHtml = async (url) => {
    requestedUrl = url;
    return `
      <a href="/milf-porn/sample-video/video24680" title="Sample Video">
        <img src="https://img.tnaflix.com/sample.jpg" alt="Sample Video">
      </a>
    `;
  };

  const result = await testProvider.handleCatalog({
    id: 'tnaflix',
    type: 'movie',
    extra: { genre: 'MILF', skip: 48 },
  });

  assert.equal(requestedUrl, 'https://www.tnaflix.com/milf-porn/3');
  assert.equal(result.metas.length, 1);
  assert.equal(result.metas[0].id, 'https://www.tnaflix.com/milf-porn/sample-video/video24680');
});

test('TNAFlix metadata parser reads Open Graph, tags and exposed sources', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="A Test Video | TNAFlix.com">
        <meta property="og:image" content="//img.tnaflix.com/poster.jpg">
        <meta property="og:description" content="A sample public video description.">
        <meta name="keywords" content="amateur, hd, 1080p, sample tag">
      </head>
      <body>
        <h1>Fallback title</h1>
        <video poster="https://img.tnaflix.com/player-poster.jpg">
          <source src="https://cdn.example.com/sample-1080p.mp4" type="video/mp4" data-quality="1080p">
          <source src="https://cdn.example.com/master.m3u8" type="application/vnd.apple.mpegurl">
          <source src="https://cdn.example.com/manifest.mpd" type="application/dash+xml">
          <source src="https://cdn.example.com/alternate-720p.webm" type="video/webm" label="720p">
        </video>
        <div class="video-tags"><a href="/homemade-porn">Homemade Porn</a></div>
      </body>
    </html>
  `;

  const result = provider.parseVideoPage({
    id: 'https://www.tnaflix.com/amateur-porn/test-video/video12345',
    html,
  });

  assert.equal(result.id, 'https://www.tnaflix.com/amateur-porn/test-video/video12345');
  assert.equal(result.name, 'A Test Video');
  assert.equal(result.poster, 'https://img.tnaflix.com/poster.jpg');
  assert.match(result.description, /sample public video description/);
  assert.ok(result.genres.includes('amateur'));
  assert.equal(result.extra.videoId, '12345');
  assert.equal(result.extra.sourceCount, 4);
  assert.deepEqual(result.extra.sourceFormats.sort(), ['dash', 'hls', 'mp4', 'webm']);
});


test('TNAFlix reads JSON-LD content URLs but does not mistake embed pages for MP4', () => {
  const html = `
    <html><head>
      <meta property="og:video" content="https://player.example.com/embed/12345">
      <script type="application/ld+json">
        {
          "@type": "VideoObject",
          "name": "JSON-LD clip",
          "contentUrl": "https://cdn.example.com/jsonld-1080p.mp4",
          "encodingFormat": "video/mp4",
          "thumbnailUrl": ["https://img.tnaflix.com/jsonld-poster.jpg"]
        }
      </script>
    </head><body></body></html>
  `;

  const id = 'https://www.tnaflix.com/amateur-porn/test/video12345';
  const sources = provider.collectMediaSources(html, id);
  const result = provider.parseVideoPage({ id, html });

  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://cdn.example.com/jsonld-1080p.mp4');
  assert.equal(sources[0].height, 1080);
  assert.equal(result.poster, 'https://img.tnaflix.com/jsonld-poster.jpg');
});

test('TNAFlix source collector recognizes escaped URLs and rejects unsafe protocols', () => {
  const html = String.raw`
    <script>
      const player = {
        source: "https:\/\/cdn.example.com\/clip-720p.mp4",
        unsafe: "javascript:alert(1).mp4"
      };
    </script>
    <video><source src="javascript:alert(2).mp4" type="video/mp4"></video>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video123'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://cdn.example.com/clip-720p.mp4');
  assert.equal(sources[0].format, 'mp4');
  assert.equal(sources[0].height, 720);
});

test('TNAFlix retains HLS, DASH and multiple direct MP4 alternatives in quality order', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';

  testProvider.fetchHtml = async (url) => {
    assert.equal(url, pageUrl);
    return `
      <video>
        <source src="https://cdn.example.com/clip-720p.mp4" type="video/mp4" label="720p">
        <source src="https://cdn.example.com/clip-1080p.mp4" type="video/mp4" label="1080p">
        <source src="https://cdn.example.com/manifest.mpd" type="application/dash+xml" label="1080p">
        <source src="https://cdn.example.com/master.m3u8" type="application/vnd.apple.mpegurl">
      </video>
    `;
  };

  testProvider.getStreams = async () => ({
    streams: [
      { type: 'movie', url: 'https://cdn.example.com/hls-1080.m3u8', name: '1080p', height: 1080 },
      { type: 'movie', url: 'https://cdn.example.com/hls-720.m3u8', name: '720p', height: 720 },
    ],
  });

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 5);
  assert.equal(result.streams[0].height, 1080);
  assert.equal(result.streams[0].name, 'TNAFlix · 1080p');
  assert.ok(result.streams.some((stream) => stream.url.endsWith('clip-1080p.mp4')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('clip-720p.mp4')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('manifest.mpd')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('hls-720.m3u8')));
});


test('TNAFlix retains a declared HLS source quality when only a media playlist is available', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  testProvider.fetchHtml = async () => `
    <video>
      <source src="https://cdn.example.com/clip.m3u8" type="application/vnd.apple.mpegurl" label="1080p">
    </video>
  `;
  testProvider.getStreams = async () => ({
    streams: [{
      type: 'movie',
      url: 'https://cdn.example.com/clip.m3u8',
      name: 'HLS',
      behaviorHints: { notWebReady: true },
    }],
  });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, 'TNAFlix · 1080p');
  assert.equal(result.streams[0].height, 1080);
  assert.equal(result.streams[0].resolution, '1080p');
});

test('TNAFlix refuses non-provider video page IDs', async () => {
  const testProvider = createTnaflix();
  testProvider.fetchHtml = async () => {
    throw new Error('Should not request an untrusted page');
  };

  assert.deepEqual(
    await testProvider.processStreams({ id: 'https://evil.example/video123' }),
    { streams: [] }
  );
  assert.deepEqual(
    await testProvider.getMetadata({ id: 'javascript:alert(1)' }),
    {}
  );
});

test('TNAFlix excludes media belonging to unrelated recommended videos', () => {
  const html = `
    <video>
      <source
        src="https://sl.example.com/11/83/1234567/clip-720p.mp4"
        type="video/mp4"
      >
    </video>

    <script>
      const recommendations = [
        "https://cdnl.tnaflix.com/220/98/02/9802358/trailer.mp4?secure=1",
        "https://sl.example.com/7654321/other-video-1080p.mp4"
      ];
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video1234567'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 720);
  assert.match(sources[0].url, /1234567/);
});

test('TNAFlix recognizes 144p sources', () => {
  const sources = provider.collectMediaSources(
    '<video><source src="https://cdn.example.com/clip-144p.mp4" type="video/mp4"></video>',
    'https://www.tnaflix.com/amateur-porn/test/video12345'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 144);
});

test('TNAFlix excludes trailer CDN assets from playback sources', () => {
  const html = String.raw`
    <video>
      <source
        src="https://sl.example.com/70/14/7014492/clip-1080p.mp4"
        type="video/mp4"
      >
    </video>

    <script>
      const trailers = [
        "https://fck-cl38.tnaflix.com/trailer/tnaflix/a/b/3/ab3c144b3a643ca6442c.mp4",
        "https://fck-cl36.tnaflix.com/trailer/tnaflix/a/3/6/a36198c7866a2edbdc83.mp4"
      ];
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video7014492'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 1080);
  assert.match(sources[0].url, /7014492/);
});

test('TNAFlix does not infer resolution from incidental URL hash digits', () => {
  const html = String.raw`
    <script>
      const playerSource =
        "https://cdn.example.com/video/123456/ab3c144b3a643ca6442c.mp4";
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video123456'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, undefined);
});
test('TNAFlix recognizes and returns explicitly declared WebM source alternatives', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  const html = `
    <video>
      <source src="https://cdn.example.com/clip-720p.webm" type="video/webm" label="720p">
      <source src="https://cdn.example.com/clip-1080p.mp4" type="video/mp4" label="1080p">
    </video>
  `;

  testProvider.fetchHtml = async () => html;
  const sources = testProvider.collectMediaSources(html, pageUrl);
  assert.deepEqual(sources.map(source => source.format), ['mp4', 'webm']);

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 2);
  assert.ok(result.streams.some(stream => stream.name.includes('WEBM')));
  assert.ok(result.streams.some(stream => stream.name.includes('MP4')));
});

test('TNAFlix retains the declared HLS source when playlist inspection returns no variants', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  const sourceUrl = 'https://cdn.example.com/master.m3u8';
  testProvider.fetchHtml = async () => `
    <video><source src="${sourceUrl}" type="application/vnd.apple.mpegurl" label="1080p"></video>
  `;
  testProvider.getStreams = async () => ({ streams: [] });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, sourceUrl);
  assert.equal(result.streams[0].height, 1080);
});

test('TNAFlix reuses the discovered search-form descriptor for consecutive searches', async () => {
  const testProvider = createTnaflix();
  let homepageRequests = 0;
  testProvider.fetchHtml = async () => {
    homepageRequests += 1;
    return `
      <form action="/find" method="get">
        <input type="search" name="q" placeholder="Search videos">
      </form>
    `;
  };

  const first = await testProvider.handleSearch('first query');
  const second = await testProvider.handleSearch('second query');

  assert.equal(new URL(first).searchParams.get('q'), 'first query');
  assert.equal(new URL(second).searchParams.get('q'), 'second query');
  assert.equal(homepageRequests, 1);
});
