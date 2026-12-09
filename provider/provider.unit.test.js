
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