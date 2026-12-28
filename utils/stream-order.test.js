'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  getStreamFormat,
  getStreamHeight,
  orderStreams,
} = require('./stream-order');

test('stream ordering uses declared resolution before format preference', () => {
  const streams = [
    { name: 'HLS · 720p', url: 'https://cdn.example.com/720/index.m3u8', height: 720 },
    { name: 'MP4 · 1080p', url: 'https://cdn.example.com/1080.mp4', height: 1080 },
    { name: 'HLS · 1080p low bitrate', url: 'https://cdn.example.com/1080/index.m3u8', height: 1080, bandwidth: 900000 },
  ];

  assert.deepEqual(
    orderStreams(streams).map(stream => stream.name),
    ['HLS · 1080p low bitrate', 'MP4 · 1080p', 'HLS · 720p']
  );
});

test('stream ordering prefers HLS, then DASH, then MP4 at the same quality', () => {
  const streams = [
    { name: 'MP4 · 720p', url: 'https://cdn.example.com/720.mp4', height: 720 },
    { name: 'DASH · 720p', url: 'https://cdn.example.com/720.mpd', height: 720 },
    { name: 'HLS · 720p', url: 'https://cdn.example.com/720.m3u8', height: 720 },
  ];

  assert.deepEqual(
    orderStreams(streams).map(stream => getStreamFormat(stream)),
    ['hls', 'dash', 'mp4']
  );
});

test('stream ordering reads explicit quality labels without guessing from ID digits', () => {
  assert.equal(getStreamHeight({ name: '1080p · HLS', url: 'https://cdn.example.com/a.m3u8' }), 1080);
  assert.equal(getStreamHeight({ name: '1080 kbps', url: 'https://cdn.example.com/a.m3u8' }), 0);
  assert.equal(getStreamHeight({ name: '1080', url: 'https://cdn.example.com/a.m3u8' }), 0);
  assert.equal(getStreamHeight({ url: 'https://cdn.example.com/video-61016739.mp4' }), 0);
  assert.equal(getStreamHeight({ url: 'https://cdn.example.com/video-720p.mp4' }), 720);
  assert.equal(getStreamHeight({ url: 'https://cdn.example.com/video/1920x1080/master.m3u8' }), 1080);
});

test('stream ordering preserves original fields and stable order for equivalent candidates', () => {
  const first = { name: 'HLS', url: 'https://cdn.example.com/a.m3u8', custom: 'first' };
  const second = { name: 'HLS', url: 'https://cdn.example.com/b.m3u8', custom: 'second' };

  const ordered = orderStreams([first, second]);
  assert.equal(ordered[0], first);
  assert.equal(ordered[1], second);
  assert.equal(ordered[0].custom, 'first');
});


test('stream ordering compares measured bitrate before format at equal resolution', () => {
  const streams = [
    { name: 'HLS · 1080p', url: 'https://cdn.example.com/1080/master.m3u8', height: 1080, bandwidth: 1000000 },
    { name: 'MP4 · 1080p', url: 'https://cdn.example.com/1080/video.mp4', height: 1080, bandwidth: 8000000 },
    { name: 'DASH · 1080p', url: 'https://cdn.example.com/1080/manifest.mpd', height: 1080, averageBandwidth: 3000000 },
  ];

  assert.deepEqual(
    orderStreams(streams).map(stream => stream.name),
    ['MP4 · 1080p', 'DASH · 1080p', 'HLS · 1080p']
  );
});

test('stream ordering keeps format preference when equal-resolution bitrates are unavailable', () => {
  const streams = [
    { name: 'MP4 · 720p', url: 'https://cdn.example.com/720.mp4', height: 720 },
    { name: 'HLS · 720p', url: 'https://cdn.example.com/720/index.m3u8', height: 720 },
  ];

  assert.deepEqual(orderStreams(streams).map(stream => stream.name), [
    'HLS · 720p',
    'MP4 · 720p',
  ]);
});
