'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createUpornia = require('./upornia');
const { assertPlayableStreams } = require('./live-test-helpers');

test(
  'Upornia live newest, search, category, metadata and MP4 integration',
  { skip: process.env.LIVE_PROVIDER_TESTS !== 'true' },
  async () => {
    const provider = createUpornia();

    const newest = await provider.handleCatalog({
      id: 'upornia',
      type: 'movie',
      extra: { sort: 'Newest' },
    });
    assert.ok(newest.metas.length > 0, 'Upornia newest catalog returned no videos');

    const pageTwo = await provider.handleCatalog({
      id: 'upornia',
      type: 'movie',
      extra: { sort: 'Newest', skip: 36 },
    });
    assert.ok(pageTwo.metas.length > 0, 'Upornia page 2 returned no videos');
    assert.notEqual(pageTwo.metas[0].id, newest.metas[0].id);

    const search = await provider.handleCatalog({
      id: 'upornia',
      type: 'movie',
      extra: { search: 'amateur' },
    });
    assert.ok(search.metas.length > 0, 'Upornia search returned no videos');

    const category = await provider.handleCatalog({
      id: 'upornia',
      type: 'movie',
      extra: { genre: 'HD' },
    });
    assert.ok(category.metas.length > 0, 'Upornia HD category returned no videos');

    const videoUrl =
      'https://www.upornia.com/videos/6292023/shameless-whore-mind-blowing-porn/';
    const metadata = await provider.getMetadata({ id: videoUrl });
    assert.ok(metadata.name, 'Upornia metadata title is missing');
    assert.equal(metadata.id, videoUrl);

    const result = await provider.processStreams({ id: videoUrl });
    assertPlayableStreams(result.streams, 'Upornia');
    for (const stream of result.streams) {
      const url = new URL(stream.url);
      assert.equal(url.hostname, 'www.upornia.com');
      assert.match(url.pathname, /\.mp4\/?$/i);
      assert.ok(url.search, 'Signed media query is missing');
      assert.equal(stream.behaviorHints?.notWebReady, true);
      assert.equal(
        stream.behaviorHints?.proxyHeaders?.request?.Referer,
        videoUrl
      );
      assert.equal(
        stream.behaviorHints?.proxyHeaders?.request?.Origin,
        'https://www.upornia.com'
      );
    }
  }
);
