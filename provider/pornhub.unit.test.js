'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createPornhub = require('./pornhub');

const provider = createPornhub();

test('Pornhub normalizes supported video pages and rejects untrusted URLs', () => {
  assert.equal(provider.activate('pornhub'), true);
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e'
    ),
    'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e'
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.com/view_video.php?viewkey=Abc123_X'
    ),
    'https://www.pornhub.org/view_video.php?viewkey=Abc123_X'
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://outside.example/view_video.php?viewkey=6b19cf6a1960e'
    ),
    null
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.org/view_video.php?viewkey=bad'
    ),
    null
  );
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
});

test('Pornhub keeps selected categories first and sorting pages at the bottom of one selector', () => {
  assert.equal(provider.limit, 36);
  assert.equal(provider.getInitialUrl(), 'https://www.pornhub.org/video?o=cm');
  assert.equal(
    provider.handleSort({ extra: {} }),
    'https://www.pornhub.org/video?o=cm',
    'Homepage should default to Newest without a Newest selector option'
  );
  assert.equal(
    provider.handleSearch({ extra: { search: 'amateur couple' } }),
    'https://www.pornhub.org/video/search?search=amateur+couple'
  );

  const selectedCategories = [
    "18–25",
    "Amateur",
    "Asian",
    "BBW",
    "Big Dick",
    "Blonde",
    "Bukkake",
    "Celebrity",
    "Compilation",
    "Cuckold",
    "Deepthroat",
    "Feet",
    "Fingering",
    "Funny",
    "German",
    "Japanese",
    "Parody",
    "POV",
    "Role Play",
    "Russian",
    "Threesome",
    "Verified Amateurs",
    "60FPS",
    "Anal",
    "Babe",
    "Big Tits",
    "Blowjob",
    "British",
    "Cartoon",
    "Cosplay",
    "Cumshot",
    "Gaming",
    "Hentai",
    "Handjob",
    "Interracial",
    "Korean",
    "Massage",
    "MILF",
    "Old/Young (18+)",
    "Public",
    "Reality",
    "Romantic",
    "School (18+)",
    "Verified Couples",
    "Toys",
    "Squirt",
    "AI",
    "Babysitter (18+)",
    "Big Ass",
    "Brunette",
    "College (18+)",
    "Creampie",
    "Czech",
    "Euro",
    "Double Penetration",
    "Exclusive",
    "French",
    "Gangbang",
    "Hardcore",
    "Italian",
    "Latina",
    "Masturbation",
    "Orgy",
    "Pornstar",
    "Pussy Licking",
    "Red Head",
    "Rough Sex",
    "Step Fantasy",
    "Transgender",
    "Verified Models",
    "Webcam",
    "Casting"
  ];
  const sortOptions = ['Hottest', 'Most Viewed', 'Top Rated', 'Longest', 'Featured'];
  const catalog = require('../catalog/pornhub.json');
  const genreExtra = catalog.extra.find(extra => extra.name === 'genre');
  assert.ok(genreExtra);
  assert.deepEqual(genreExtra.options, [...selectedCategories, ...sortOptions]);

  const categoryIds = {
    "18–25": "37",
    "Amateur": "3",
    "Asian": "1",
    "BBW": "6",
    "Big Dick": "7",
    "Blonde": "9",
    "Bukkake": "14",
    "Celebrity": "12",
    "Compilation": "57",
    "Cuckold": "242",
    "Feet": "93",
    "Fingering": "592",
    "Funny": "32",
    "German": "95",
    "Japanese": "111",
    "Parody": "201",
    "POV": "41",
    "Role Play": "81",
    "Russian": "99",
    "Threesome": "65",
    "Verified Amateurs": "138",
    "60FPS": "105",
    "Anal": "35",
    "Babe": "5",
    "Big Tits": "8",
    "Blowjob": "13",
    "British": "96",
    "Cartoon": "86",
    "Cosplay": "241",
    "Cumshot": "16",
    "Gaming": "881",
    "Hentai": "36",
    "Handjob": "20",
    "Interracial": "25",
    "Korean": "103",
    "Massage": "78",
    "MILF": "29",
    "Old/Young (18+)": "181",
    "Public": "24",
    "Reality": "31",
    "Romantic": "522",
    "School (18+)": "88",
    "Verified Couples": "482",
    "Toys": "23",
    "Squirt": "69",
    "Babysitter (18+)": "89",
    "Big Ass": "4",
    "Brunette": "11",
    "Creampie": "15",
    "Czech": "100",
    "Euro": "55",
    "Double Penetration": "72",
    "Exclusive": "115",
    "French": "94",
    "Gangbang": "80",
    "Hardcore": "21",
    "Italian": "97",
    "Latina": "26",
    "Masturbation": "22",
    "Orgy": "2",
    "Pornstar": "30",
    "Pussy Licking": "131",
    "Red Head": "42",
    "Rough Sex": "67",
    "Step Fantasy": "444",
    "Transgender": "83",
    "Verified Models": "139",
    "Webcam": "61",
    "Casting": "90"
  };
  for (const [genre, id] of Object.entries(categoryIds)) {
    const url = new URL(provider.handleGenre({ extra: { genre } }));
    assert.equal(url.searchParams.get('c'), id, genre + ' category ID changed');
    assert.equal(url.searchParams.get('o'), 'cm', genre + ' should default to Newest');
  }

  const specialCategoryRoutes = {
    AI: 'https://www.pornhub.org/video/search?search=ai&o=mr',
    Deepthroat: 'https://www.pornhub.org/video/search?search=deepthroat&o=mr',
    'College (18+)': 'https://www.pornhub.org/categories/college?o=cm',
  };
  for (const [genre, expectedUrl] of Object.entries(specialCategoryRoutes)) {
    assert.equal(
      provider.handleGenre({ extra: { genre } }),
      expectedUrl,
      genre + ' should use its route-appropriate default sorting'
    );
  }

  const expectedSortRoutes = {
    Hottest: 'https://www.pornhub.org/video?o=ht',
    'Most Viewed': 'https://www.pornhub.org/video?o=mv',
    'Top Rated': 'https://www.pornhub.org/video?o=tr',
    Longest: 'https://www.pornhub.org/video?o=lg',
    Featured: 'https://www.pornhub.org/video',
  };
  for (const [genre, expectedUrl] of Object.entries(expectedSortRoutes)) {
    assert.equal(
      provider.handleGenre({ extra: { genre } }),
      expectedUrl,
      genre + ' sorting page route changed'
    );
  }

  assert.equal(
    provider.handleGenre({ extra: { genre: 'not-a-category' } }),
    provider.getInitialUrl()
  );

  const { catalogs } = require('../catalog');
  const pornhubCatalogs = catalogs.filter(item => item.id === 'pornhub');
  assert.equal(pornhubCatalogs.length, 1, 'Pornhub must remain a single catalog');
  assert.equal(
    catalogs.some(item => item.id.startsWith('pornhub.') || item.id.startsWith('ph.')),
    false,
    'Sorting pages must not be separate catalogs'
  );
  assert.equal(catalog.extra.some(extra => extra.name === 'sort'), false);
});test('Pornhub parses only main category and search result cards with thumbnails', () => {
  const html = [
    '<ul id="hottestMenuSection" class="dropdownHottestVideos videos">',
    '<li class="pcVideoListItem"><a class="linkVideoThumb" href="/view_video.php?viewkey=sidebar123">',
    '<img src="https://pix-cdn77.phncdn.com/sidebar.jpg" alt="Sidebar item"></a></li></ul>',
    '<ul id="videoCategory" class="videos search-video-thumbs">',
    '<li class="pcVideoListItem" id="v123"><a class="linkVideoThumb" title="Main result" href="/view_video.php?viewkey=main123">',
    '<img src="https://pix-cdn77.phncdn.com/main.jpg" alt="Main result"></a><div class="title">Main result</div></li>',
    '<li class="pcVideoListItem"><a class="linkVideoThumb" title="Second result" href="/view_video.php?viewkey=second123">',
    '<img data-image="https://pix-cdn77.phncdn.com/second.jpg?hash=token" alt="Second result"></a></li></ul>',
    '<ul id="videoSearchResult"><li class="pcVideoListItem">',
    '<a class="linkVideoThumb" href="/view_video.php?viewkey=search123" title="Search result">',
    '<img src="https://pix-cdn77.phncdn.com/search.jpg" alt="Search result"></a></li></ul>',
  ].join('');

  const metas = provider.getCatalogMetas(
    html,
    'https://www.pornhub.org/video?o=cm'
  );
  assert.deepEqual(metas.map(item => item.name), [
    'Main result',
    'Second result',
  ]);
  assert.equal(
    metas[0].id,
    'https://www.pornhub.org/view_video.php?viewkey=main123'
  );
  assert.equal(metas[0].poster, 'https://pix-cdn77.phncdn.com/main.jpg');
  assert.equal(
    metas[1].poster,
    'https://pix-cdn77.phncdn.com/second.jpg?hash=token'
  );

  const search = provider.getCatalogMetas(
    html,
    'https://www.pornhub.org/video/search?search=amateur'
  );
  assert.deepEqual(search.map(item => item.name), ['Search result']);
});

test('Pornhub combines source pages for skip pagination without duplicate recommendations', async () => {
  const testProvider = createPornhub();
  const makePage = ids => (
    '<ul id="hottestMenuSection"><li class="pcVideoListItem">' +
    '<a class="linkVideoThumb" href="/view_video.php?viewkey=side123" title="Sidebar">' +
    '<img src="https://pix-cdn77.phncdn.com/side.jpg"></a></li></ul>' +
    '<ul id="videoCategory">' +
    ids.map(id => (
      '<li class="pcVideoListItem"><a class="linkVideoThumb" ' +
      'href="/view_video.php?viewkey=' + id + '" title="Video ' + id + '">' +
      '<img src="https://pix-cdn77.phncdn.com/' + id + '.jpg"></a></li>'
    )).join('') +
    '</ul>'
  );

  const first = Array.from(
    { length: 30 },
    (_, i) => 'first' + String(i).padStart(3, '0')
  );
  const second = Array.from(
    { length: 40 },
    (_, i) => 'second' + String(i).padStart(3, '0')
  );
  const requested = [];

  testProvider.fetchHtml = async url => {
    requested.push(url);
    return new URL(url).searchParams.get('page') === '2'
      ? makePage(second)
      : makePage(first);
  };

  const result = await testProvider.handleCatalog({
    id: 'pornhub',
    type: 'movie',
    extra: { sort: 'Newest', skip: 28 },
  });

  assert.equal(result.metas.length, 42);
  assert.equal(
    result.metas[0].id,
    'https://www.pornhub.org/view_video.php?viewkey=first028'
  );
  assert.equal(
    result.metas[2].id,
    'https://www.pornhub.org/view_video.php?viewkey=second000'
  );
  assert.equal(
    result.metas[41].id,
    'https://www.pornhub.org/view_video.php?viewkey=second039'
  );
  assert.deepEqual(requested, [
    'https://www.pornhub.org/video?o=cm',
    'https://www.pornhub.org/video?o=cm&page=2',
    'https://www.pornhub.org/video?o=cm&page=3',
  ]);
});

test('Pornhub parses Open Graph metadata, descriptions, poster and tags', () => {
  const id = 'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="Sample Video | Pornhub">',
      '<meta property="og:image" content="https://pix-cdn77.phncdn.com/poster.jpg">',
      '<meta property="og:description" content="A sample description">',
      '<meta name="keywords" content="amateur, sample tag">',
    ].join(''),
  });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample Video');
  assert.equal(result.poster, 'https://pix-cdn77.phncdn.com/poster.jpg');
  assert.equal(result.background, 'https://pix-cdn77.phncdn.com/poster.jpg');
  assert.match(result.description, /sample description/);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
});

test('Pornhub extracts direct HLS sources and the MP4 media API endpoint safely', () => {
  const html =
    '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"hls","quality":"1080p","videoUrl":"https://ev-h.phncdn.com/hls/sample/1080P_4000K_video.mp4/master.m3u8","remote":true},' +
    '{"format":"hls","quality":"720p","videoUrl":"https://ev-h.phncdn.com/hls/sample/720P_4000K_video.mp4/master.m3u8","remote":true},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=test","remote":true}' +
    ']};</script>';

  const sources = provider.extractMediaSources(
    html,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );

  assert.deepEqual(sources.hls.map(item => item.height), [1080, 720]);
  assert.equal(sources.mp4Endpoints.length, 1);
  assert.equal(
    sources.mp4Endpoints[0],
    'https://www.pornhub.org/video/get_media?session=test'
  );
  assert.equal(sources.mp4.length, 0);

  const unsafe =
    '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"hls","videoUrl":"https://outside.example/master.m3u8"},' +
    '{"format":"mp4","videoUrl":"https://outside.example/video.mp4"},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media","remote":true},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?x=1","remote":false}' +
    ']};</script>';

  const rejected = provider.extractMediaSources(
    unsafe,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );
  assert.equal(rejected.hls.length, 0);
  assert.equal(rejected.mp4.length, 0);
  assert.equal(rejected.mp4Endpoints.length, 0);
});

test('Pornhub accepts only trusted CDN variants with real media formats and quality labels', () => {
  const variants = provider.parseApiVariants([
    { quality: '1080p', videoUrl: 'https://ev.phncdn.com/videos/sample/1080P_video.mp4' },
    { quality: '720', videoUrl: 'https://ev.phncdn.com/videos/sample/720P_video.mp4' },
    { quality: '480', videoUrl: 'https://outside.example/videos/480P_video.mp4' },
    { quality: '360', videoUrl: 'https://ev.phncdn.com/videos/sample/360P_video.m3u8' },
    { quality: '240', videoUrl: 'http://ev.phncdn.com/videos/sample/240P_video.mp4' },
  ], 'mp4');

  assert.equal(variants.length, 2);
  assert.deepEqual(variants.map(item => item.height), [1080, 720]);
});

test('Pornhub preserves HLS and MP4 alternatives with quality labels and playback headers', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=sample123';
  const hlsSources = [1080, 720, 480, 240].map(height => ({
    url: 'https://ev-h.phncdn.com/hls/sample/' + height +
      'P_video.mp4/master.m3u8',
    height,
  }));
  const mp4Sources = [1080, 720, 480, 240].map(height => ({
    quality: height + 'p',
    videoUrl: 'https://ev.phncdn.com/videos/sample/' +
      height + 'P_video.mp4',
  }));

  const definitions = hlsSources.map(source => JSON.stringify({
    format: 'hls',
    videoUrl: source.url,
    remote: true,
  })).join(',');

  const pageHtml =
    '<script>playerConfig = {"mediaDefinitions":[' +
    definitions +
    ',{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=test","remote":true}]};</script>';

  testProvider.fetchHtml = async (url, options = {}) => {
    if (url === pageUrl) return pageHtml;
    assert.equal(options.headers.Referer, pageUrl);
    const height = hlsSources.find(source => source.url === url)?.height || 0;
    return '#EXTM3U\n#PLAYLIST-HEIGHT:' + height + '\n';
  };

  testProvider.fetchJson = async (url, options = {}) => {
    assert.equal(
      url,
      'https://www.pornhub.org/video/get_media?session=test'
    );
    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.pornhub.org');
    return mp4Sources;
  };

  testProvider.parseM3u8 = content => {
    const height = Number(content.match(/#PLAYLIST-HEIGHT:(\d+)/)?.[1]);
    return height ? [{
      type: 'movie',
      url: 'variant-' + height + '.m3u8',
      name: height + 'p',
      height,
      resolution: height + 'p',
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 8);
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [1080, 1080, 720, 720, 480, 480, 240, 240]
  );
  assert.match(result.streams[0].name, /Pornhub.*HLS.*1080p/);
  assert.match(result.streams[1].name, /Pornhub.*MP4.*1080p/);
  assert.ok(result.streams.every(stream => (
    stream.behaviorHints.notWebReady === true &&
    stream.behaviorHints.proxyHeaders.request.Referer === pageUrl &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://www.pornhub.org'
  )));
  assert.equal(
    result.streams[0].url,
    'https://ev-h.phncdn.com/hls/sample/1080P_video.mp4/variant-1080.m3u8'
  );
});

test('Pornhub single-catalog manifest remains below the Stremio 8 KB limit', () => {
  const { catalogs: allCatalogs } = require('../catalog');
  const packageInfo = require('../package.json');
  const manifest = {
    id: 'org.masterchief.onlyporn',
    version: packageInfo.version,
    name: 'OnlyPorn',
    description: packageInfo.description,
    icon: 'https://raw.githubusercontent.com/Mast3rCh1ef/addon-asset/main/op.png',
    background:
      'https://cdni.pornpics.com/1280/5/188/87261714/87261714_013_3f11.jpg',
    resources: ['catalog', 'stream', 'meta'],
    types: ['movie'],
    catalogs: allCatalogs,
    behaviorHints: { adult: true },
  };
  const manifestSize = Buffer.byteLength(JSON.stringify(manifest));
  assert.ok(
    manifestSize < 8 * 1024,
    'Manifest is ' + manifestSize + ' bytes; Stremio SDK limit is 8192 bytes'
  );
});

test('Pornhub retains explicitly declared DASH and WebM source alternatives', () => {
  const html = '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"dash","videoUrl":"https://ev.phncdn.com/video/manifest-1080p.mpd","remote":true},' +
    '{"format":"webm","videoUrl":"https://ev.phncdn.com/video/video-720p.webm","remote":true},' +
    '{"format":"webm","videoUrl":"https://outside.example/video-480p.webm","remote":true}' +
    ']};</script>';

  const sources = provider.extractMediaSources(
    html,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );

  assert.deepEqual(sources.dash.map(item => item.height), [1080]);
  assert.deepEqual(sources.webm.map(item => item.height), [720]);
});

test('Pornhub includes direct DASH and WebM fallbacks when player definitions expose them', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=sample123';
  testProvider.fetchHtml = async url => {
    assert.equal(url, pageUrl);
    return '<script>playerConfig = {"mediaDefinitions":[' +
      '{"format":"dash","videoUrl":"https://ev.phncdn.com/video/manifest-1080p.mpd","remote":true},' +
      '{"format":"webm","videoUrl":"https://ev.phncdn.com/video/video-720p.webm","remote":true}' +
      ']};</script>';
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 2);
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.match(result.streams[0].name, /DASH/);
  assert.match(result.streams[1].name, /WEBM/);
});

test('Pornhub starts independent HLS playlist inspection before awaiting the MP4 API', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=paralleltest';
  let hlsInspectionStarted = false;

  testProvider.fetchHtml = async url => {
    if (url === pageUrl) {
      return '<script>playerConfig = {"mediaDefinitions":[' +
        '{"format":"hls","videoUrl":"https://ev-h.phncdn.com/hls/sample/master.m3u8","remote":true},' +
        '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=parallel","remote":true}' +
        ']};</script>';
    }

    hlsInspectionStarted = true;
    return '#EXTM3U\n#EXTINF:10,\nsegment.ts\n';
  };

  testProvider.fetchJson = async () => {
    assert.equal(
      hlsInspectionStarted,
      true,
      'HLS inspection should already be running while the independent API request starts'
    );
    return [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.ok(result.streams.some(stream => stream.url.endsWith('/master.m3u8')));
});
