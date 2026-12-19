'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createTube8 = require('./tube8');
const { assertPlayableStreams } = require('./live-test-helpers');

test(
  'Tube8 live catalog, metadata and HLS/MP4 stream integration',
  { skip: process.env.LIVE_PROVIDER_TESTS !== 'true' },
  async () => {
    const provider = createTube8();
    const catalog = await provider.handleCatalog({
      id: 'tube8',
      type: 'movie',
      extra: { sort: 'Newest' },
    });

    assert.ok(Array.isArray(catalog.metas));
    assert.ok(catalog.metas.length > 0, 'Tube8 newest catalog returned no videos');

    const nextPage = await provider.handleCatalog({
      id: 'tube8',
      type: 'movie',
      extra: { sort: 'Newest', skip: 36 },
    });
    assert.ok(nextPage.metas.length > 0, 'Tube8 page-2 pagination returned no videos');
    assert.notEqual(
      nextPage.metas[0].id,
      catalog.metas[0].id,
      'Tube8 page-2 pagination repeated the first video'
    );

    const search = await provider.handleCatalog({
      id: 'tube8',
      type: 'movie',
      extra: { search: 'wife' },
    });
    assert.ok(search.metas.length > 0, 'Tube8 search returned no videos');

    const genre = await provider.handleCatalog({
      id: 'tube8',
      type: 'movie',
      extra: { genre: 'Double Penetration' },
    });
    assert.ok(genre.metas.length > 0, 'Tube8 category catalog returned no videos');

    const videoUrl = 'https://www.tube8.es/porn-video/318448501/';
    const metadata = await provider.getMetadata({ id: videoUrl });
    assert.ok(metadata);
    assert.equal(metadata.id, videoUrl);
    assert.ok(metadata.name, 'Tube8 metadata title is missing');

    const result = await provider.processStreams({ id: videoUrl });
    assertPlayableStreams(result.streams, 'Tube8');
    const hls = result.streams.filter(stream => /HLS/i.test(stream.name));
    const mp4 = result.streams.filter(stream => /MP4/i.test(stream.name));
    assert.ok(hls.length > 0, 'Tube8 returned no HLS alternatives');
    assert.ok(mp4.length > 0, 'Tube8 returned no MP4 alternatives');

    const heights = result.streams.map(stream => Number(stream.height) || 0);
    assert.ok(Math.max(...heights) >= 1080, 'Tube8 1080p sample variant was not retained');
    assert.deepEqual(
      heights,
      [...heights].sort((a, b) => b - a),
      'Tube8 stream alternatives are not sorted best-first'
    );

    assert.ok(result.streams.every(stream => (
      stream.behaviorHints?.proxyHeaders?.request?.Referer === videoUrl &&
      stream.behaviorHints?.proxyHeaders?.request?.Origin === 'https://www.tube8.es'
    )), 'Tube8 playback request headers are missing');
  }
);
