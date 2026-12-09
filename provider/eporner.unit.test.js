
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');

test('Eporner converts valid hashes correctly', () => {
  const provider = createEporner();

  assert.equal(
    provider.hash('00000001000000020000000300000004'),
    '1234'
  );
});

test('Eporner rejects malformed hashes', () => {
  const provider = createEporner();

  assert.equal(provider.hash('invalid-hash'), '');
  assert.equal(
    provider.hash('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'),
    ''
  );
});

test('Eporner selects DASH when HLS is unavailable', async () => {
  const provider = createEporner();

  const dashUrl = 'https://cdn.example.com/video.mpd';

  // Mock the shared stream handler; do not make a real network request.
  provider.getStreams = async ({ videoPageUrl }) => ({
    streams: [{
      type: 'movie',
      url: videoPageUrl,
      name: 'DASH',
    }],
  });

  const result = await provider.selectSources({
    dash: {
      auto: {
        src: dashUrl,
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, dashUrl);
  assert.equal(result.streams[0].name, 'DASH');
});

test('Eporner rejects unsupported MP4 URL schemes', async () => {
  const provider = createEporner();

  const result = await provider.selectSources({
    mp4: {
      bad: {
        src: 'javascript:alert(1)',
      },
      good: {
        src: 'https://cdn.example.com/video.mp4',
        label: '720p',
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(
    result.streams[0].url,
    'https://cdn.example.com/video.mp4'
  );
});

test('Eporner tries MP4 when HLS only returns an unverified fallback', async () => {
  const provider = createEporner();

  const hlsUrl = 'https://cdn.example.com/video.m3u8';
  const mp4Url = 'https://cdn.example.com/video.mp4';

  provider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl === hlsUrl) {
      return {
        streams: [{
          type: 'movie',
          url: hlsUrl,
          name: 'HLS',
          behaviorHints: {
            notWebReady: true,
          },
        }],
      };
    }

    if (videoPageUrl === mp4Url) {
      return {
        streams: [{
          type: 'movie',
          url: mp4Url,
          name: 'MP4',
        }],
      };
    }

    return { streams: [] };
  };

  const result = await provider.selectSources({
    hls: {
      auto: {
        src: hlsUrl,
      },
    },
    mp4: {
      auto: {
        src: mp4Url,
        label: 'MP4',
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, mp4Url);
  assert.equal(result.streams[0].name, 'MP4');
});

test('Eporner retains direct HLS fallback when alternatives are unavailable', async () => {
  const provider = createEporner();

  const hlsUrl = 'https://cdn.example.com/video.m3u8';

  provider.getStreams = async ({ videoPageUrl }) => ({
    streams: [{
      type: 'movie',
      url: videoPageUrl,
      name: 'HLS',
      behaviorHints: {
        notWebReady: true,
      },
    }],
  });

  const result = await provider.selectSources({
    hls: {
      auto: {
        src: hlsUrl,
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, hlsUrl);
  assert.equal(result.streams[0].name, 'HLS');
  assert.equal(
    result.streams[0].behaviorHints.notWebReady,
    true
  );
});
