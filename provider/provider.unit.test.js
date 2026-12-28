
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Provider = require('./provider');

class MediaPlaylistProvider extends Provider {
  constructor() {
    super('https://example.com', 'test-provider', 50);
  }

  async fetchHtml() {
    return [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:10',
      '#EXTINF:10,',
      'segment001.ts',
      '#EXTINF:10,',
      'segment002.ts',
      '#EXT-X-ENDLIST',
    ].join('\n');
  }
}

// Test provider for direct URL validation.
const urlTestProvider = new Provider(
  'https://example.com/',
  'test-provider',
  50
);

// 1. HLS media playlist support
test('getStreams supports direct HLS media playlists', async () => {
  const provider = new MediaPlaylistProvider();

  const playlistUrl = 'https://cdn.example.com/video/index.m3u8';

  const result = await provider.getStreams({
    videoPageUrl: playlistUrl,
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].type, 'movie');
  assert.equal(result.streams[0].url, playlistUrl);
  assert.equal(result.streams[0].name, 'HLS');
  assert.equal(
    result.streams[0].behaviorHints.notWebReady,
    true
  );
});

// 2. Relative URL resolution
test('transformStream resolves relative URLs correctly', () => {
  const result = urlTestProvider.transformStream(
    'https://cdn.example.com/videos/master.m3u8',
    {
      type: 'movie',
      url: '../720/index.m3u8',
      name: '720p',
    }
  );

  assert.equal(
    result.url,
    'https://cdn.example.com/720/index.m3u8'
  );
});

// 3. Unsupported protocol rejection
test('transformStream rejects unsupported URL protocols', () => {
  assert.equal(
    urlTestProvider.transformStream(
      'https://example.com/',
      { url: 'javascript:alert(1)' }
    ),
    null
  );

  assert.equal(
    urlTestProvider.transformStream(
      'https://example.com/',
      { url: 'file:///etc/passwd' }
    ),
    null
  );
});

// 4. Direct MP4 URLs with query parameters
test('getStreams handles direct MP4 URLs with query parameters', async () => {
  const result = await urlTestProvider.getStreams({
    videoPageUrl: 'https://cdn.example.com/video.mp4?token=123',
  });

  assert.equal(result.streams.length, 1);
  assert.equal(
    result.streams[0].url,
    'https://cdn.example.com/video.mp4?token=123'
  );
});

// 5. Reject unsupported direct video URLs
test('getStreams rejects unsupported direct video URLs', async () => {
  const result = await urlTestProvider.getStreams({
    videoPageUrl: 'javascript:alert(1).mp4',
  });

  assert.deepEqual(result, { streams: [] });
});

test('getStreams falls back to direct HLS URL when playlist fetch fails', async () => {
  class UnavailablePlaylistProvider extends Provider {
    constructor() {
      super('https://example.com', 'test-provider', 50);
    }

    async fetchHtml() {
      return '';
    }
  }

  const provider = new UnavailablePlaylistProvider();

  const playlistUrl =
    'https://cdn.example.com/video/master.m3u8';

  const result = await provider.getStreams({
    videoPageUrl: playlistUrl,
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, playlistUrl);
  assert.equal(result.streams[0].name, 'HLS');
});
test('handleStream returns every provider candidate ordered best-first', async () => {
  const provider = new Provider('https://example.com', 'test-provider', 50);
  provider.processStreams = async () => ({
    streams: [
      { type: 'movie', url: 'https://cdn.example.com/720.m3u8', name: 'HLS · 720p', height: 720 },
      { type: 'movie', url: 'https://cdn.example.com/1080.mp4', name: 'MP4 · 1080p', height: 1080 },
      { type: 'movie', url: 'https://cdn.example.com/1080.m3u8', name: 'HLS · 1080p', height: 1080 },
    ],
  });

  const result = await provider.handleStream({
    type: 'movie',
    id: 'https://example.com/video',
  });

  assert.deepEqual(
    result.streams.map(stream => stream.name),
    ['HLS · 1080p', 'MP4 · 1080p', 'HLS · 720p']
  );
  assert.equal(result.streams.length, 3, 'Lower-quality fallback candidates must be retained');
});

test('catalog window returns a complete 100-item logical page across source pages', async () => {
  const provider = new Provider('https://example.com', 'test-provider', 36);
  const requestedPages = [];
  const metas = await provider.collectCatalogWindow({
    skip: 100,
    pageSize: 100,
    sourcePageSize: 36,
    fetchPage: async page => {
      requestedPages.push(page);
      const start = (page - 1) * 36;
      return Array.from({ length: 36 }, (_, index) => ({
        id: 'https://example.com/video/' + (start + index),
        name: 'Video ' + (start + index),
      }));
    },
  });

  assert.deepEqual(requestedPages, [3, 4, 5, 6]);
  assert.equal(metas.length, 100);
  assert.equal(metas[0].name, 'Video 100');
  assert.equal(metas[99].name, 'Video 199');
});

test('catalog window can accumulate from the first page when source pages overlap', async () => {
  const provider = new Provider('https://example.com', 'test-provider', 36);
  const requestedPages = [];
  const metas = await provider.collectCatalogWindow({
    skip: 100,
    pageSize: 100,
    sourcePageSize: 36,
    fromFirstPage: true,
    fetchPage: async page => {
      requestedPages.push(page);
      const start = (page - 1) * 36;
      const ids = Array.from({ length: 36 }, (_, index) => start + index);
      if (page > 1) ids.unshift(start - 1);
      return ids.map(id => ({
        id: 'https://example.com/video/' + id,
        name: 'Video ' + id,
      }));
    },
  });

  assert.deepEqual(requestedPages, [1, 2, 3, 4, 5, 6]);
  assert.equal(metas.length, 100);
  assert.equal(metas[0].name, 'Video 100');
  assert.equal(metas[99].name, 'Video 199');
});

test('catalog window stops when a source page cannot add any new IDs', async () => {
  const provider = new Provider('https://example.com', 'test-provider', 2);
  let requestedPages = 0;
  const repeated = [
    { id: 'https://example.com/video/1' },
    { id: 'https://example.com/video/2' },
  ];

  const metas = await provider.collectCatalogWindow({
    pageSize: 5,
    sourcePageSize: 2,
    fromFirstPage: true,
    fetchPage: async page => {
      requestedPages += 1;
      return page === 1 ? repeated : repeated;
    },
  });

  assert.equal(requestedPages, 2);
  assert.deepEqual(metas, repeated);
});

test('transformStream rejects credentialed URLs', () => {
  assert.equal(
    urlTestProvider.transformStream(
      'https://example.com/',
      { url: 'https://user:password@cdn.example.com/video.mp4' }
    ),
    null
  );
});


test('getStreams preserves bandwidth metadata for HLS variants without resolution', async () => {
  class BandwidthPlaylistProvider extends Provider {
    constructor() {
      super('https://example.com', 'test-provider', 50);
    }

    async fetchHtml() {
      return [
        '#EXTM3U',
        '#EXT-X-STREAM-INF:BANDWIDTH=2800000',
        'variant-bitrate/index.m3u8',
      ].join('\n');
    }
  }

  const provider = new BandwidthPlaylistProvider();
  const result = await provider.getStreams({
    videoPageUrl: 'https://cdn.example.com/master.m3u8',
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, '2800 kbps');
  assert.equal(result.streams[0].bandwidth, 2800000);
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
});


test('request diagnostic observer reports rejected URLs without changing safe fallbacks', async () => {
  const provider = new Provider('https://example.com/', 'test-provider', 50);
  const events = [];
  provider.requestDiagnosticObserver = event => events.push(event);

  const html = await provider.fetchHtml('ftp://example.com/listing');
  const json = await provider.fetchJson('file:///tmp/provider.json');

  assert.equal(html, '');
  assert.equal(json, null);
  assert.deepEqual(events.map(event => [event.kind, event.outcome, event.reason]), [
    ['html', 'rejected', 'unsupported protocol or URL credentials'],
    ['json', 'rejected', 'unsupported protocol or URL credentials'],
  ]);

  provider.requestDiagnosticObserver = () => {
    throw new Error('observer failure must be isolated');
  };
  assert.equal(await provider.fetchHtml('ftp://example.com/again'), '');
  assert.equal(await provider.fetchJson('file:///tmp/again.json'), null);
});
