
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');

const provider = createEporner();

test('Eporner converts valid hashes correctly', () => {
  assert.equal(
    provider.hash('00000001000000020000000300000004'),
    '1234'
  );
});

test('Eporner rejects malformed hashes', () => {
  assert.equal(provider.hash('invalid-hash'), '');
  assert.equal(provider.hash('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), '');
});


test('Eporner selects DASH when HLS is unavailable', async () => {
  const result = await provider.selectSources({
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, 'https://cdn.example.com/video.mpd');
  assert.equal(result.streams[0].name, 'DASH');
});



test('Eporner rejects unsupported MP4 URL schemes', async () => {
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
  assert.equal(result.streams[0].url, 'https://cdn.example.com/video.mp4');
});


test('Eporner retains HLS, DASH and MP4 alternatives', async () => {
  const testProvider = createEporner();

  testProvider.getStreams = async () => ({
    streams: [{
      url: 'https://cdn.example.com/master.m3u8',
      name: 'HLS',
      type: 'movie',
    }],
  });

  const result = await testProvider.selectSources({
    hls: {
      auto: {
        src: 'https://cdn.example.com/master.m3u8',
      },
    },
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
    mp4: {
      high: {
        src: 'https://cdn.example.com/video.mp4',
        label: '1080p',
      },
    },
  });

  assert.equal(result.streams.length, 3);

    assert.deepEqual(
    result.streams.map(stream => stream.name),
    ['HLS', 'DASH', '1080p · MP4']
  );
});


test('Eporner preserves page HLS when API request fails', async () => {
  const testProvider = createEporner();

  testProvider.fetchHtml = async () => `
    <script>
      EP.video = {
        id: 123,
        hash: '0123456789abcdef0123456789abcdef'
      };
    </script>
    https://cdn.example.com/page.m3u8
  `;

  testProvider.parseVideoPage = () => ({
    extra: {
      videoId: '123',
      hash: '0123456789abcdef0123456789abcdef',
    },
  });

  testProvider.getStreams = async () => ({
    streams: [{
      url: 'https://cdn.example.com/page.m3u8',
      name: 'HLS',
      type: 'movie',
    }],
  });

  testProvider.fetchJson = async () => {
    throw new Error('API unavailable');
  };

  const result = await testProvider.processStreams({
    id: 'https://www.eporner.com/video-test/',
  });

  assert.equal(result.streams.length, 1);
  assert.equal(
    result.streams[0].url,
    'https://cdn.example.com/page.m3u8'
  );
});

test('Eporner retains DASH and MP4 when HLS extraction fails', async () => {
  const testProvider = createEporner();

  testProvider.getStreams = async () => {
    throw new Error('HLS unavailable');
  };

  const result = await testProvider.selectSources({
    hls: {
      auto: {
        src: 'https://cdn.example.com/master.m3u8',
      },
    },
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
    mp4: {
      high: {
        src: 'https://cdn.example.com/video.mp4',
        label: '1080p',
      },
    },
  });

  assert.deepEqual(
    result.streams.map(stream => stream.url),
    [
      'https://cdn.example.com/video.mpd',
      'https://cdn.example.com/video.mp4',
    ]
  );
});
