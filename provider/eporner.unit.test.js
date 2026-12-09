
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

test('Eporner selects DASH when HLS is unavailable', () => {
  const result = provider.selectSources({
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

test('Eporner rejects unsupported MP4 URL schemes', () => {
  const result = provider.selectSources({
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
