'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createPornhub = require('./pornhub');
const { assertPlayableStreams } = require('./live-test-helpers');

test(
  'Pornhub live catalog, search, category, metadata and HLS/MP4 integration',
  { skip: process.env.LIVE_PROVIDER_TESTS !== 'true' },
  async () => {
    const provider = createPornhub();

    const newest = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: {},
    });
    assert.ok(newest.metas.length > 0, 'Pornhub newest catalog returned no videos');
    assert.ok(newest.metas[0].poster, 'Pornhub catalog poster is missing');

    const pageTwo = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { skip: 36 },
    });
    assert.ok(pageTwo.metas.length > 0, 'Pornhub page 2 returned no videos');
    assert.notEqual(
      pageTwo.metas[0].id,
      newest.metas[0].id,
      'Pornhub page 2 repeated the first video'
    );

    const search = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { search: 'amateur' },
    });
    assert.ok(search.metas.length > 0, 'Pornhub search returned no videos');

    const category = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { genre: 'Anal' },
    });
    assert.ok(category.metas.length > 0, 'Pornhub category returned no videos');

    for (const genre of ['Hottest', 'Most Viewed', 'Top Rated', 'Longest', 'Featured']) {
      const feed = await provider.handleCatalog({
        id: 'pornhub',
        type: 'movie',
        extra: { genre },
      });
      assert.ok(feed.metas.length > 0, 'Pornhub ' + genre + ' feed returned no videos');
    }

    const college = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { genre: 'College (18+)' },
    });
    assert.ok(college.metas.length > 0, 'Pornhub College category route returned no videos');

    const deepthroat = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { genre: 'Deepthroat' },
    });
    assert.ok(deepthroat.metas.length > 0, 'Pornhub Deepthroat search route returned no videos');
    
    const ai = await provider.handleCatalog({
      id: 'pornhub',
      type: 'movie',
      extra: { genre: 'AI' },
    });
    assert.ok(ai.metas.length > 0, 'Pornhub AI search route returned no videos');


    const videoUrl =
      'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e';
    const metadata = await provider.getMetadata({ id: videoUrl });
    assert.ok(metadata.name, 'Pornhub metadata title is missing');
    assert.equal(metadata.id, videoUrl);

    const result = await provider.processStreams({ id: videoUrl });
    assertPlayableStreams(result.streams, 'Pornhub');
    const hls = result.streams.filter(stream => /HLS/i.test(stream.name));
    const mp4 = result.streams.filter(stream => /MP4/i.test(stream.name));
    assert.ok(hls.length > 0, 'Pornhub returned no HLS alternatives');
    assert.ok(mp4.length > 0, 'Pornhub returned no MP4 alternatives');

    const heights = result.streams.map(stream => Number(stream.height) || 0);
    assert.ok(
      Math.max(...heights) >= 1080,
      'Pornhub 1080p sample was not preserved'
    );
    assert.deepEqual(
      heights,
      [...heights].sort((a, b) => b - a),
      'Pornhub streams are not sorted best-first'
    );

    assert.ok(result.streams.every(stream => (
      stream.behaviorHints?.notWebReady === true &&
      stream.behaviorHints?.proxyHeaders?.request?.Referer === videoUrl &&
      stream.behaviorHints?.proxyHeaders?.request?.Origin === 'https://www.pornhub.org'
    )), 'Pornhub playback request headers are missing');
  }
);
