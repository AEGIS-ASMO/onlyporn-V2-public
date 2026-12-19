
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
      'https://cdn.example.com/master.m3u8',
      'https://cdn.example.com/video.mpd',
      'https://cdn.example.com/video.mp4',
    ]
  );
});

test('Eporner retains codec-specific H.265, VP9 and AV1 sources when the API exposes them', async () => {
  const testProvider = createEporner();

  const result = await testProvider.selectSources({
    h265: {
      auto: {
        src: 'https://cdn.example.com/1080p-h265.mp4',
        label: '1080p',
      },
    },
    vp9: {
      high: {
        src: 'https://cdn.example.com/720p-vp9.webm',
        label: '720p',
      },
    },
    av1: {
      auto: {
        src: 'https://cdn.example.com/2160p-av1.mp4',
        label: '2160p',
      },
    },
  });

  assert.deepEqual(
    result.streams.map(stream => stream.name),
    ['1080p · MP4 · H.265', '720p · WEBM · VP9', '2160p · MP4 · AV1']
  );
  assert.deepEqual(
    result.streams.map(stream => stream.resolution),
    ['1080p', '720p', '2160p']
  );
});

test('Eporner retains multiple HLS, DASH and MP4 entries from nested source groups', async () => {
  const testProvider = createEporner();
  testProvider.getStreams = async ({ videoPageUrl }) => ({
    streams: [{
      type: 'movie',
      url: videoPageUrl.replace('master', 'variant'),
      name: 'HLS',
      height: videoPageUrl.includes('1080') ? 1080 : 720,
    }],
  });

  const result = await testProvider.selectSources({
    hls: {
      auto: { src: 'https://cdn.example.com/master-1080.m3u8' },
      backup: { src: 'https://cdn.example.com/master-720.m3u8' },
    },
    dash: {
      auto: { src: 'https://cdn.example.com/manifest-1080p.mpd' },
      backup: { src: 'https://cdn.example.com/manifest-720p.mpd' },
    },
    mp4: {
      high: { src: 'https://cdn.example.com/video-1080p.mp4' },
      low: { src: 'https://cdn.example.com/video-480p.mp4' },
    },
  });

  assert.equal(result.streams.length, 6);
  assert.equal(result.streams.filter(stream => /HLS/.test(stream.name)).length, 2);
  assert.equal(result.streams.filter(stream => /DASH/.test(stream.name)).length, 2);
  assert.equal(result.streams.filter(stream => /MP4/.test(stream.name)).length, 2);
});

test('Eporner retains page HLS when playlist inspection returns no variants', async () => {
  const testProvider = createEporner();
  const pageUrl = 'https://www.eporner.com/video-test/';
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
  testProvider.getStreams = async () => ({ streams: [] });
  testProvider.fetchJson = async () => null;

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, 'https://cdn.example.com/page.m3u8');
  assert.equal(result.streams[0].name, 'HLS');
});

test('Eporner starts API-derived source expansion without waiting for page HLS inspection', async () => {
  const testProvider = createEporner();
  const pageUrl = 'https://www.eporner.com/video-parallel-test/';
  let finishPageHls;
  let pageHlsStarted = false;
  let apiSourceExpansionStarted = false;

  testProvider.fetchHtml = async () => (
    'https://cdn.example.com/page-parallel.m3u8'
  );
  testProvider.parseVideoPage = () => ({
    extra: {
      videoId: '123',
      hash: '0123456789abcdef0123456789abcdef',
    },
  });
  testProvider.getStreams = async () => {
    pageHlsStarted = true;
    return new Promise(resolve => {
      finishPageHls = () => resolve({ streams: [] });
    });
  };
  testProvider.fetchJson = async () => ({ sources: {} });
  testProvider.selectSources = async () => {
    apiSourceExpansionStarted = true;
    return { streams: [] };
  };

  const processing = testProvider.processStreams({ id: pageUrl });
  await new Promise(resolve => setImmediate(resolve));

  try {
    assert.equal(pageHlsStarted, true);
    assert.equal(apiSourceExpansionStarted, true);
  } finally {
    finishPageHls?.();
  }

  const result = await processing;
  assert.ok(result.streams.some(stream => stream.url === 'https://cdn.example.com/page-parallel.m3u8'));
});
