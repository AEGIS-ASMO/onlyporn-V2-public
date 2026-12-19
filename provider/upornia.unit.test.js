'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createUpornia = require('./upornia');

const provider = createUpornia();
const samplePage =
  'https://www.upornia.com/videos/6292023/shameless-whore-mind-blowing-porn/';

function encodeGe(value) {
  const alphabet =
    'АВСDЕFGHIJKLМNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,~';
  const bytes = Buffer.from(value, 'latin1');
  let result = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? bytes[index + 1] : 0;
    const third = hasThird ? bytes[index + 2] : 0;

    const a = first >> 2;
    const b = ((first & 3) << 4) | (second >> 4);
    const c = hasSecond ? (((second & 15) << 2) | (third >> 6)) : 64;
    const d = hasThird ? (third & 63) : 64;

    result += alphabet[a] + alphabet[b] + alphabet[c] + alphabet[d];
  }

  return result;
}

test('Upornia normalizes only valid Upornia video URLs', () => {
  assert.equal(provider.activate('upornia'), true);
  assert.equal(provider.activate(samplePage), true);
  assert.equal(provider.activate('https://example.com/videos/6292023/sample/'), false);

  assert.equal(provider.normalizePageUrl(samplePage), samplePage);
  assert.equal(
    provider.normalizePageUrl('https://upornia.com/videos/6292023/sample'),
    'https://www.upornia.com/videos/6292023/sample/'
  );
  assert.equal(provider.normalizePageUrl('https://example.com/videos/6292023/sample/'), null);
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
  assert.equal(provider.normalizePageUrl('https://www.upornia.com/watch/6292023/'), null);
});

test('Upornia builds the observed newest, search, category and page routes', () => {
  assert.equal(provider.limit, 36);
  assert.equal(
    provider.getCatalogApiUrl({ page: 1 }),
    'https://www.upornia.com/api/json/videos2/86400/str/latest-updates/36/..1.all...json'
  );
  assert.equal(
    provider.getCatalogApiUrl({ page: 2, sort: 'Top Rated' }),
    'https://www.upornia.com/api/json/videos2/86400/str/top-rated/36/..2.all...json'
  );
  assert.equal(
    provider.getCatalogApiUrl({ page: 1, genre: 'HD' }),
    'https://www.upornia.com/api/json/videos2/86400/str/latest-updates/36/categories.hd.1.all...json'
  );
  assert.equal(
    provider.getCatalogApiUrl({ page: 2, genre: 'Big Ass' }),
    'https://www.upornia.com/api/json/videos2/86400/str/latest-updates/36/categories.big-butt.2.all...json'
  );
  assert.equal(
    provider.getCatalogApiUrl({ page: 2, search: 'amateur wife' }),
    'https://www.upornia.com/api/videos2.php?params=86400/str/relevance/36/search..2.all..&s=amateur%20wife'
  );
});

test('Upornia maps listing records into safe Stremio previews', () => {
  const result = provider.parseCatalogVideo({
    video_id: '6308736',
    title: 'Example Listing Video',
    dir: 'example-listing-video',
    duration: '08:00',
    // The live videos2 catalog API uses `scr` for its thumbnail.
    scr: '//tn.upornia.com/contents/videos_screenshots/6300000/6308736/360x240/1.jpg',
  });

  assert.ok(result);
  assert.equal(result.id, 'https://www.upornia.com/videos/6308736/example-listing-video/');
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Example Listing Video');
  assert.equal(
    result.poster,
    'https://tn.upornia.com/contents/videos_screenshots/6300000/6308736/360x240/1.jpg'
  );

  assert.equal(provider.parseCatalogVideo({
    video_id: 'bad', title: 'Invalid ID', dir: 'invalid',
  }), null);

  assert.equal(provider.parseCatalogVideo({
    video_id: '123', title: '', dir: 'empty-title',
  }), null);
});

test('Upornia builds metadata buckets and parses categories and tags', () => {
  assert.equal(
    provider.getMetadataApiUrl('6292023'),
    'https://www.upornia.com/api/json/video/86400/6000000/6292000/6292023.json'
  );
  assert.equal(provider.getMetadataApiUrl('../bad'), null);

  const result = provider.parseMetadataVideo({
    video_id: '6292023',
    dir: 'sample-video',
    title: 'Sample Video',
    description: 'A sample description',
    thumb: '/contents/videos_screenshots/6292000/6292023/360x240/1.jpg',
    categories: {
      47: { title: 'HD', dir: 'hd' },
      48: { title: 'Amateur', dir: 'amateur' },
    },
    tags: {
      1: { title: 'Outdoor', dir: 'outdoor' },
      2: { title: 'HD', dir: 'hd' },
    },
  }, samplePage);

  assert.equal(result.id, 'https://www.upornia.com/videos/6292023/sample-video/');
  assert.equal(result.name, 'Sample Video');
  assert.equal(result.description, 'A sample description');
  assert.deepEqual(result.genres, ['HD', 'Amateur', 'Outdoor']);
  assert.match(result.poster, /tn\.upornia\.com|www\.upornia\.com/);
});

test("Upornia reproduces the current site's custom decoder", () => {
  const url =
    '/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture&br=720';
  const encoded = encodeGe(url);

  assert.equal(provider.decodeVideoUrl(encoded), url);
  assert.equal(
    provider.resolveMediaUrl(encoded),
    'https://www.upornia.com' + url
  );
  assert.equal(provider.decodeVideoUrl(''), null);
  assert.equal(provider.decodeVideoUrl('***'), null);
});

test('Upornia accepts only signed same-site get_file MP4 URLs', () => {
  const accepted = encodeGe(
    '/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture'
  );
  const foreign = encodeGe(
    'https://outside.example/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture'
  );
  const noQuery = encodeGe('/get_file/7/test/6292000/6292023/6292023.mp4/');
  const wrongPath = encodeGe('/other/6292023.mp4/?token=fixture');

  assert.ok(provider.resolveMediaUrl(accepted));
  assert.equal(provider.resolveMediaUrl(foreign), null);
  assert.equal(provider.resolveMediaUrl(noQuery), null);
  assert.equal(provider.resolveMediaUrl(wrongPath), null);
});

test('Upornia preserves valid MP4 alternatives and sorts explicit quality/defaults', () => {
  const payload = [
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/720/6292000/6292023/720.mp4/?token=720'),
      quality: '720',
      is_default: 0,
    },
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/default/6292000/6292023/default.mp4/?token=default'),
      is_default: 1,
    },
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/1080/6292000/6292023/1080.mp4/?token=1080'),
      quality: '1080',
      is_default: 0,
    },
    {
      format: '.m3u8',
      video_url: encodeGe('/get_file/7/hls/6292000/6292023/master.m3u8/?token=hls'),
    },
    {
      format: '.mp4',
      video_url: encodeGe('https://outside.example/get_file/7/x/1/2/3.mp4/?token=x'),
    },
  ];

  const sources = provider.parsePlayerSources(payload);

  assert.equal(sources.length, 3);
  assert.deepEqual(sources.map(source => source.height), [1080, 720, null]);
  assert.equal(sources[2].isDefault, true);
});

test('Upornia player stream includes source-site playback headers and no guessed quality', async () => {
  const testProvider = createUpornia();
  const requests = [];

  testProvider.fetchJson = async (url, options) => {
    requests.push({ url, options });
    return [{
      format: '.mp4',
      video_url: encodeGe(
        '/get_file/7/default/6292000/6292023/6292023.mp4/?token=fixture'
      ),
      is_default: 1,
      c: 'memc',
    }];
  };

  const result = await testProvider.processStreams({ id: samplePage });

  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    'https://www.upornia.com/api/videofile.php?video_id=6292023&lifetime=86400'
  );
  assert.equal(requests[0].options.headers.Referer, samplePage);

  // The fetchJson stub intercepts before the provider's request-header wrapper.
  // Verify the wrapper's defaults directly, while the stream hints are checked below.
  const sourceHeaders = testProvider.requestHeaders(samplePage);
  assert.equal(sourceHeaders['User-Agent'],
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36');
  assert.equal(sourceHeaders.Referer, samplePage);
  assert.equal(sourceHeaders.Origin, 'https://www.upornia.com');

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, 'Upornia · MP4');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
  assert.equal(result.streams[0].url.includes('token=fixture'), true);
  assert.equal(result.streams[0].behaviorHints.notWebReady, true);

  assert.deepEqual(result.streams[0].behaviorHints.proxyHeaders.request, {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
    Referer: samplePage,
    Origin: 'https://www.upornia.com',
    Accept: '*/*',
  });
});

test('Upornia handleCatalog fetches the requested API page', async () => {
  const testProvider = createUpornia();
  const requests = [];

  testProvider.fetchJson = async (url, options) => {
    requests.push({ url, options });
    return {
      total_count: '2',
      videos: [
        { video_id: '6308736', title: 'Newest Sample One', dir: 'newest-sample-one' },
        { video_id: '6310732', title: 'Newest Sample Two', dir: 'newest-sample-two' },
      ],
    };
  };

  const result = await testProvider.handleCatalog({
    id: 'upornia',
    type: 'movie',
    extra: { sort: 'Newest', skip: 36 },
  });

  assert.equal(result.metas.length, 2);
  assert.equal(
    requests[0].url,
    'https://www.upornia.com/api/json/videos2/86400/str/latest-updates/36/..2.all...json'
  );
  assert.equal(requests[0].options.headers.Referer, 'https://www.upornia.com/');
});

test('Upornia getMetadata calls the app-derived metadata API', async () => {
  const testProvider = createUpornia();
  let requestedUrl = '';

  testProvider.fetchJson = async url => {
    requestedUrl = url;
    return {
      data: {
        video: {
          video_id: '6292023',
          dir: 'metadata-sample',
          title: 'Metadata Sample',
          thumb: '/contents/sample.jpg',
        },
      },
    };
  };

  const result = await testProvider.getMetadata({ id: samplePage });

  assert.equal(
    requestedUrl,
    'https://www.upornia.com/api/json/video/86400/6000000/6292000/6292023.json'
  );
  assert.equal(result.name, 'Metadata Sample');
  assert.equal(
    result.id,
    'https://www.upornia.com/videos/6292023/metadata-sample/'
  );
});
