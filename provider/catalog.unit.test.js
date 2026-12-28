'use strict';

const { describe } = require('node:test');

// Provider fixtures are grouped by concern, with one isolated setup per provider.

describe('Catalog and runtime contracts', () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const manifest = require('../manifest');
const { catalogs, catalogNames } = require('../catalog');
const Provider = require('./provider');
const { loadProvider } = require('./index');
test('catalog IDs, manifest entries and provider registrations remain one-to-one', () => {
  const catalogIds = catalogs.map(catalog => catalog.id);
  const catalogProviderNames = [...new Set(catalogIds.map(id => String(id).split('.')[0]))];
  const uniqueCatalogIds = new Set(catalogIds);
  const uniqueProviderNames = new Set(catalogNames);

  assert.equal(uniqueCatalogIds.size, catalogIds.length, 'Catalog IDs must be unique');
  assert.equal(uniqueProviderNames.size, catalogNames.length, 'Provider registrations must be unique');
  assert.deepEqual(
    catalogProviderNames.slice().sort(),
    [...uniqueProviderNames].sort(),
    'Every catalog must have exactly one provider registration and vice versa'
  );
  assert.deepEqual(
    manifest.catalogs.map(catalog => catalog.id).sort(),
    catalogIds.slice().sort(),
    'The runtime manifest must expose the complete catalog registry'
  );
});


test('every catalog resolves to its matching provider and declares only supported extras', () => {
  for (const catalog of catalogs) {
    assert.equal(catalog.type, Provider.TYPE, catalog.id + ': catalog type must match the provider type');

    const provider = loadProvider(catalog.id);
    assert.notEqual(provider, undefined, catalog.id + ': provider must resolve');
    assert.equal(
      provider.getName(),
      String(catalog.id).split('.')[0],
      catalog.id + ': catalog ID must resolve to the provider with the same name'
    );

    const extras = (catalog.extra || []).map(extra => extra.name);
    const supported = catalog.extraSupported || [];

    assert.equal(new Set(extras).size, extras.length, catalog.id + ': extra names must be unique');
    assert.equal(new Set(supported).size, supported.length, catalog.id + ': extraSupported names must be unique');
    assert.deepEqual(
      supported.slice().sort(),
      extras.slice().sort(),
      catalog.id + ': extraSupported must exactly match the advertised extra fields'
    );

    for (const extra of catalog.extra || []) {
      switch (extra.name) {
        case 'search':
          assert.equal(typeof provider.handleSearch, 'function', catalog.id + ': search needs a handler');
          break;
        case 'genre':
          assert.equal(typeof provider.handleGenre, 'function', catalog.id + ': genre needs a handler');
          break;
        case 'skip':
          assert.equal(typeof provider.handlePagination, 'function', catalog.id + ': skip needs pagination');
          break;
        case 'sort':
          assert.notEqual(
            provider.handleCatalog,
            Provider.prototype.handleCatalog,
            catalog.id + ': sort-enabled catalogs must implement sort-aware catalog handling'
          );
          assert.ok(
            typeof provider.handleSort === 'function' ||
            typeof provider.getSortToken === 'function' ||
            typeof provider.getCatalogApiUrl === 'function',
            catalog.id + ': sort-enabled providers must expose a sort-routing implementation'
          );
          break;
        default:
          assert.fail(catalog.id + ': unrecognized catalog extra "' + extra.name + '"');
      }

      if (Array.isArray(extra.options)) {
        assert.ok(
          extra.options.every(option => typeof option === 'string' && option.trim()),
          catalog.id + ': extra options must be non-empty strings'
        );
        assert.equal(
          new Set(extra.options.map(option => option.toLowerCase())).size,
          extra.options.length,
          catalog.id + ': extra options must not contain case-insensitive duplicates'
        );
      }
    }
  }
});

});

describe('Manifest size contract', () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const manifest = require('../manifest');
test('The runtime addon manifest stays below the Stremio 8 KB limit', () => {
  const manifestSize = Buffer.byteLength(JSON.stringify(manifest), 'utf8');

  assert.ok(
    manifestSize < 8 * 1024,
    `Manifest is ${manifestSize} bytes; Stremio SDK limit is 8192 bytes`
  );
});

});

describe('Cross-provider catalog pagination contracts', () => {
  const { test } = require('node:test');
  const assert = require('node:assert/strict');
  const { catalogs, catalogNames } = require('../catalog');
  const { loadProvider } = require('./index');

test('all registered providers build safe pagination routes for their advertised filters', () => {
  const providerByName = new Map();
  for (const catalog of catalogs) {
    const name = String(catalog.id).split('.')[0];
    if (!providerByName.has(name)) providerByName.set(name, loadProvider(catalog.id));
  }
  assert.deepEqual([...providerByName.keys()].sort(), [...catalogNames].sort(),
    'Every registered provider must have a catalog pagination contract');
  for (const [name, provider] of providerByName) {
    const catalog = catalogs.find(item => String(item.id).split('.')[0] === name);
    assert.ok(catalog, name + ': catalog definition is missing');
    assert.equal(provider.getName(), name, name + ': resolved provider name mismatch');
    const initial = new URL(provider.getInitialUrl(catalog.id), provider.baseUrl);
    const routes = [{label:'initial catalog', url:initial.href}];
    const supported = catalog.extraSupported || [];
    if (supported.includes('search')) {
      const route = provider.handleSearch({type:catalog.type,id:catalog.id,extra:{search:'pagination contract'}});
      routes.push({label:'search',url:new URL(route,initial.href).href});
    }
    if (supported.includes('genre')) {
      const field = (catalog.extra || []).find(item=>item.name==='genre'&&Array.isArray(item.options)&&item.options.length);
      if (field) {
        const route = provider.handleGenre({type:catalog.type,id:catalog.id,extra:{genre:field.options[0]}});
        routes.push({label:'genre',url:new URL(route,initial.href).href});
      }
    }
    for (const route of routes) {
      const origin = new URL(route.url);
      const paginated = provider.handlePagination(route.url,{type:catalog.type,id:catalog.id,extra:{skip:provider.limit}});
      assert.ok(typeof paginated==='string'&&paginated.trim(),
        name+': '+route.label+' pagination returned an empty route');
      const next = new URL(paginated,route.url);
      assert.ok(['http:','https:'].includes(next.protocol),
        name+': '+route.label+' pagination produced an unsupported protocol');
      assert.equal(next.username,'',name+': '+route.label+' pagination added URL credentials');
      assert.equal(next.password,'',name+': '+route.label+' pagination added URL credentials');
      assert.equal(next.origin,origin.origin,name+': '+route.label+' pagination changed the source origin');
      assert.notEqual(next.href,origin.href,name+': '+route.label+' pagination did not advance the route');
    }
  }
});
});

describe("Eporner — catalog", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');
const {
  catalogs: epornerCatalogs,
  categories,
  specialFeeds,
} = require('../catalog/eporner');

const epornerCatalog = epornerCatalogs[0];

const provider = createEporner();
const baseUrl = provider.baseUrl;

test('Eporner selector mirrors the configured categories and fixed feeds', () => {
  assert.equal(epornerCatalogs.length, 1);
  assert.ok(epornerCatalog, 'The Eporner catalog must be exported');
  const genreField = epornerCatalog.extra.find(field => field.name === 'genre');
  const entries = [...specialFeeds, ...categories];
  const labels = entries.map(({ name }) => name);

  assert.ok(genreField, 'The manifest must expose a genre selector');
  assert.ok(categories.length > 0, 'At least one Eporner category should be configured');
  assert.deepEqual(genreField.options, labels);
  assert.equal(
    new Set(labels.map(label => label.toLowerCase())).size,
    labels.length,
    'Selector labels must be unique, ignoring case'
  );
  assert.deepEqual(
    specialFeeds,
    [
      { name: 'Top Rated', path: '/top-rated/' },
      { name: 'Most Viewed', path: '/most-viewed/' },
      { name: 'Best Videos', path: '/best-videos/' },
    ]
  );
  assert.deepEqual(
    categories.filter(({ name }) => name === '4K Ultra HD'),
    [{ name: '4K Ultra HD', path: '/cat/4k-porn/' }]
  );
  assert.equal(labels.includes('4K Porn'), false);
  assert.equal(epornerCatalog.extra.some(field => field.name === 'sort'), false);
  assert.deepEqual(epornerCatalog.extraSupported, ['search', 'genre', 'skip']);
});


test('Eporner maps every configured selector option to its exact route', () => {
  for (const entry of [...specialFeeds, ...categories]) {
    assert.equal(
      provider.handleGenre({ extra: { genre: entry.name } }),
      `${baseUrl}${entry.path}`,
      `Unexpected route for ${entry.name}`
    );
  }

  const firstCategory = categories[0];
  assert.ok(firstCategory);
  assert.equal(
    provider.handleGenre({ extra: { genre: `  ${firstCategory.name.toUpperCase()}  ` } }),
    `${baseUrl}${firstCategory.path}`
  );
  assert.equal(provider.handleGenre({ extra: {} }), `${baseUrl}/cat/all/`);
  assert.equal(
    provider.handleGenre({ extra: { genre: 'unknown category' } }),
    `${baseUrl}/cat/all/`
  );
});


test('Eporner encodes search terms in its path-based search URL', () => {
  assert.equal(
    provider.handleSearch({ extra: { search: 'anal and anal' } }),
    `${baseUrl}/search/anal%20and%20anal/`
  );
  assert.equal(
    provider.handleSearch({ extra: { search: 'A&B' } }),
    `${baseUrl}/search/A%26B/`
  );
});


test('Eporner paginates categories and fixed feeds using their native URL patterns', () => {
  const pageTwo = { extra: { skip: 59 } };
  const pageThree = { extra: { skip: 118 } };
  const category = categories[0];

  assert.ok(category, 'A category is required to verify standard pagination');

  const categoryPageOne = `${baseUrl}${category.path}`;
  const categoryPageTwo = provider.handlePagination(categoryPageOne, pageTwo);

  assert.equal(categoryPageTwo, `${baseUrl}${category.path}2/`);
  assert.equal(
    provider.handlePagination(categoryPageTwo, pageThree),
    `${baseUrl}${category.path}3/`
  );

  for (const feed of specialFeeds.filter(({ name }) => name !== 'Most Viewed')) {
    assert.equal(
      provider.handlePagination(`${baseUrl}${feed.path}`, pageTwo),
      `${baseUrl}${feed.path}2/`,
      `Unexpected pagination for ${feed.name}`
    );
  }

  assert.equal(
    provider.handlePagination(`${baseUrl}/most-viewed/`, pageTwo),
    `${baseUrl}/2/most-viewed/`
  );
  assert.equal(
    provider.handlePagination(`${baseUrl}/2/most-viewed/`, pageThree),
    `${baseUrl}/3/most-viewed/`
  );
  assert.equal(
    provider.handlePagination(`${baseUrl}/most-viewed/`, { extra: { skip: 0 } }),
    ''
  );
  assert.equal(provider.handlePagination('http://[', pageTwo), '');
});

});

describe("Pornhub — catalog", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createPornhub = require('./pornhub');

const provider = createPornhub();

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
});

test('Pornhub parses only main category and search result cards with thumbnails', () => {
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

});

describe("Redtube — catalog", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createRedtube = require('./redtube');

const provider = createRedtube();

test('RedTube builds page-number pagination from the catalog offset', () => {
  assert.equal(
    provider.getInitialUrl(),
    'https://www.redtube.net/recommended'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 0 },
    }),
    'https://www.redtube.net/recommended'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 32 },
    }),
    'https://www.redtube.net/recommended?page=2'
  );

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 64 },
    }),
    'https://www.redtube.net/recommended?page=3'
  );
});


test('RedTube catalog parser extracts main recommendation cards and ignores sidebar links', () => {
  const html = `
    <div id="recommended_videos">
      <a data-testid="plw_video_thumbnail_link" href="/189047421">
        <img
          data-src="//ei-ph.rdtcdn.com/thumbs/sample.jpg"
          alt="Sample Video"
        >
      </a>
      <a data-testid="plw_video_thumbnail_link" href="/103851831">
        <img
          src="https://ei-ph.rdtcdn.com/thumbs/second.jpg"
          alt="Second Sample"
        >
      </a>
      <a data-testid="plw_video_thumbnail_link" href="/189047421">
        <img alt="Duplicate Sample">
      </a>
    </div>

    <div id="porn_videos_panel">
      <a data-testid="plw_video_thumbnail_link" href="/43671551">
        <img alt="Sidebar Recommendation">
      </a>
    </div>

    <a href="/profile/example">Profile link</a>
    <a href="https://outside.example/123456">External link</a>
  `;

  const metas = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/recommended'
  );

  assert.equal(metas.length, 2);
  assert.equal(metas[0].id, 'https://www.redtube.net/189047421');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample Video');
  assert.equal(
    metas[0].poster,
    'https://ei-ph.rdtcdn.com/thumbs/sample.jpg'
  );
  assert.equal(metas[0].posterShape, 'landscape');

  assert.equal(metas[1].id, 'https://www.redtube.net/103851831');
  assert.equal(metas[1].name, 'Second Sample');
});


test('RedTube uses the correct main listing container for search and categories', () => {
  const html = `
    <div class="videolist_results">
      <div class="page_load_listing">
        <a data-testid="plw_video_thumbnail_link" href="/194033601">
          <img alt="Search Result">
        </a>
      </div>
    </div>

    <ul id="block_browse">
      <a data-testid="plw_video_thumbnail_link" href="/318474911">
        <img alt="Category Result">
      </a>
    </ul>

    <div id="porn_videos_panel">
      <a data-testid="plw_video_thumbnail_link" href="/43671551">
        <img alt="Sidebar Recommendation">
      </a>
    </div>
  `;

  const searchResults = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/?search=sample'
  );

  const categoryResults = provider.getCatalogMetas(
    html,
    'https://www.redtube.net/redtube/amateur'
  );

  assert.deepEqual(
    searchResults.map((item) => item.name),
    ['Search Result']
  );

  assert.deepEqual(
    categoryResults.map((item) => item.name),
    ['Category Result']
  );
});


test('RedTube builds the verified search and category routes', () => {
  assert.equal(
    provider.handleSearch({ extra: { search: ' amateur ' } }),
    'https://www.redtube.net/?search=amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Amateur' } }),
    'https://www.redtube.net/redtube/amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Big Ass' } }),
    'https://www.redtube.net/redtube/bigass'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Step Fantasy' } }),
    'https://www.redtube.net/redtube/stepfantasy'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: '18-25' } }),
    'https://www.redtube.net/redtube/teens'
  );
});


test('RedTube pagination preserves search and category filters', () => {
  assert.equal(
    provider.handlePagination(
      'https://www.redtube.net/?search=amateur',
      { extra: { skip: 36 } }
    ),
    'https://www.redtube.net/?search=amateur&page=2'
  );

  assert.equal(
    provider.handlePagination(
      'https://www.redtube.net/redtube/amateur',
      { extra: { skip: 36 } }
    ),
    'https://www.redtube.net/redtube/amateur?page=2'
  );
});


test('RedTube does not truncate legitimate cards returned by the source listing', () => {
  const cards = Array.from({ length: 40 }, (_, index) => `
    <a
      data-testid="plw_video_thumbnail_link"
      href="/${100000000 + index}"
    >
      <img
        alt="Sample ${index}"
        src="https://ei-ph.rdtcdn.com/thumbs/${index}.jpg"
      >
    </a>
  `).join('');

  const metas = provider.getCatalogMetas(
    `<ul id="block_browse">${cards}</ul>`,
    'https://www.redtube.net/redtube/amateur'
  );

  assert.equal(provider.limit, 32);
  assert.equal(metas.length, 40);
});


test('RedTube category pagination combines variable-sized source pages without dropping results', async () => {
  const testProvider = createRedtube();
  const requestedUrls = [];

  const makeCategoryPage = (start, count) => `
    <ul id="block_browse">
      ${Array.from({ length: count }, (_, index) => {
        const id = start + index;
        return `
          <a data-testid="plw_video_thumbnail_link" href="/${id}">
            <img alt="Category ${id}">
          </a>
        `;
      }).join('')}
    </ul>
  `;

  const pages = {
    'https://www.redtube.net/redtube/amateur':
      makeCategoryPage(100000001, 35),
    'https://www.redtube.net/redtube/amateur?page=2':
      makeCategoryPage(200000001, 36),
    'https://www.redtube.net/redtube/amateur?page=3':
      makeCategoryPage(300000001, 35),
  };

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);
    return pages[url] || '';
  };

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { genre: 'Amateur', skip: 32 },
  });

  assert.equal(result.metas.length, 74);
  assert.deepEqual(requestedUrls, [
    'https://www.redtube.net/redtube/amateur',
    'https://www.redtube.net/redtube/amateur?page=2',
    'https://www.redtube.net/redtube/amateur?page=3',
    'https://www.redtube.net/redtube/amateur?page=4',
  ]);

  assert.deepEqual(
    result.metas.slice(0, 3).map((item) => item.id),
    [
      'https://www.redtube.net/100000033',
      'https://www.redtube.net/100000034',
      'https://www.redtube.net/100000035',
    ]
  );

  assert.equal(
    result.metas[3].id,
    'https://www.redtube.net/200000001'
  );

  assert.equal(
    result.metas[31].id,
    'https://www.redtube.net/200000029'
  );
  assert.equal(
    result.metas[73].id,
    'https://www.redtube.net/300000035'
  );
});


test('RedTube category pagination deduplicates repeated IDs across source pages', async () => {
  const testProvider = createRedtube();

  const makePage = (ids) => `
    <ul id="block_browse">
      ${ids.map((id) => `
        <a data-testid="plw_video_thumbnail_link" href="/${id}">
          <img alt="Video ${id}">
        </a>
      `).join('')}
    </ul>
  `;

  const pageOneIds = Array.from({ length: 35 }, (_, index) => (
    400000001 + index
  ));

  const pageTwoIds = [
    pageOneIds[34],
    ...Array.from({ length: 35 }, (_, index) => 500000001 + index),
  ];

  testProvider.fetchHtml = async (url) => (
    url.endsWith('page=2')
      ? makePage(pageTwoIds)
      : makePage(pageOneIds)
  );

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { genre: 'Amateur', skip: 32 },
  });

  assert.equal(result.metas.length, 38);
  assert.equal(
    new Set(result.metas.map((item) => item.id)).size,
    38
  );
});


test('RedTube search pagination uses direct 32-result website pages', async () => {
  const testProvider = createRedtube();
  const requestedUrls = [];
  const pageHtml = `
    <div class="videolist_results">
      <div class="page_load_listing">
        ${Array.from({ length: 32 }, (_, index) => `
          <a
            data-testid="plw_video_thumbnail_link"
            href="/${600000001 + index}"
          >
            <img alt="Search result ${index}">
          </a>
        `).join('')}
      </div>
    </div>
  `;

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);
    return pageHtml;
  };

  const result = await testProvider.handleCatalog({
    id: 'redtube',
    type: 'movie',
    extra: { search: 'amateur', skip: 32 },
  });

  assert.deepEqual(requestedUrls, [
    'https://www.redtube.net/?search=amateur&page=2',
    'https://www.redtube.net/?search=amateur&page=3',
  ]);
  assert.equal(result.metas.length, 32);
});

});

describe("Tnaflix — catalog", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createTnaflix = require('./tnaflix');
const { catalog: tnaflixCatalog, catalogEntries } = require('../catalog/tnaflix');

const provider = createTnaflix();

test('TNAFlix selector mirrors its configured feeds and categories', () => {
  const genreField = tnaflixCatalog.extra.find(field => field.name === 'genre');
  const feedEntries = catalogEntries.filter(entry => entry.type === 'feed');
  const categoryEntries = catalogEntries.filter(entry => entry.type === 'category');

  assert.ok(genreField, 'The manifest must expose a genre selector');
  assert.ok(categoryEntries.length > 0, 'At least one category should be configured');
  assert.deepEqual(genreField.options, catalogEntries.map(entry => entry.name));
  assert.deepEqual(feedEntries, [
    { name: 'Featured', type: 'feed', path: '/featured' },
    { name: 'Top Rated', type: 'feed', path: '/toprated' },
  ]);
  assert.ok(categoryEntries.every(entry => entry.slug));
  assert.equal(new Set(categoryEntries.map(entry => entry.slug)).size, categoryEntries.length);
  assert.equal(
    new Set(catalogEntries.map(entry => entry.name.toLowerCase())).size,
    catalogEntries.length
  );
  assert.deepEqual(tnaflixCatalog.extraSupported, ['search', 'genre', 'skip']);
});


test('TNAFlix uses Newest as the home feed and maps every category to Most Recent', () => {
  assert.equal(provider.getInitialUrl(), 'https://www.tnaflix.com/new');
  assert.equal(provider.handleGenre({ extra: { genre: 'Featured' } }), 'https://www.tnaflix.com/featured');
  assert.equal(provider.handleGenre({ extra: { genre: 'Top Rated' } }), 'https://www.tnaflix.com/toprated');
  const firstCategory = catalogEntries.find(item => item.type === 'category');
  assert.ok(firstCategory);
  assert.equal(
    provider.handleGenre({ extra: { genre: `  ${firstCategory.name.toUpperCase()}  ` } }),
    `https://www.tnaflix.com/${firstCategory.slug}/most-recent`
  );

  for (const entry of catalogEntries.filter(item => item.type === 'category')) {
    assert.equal(
      provider.handleGenre({ extra: { genre: entry.name } }),
      `https://www.tnaflix.com/${entry.slug}/most-recent`
    );
  }
});


test('TNAFlix search uses /search?what= and encodes multiword terms with plus signs', () => {
  assert.equal(
    provider.handleSearch('Anal'),
    'https://www.tnaflix.com/search?what=Anal'
  );
  assert.equal(
    provider.handleSearch('anal and anal'),
    'https://www.tnaflix.com/search?what=anal+and+anal'
  );
  assert.equal(
    provider.handleSearch('two words & more'),
    'https://www.tnaflix.com/search?what=two+words+%26+more'
  );
  assert.equal(provider.handleSearch('   '), 'https://www.tnaflix.com/new');
});


test('TNAFlix paginates feeds, categories and search using their native URL patterns', () => {
  const pageTwo = { extra: { skip: 60 } };
  const pageThree = { extra: { skip: 120 } };

  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/new', pageTwo),
    'https://www.tnaflix.com/new/2'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/new/2', pageThree),
    'https://www.tnaflix.com/new/3'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/featured', pageTwo),
    'https://www.tnaflix.com/featured/2'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/toprated', pageTwo),
    'https://www.tnaflix.com/toprated/2'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/anal-porn/most-recent', pageTwo),
    'https://www.tnaflix.com/anal-porn/most-recent/2'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/anal-porn/most-recent/2', pageThree),
    'https://www.tnaflix.com/anal-porn/most-recent/3'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/search?what=Anal', pageTwo),
    'https://www.tnaflix.com/search?what=Anal&page=2'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/search?what=anal+and+anal', pageThree),
    'https://www.tnaflix.com/search?what=anal+and+anal&page=3'
  );
  assert.equal(
    provider.handlePagination('https://www.tnaflix.com/search?what=Anal&page=2', {
      extra: { skip: 0 },
    }),
    'https://www.tnaflix.com/search?what=Anal'
  );
});


test('TNAFlix catalog parser creates canonical preview metadata and deduplicates cards', () => {
  const html = `
    <div class="video-card">
      <a href="/amateur-porn/example-clip/video12345" title="Example Clip">
        <img data-src="//img.tnaflix.com/thumbs/example.jpg" alt="Example Clip">
      </a>
      <a href="/amateur-porn/example-clip/video12345">Example Clip</a>
    </div>
    <div class="video-card">
      <a href="https://www.tnaflix.com/amateur-porn/other-clip/video67890">
        <img src="https://img.tnaflix.com/thumbs/other.jpg" alt="Other Clip">
      </a>
    </div>
    <a href="https://outside.example/video99999">Not a TNAFlix item</a>
    <a href="/profile/uploader">Profile</a>
  `;

  const metas = provider.getCatalogMetas(html, 'https://www.tnaflix.com/amateur-porn');

  assert.equal(metas.length, 2);
  assert.equal(metas[0].id, 'https://www.tnaflix.com/amateur-porn/example-clip/video12345');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Example Clip');
  assert.equal(metas[0].poster, 'https://img.tnaflix.com/thumbs/example.jpg');
  assert.equal(metas[0].posterShape, 'landscape');
  assert.equal(metas[1].name, 'Other Clip');
});


test('TNAFlix accumulates the logical catalog window from the first source page', async () => {
  const testProvider = createTnaflix();
  testProvider.limit = 2;
  const requestedUrls = [];

  testProvider.fetchHtml = async url => {
    requestedUrls.push(url);
    const page = Number(new URL(url).pathname.match(/\/(\d+)$/)?.[1] || 1);
    const start = (page - 1) * 2;
    if (page > 2) return '';

    return [0, 1].map(index => {
      const number = start + index + 1;
      return '<a href="/featured/sample-' + number + '/video' + number + '" title="Sample ' + number + '">' +
        '<img src="https://img.tnaflix.com/sample-' + number + '.jpg" alt="Sample ' + number + '"></a>';
    }).join('');
  };

  const result = await testProvider.handleCatalog({
    id: 'tnaflix',
    type: 'movie',
    extra: { skip: 2 },
  });

  assert.deepEqual(requestedUrls, [
    'https://www.tnaflix.com/new',
    'https://www.tnaflix.com/new/2',
    'https://www.tnaflix.com/new/3',
  ]);
  assert.deepEqual(result.metas.map(meta => meta.name), ['Sample 3', 'Sample 4']);
});

});

describe("Tube8 — catalog", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createTube8 = require('./tube8');

const provider = createTube8();

test('Tube8 builds recommended, search, category and sort routes', () => {
  assert.equal(provider.limit, 36);
  assert.equal(provider.getInitialUrl(), 'https://www.tube8.es/suggestions.html');
  assert.equal(
    provider.handleSearch({ extra: { search: 'amateur' } }),
    'https://www.tube8.es/searches.html?q=amateur'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Double Penetration' } }),
    'https://www.tube8.es/cat/doublepenetration/'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Newest' } }),
    'https://www.tube8.es/newest.html'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Top Rated' } }),
    'https://www.tube8.es/top.html'
  );
  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Viewed' } }),
    'https://www.tube8.es/mostviewed.html'
  );
});


test('Tube8 extracts search-template article cards with title links', () => {
  const html = [
    '<div class="search-results">',
    ' <article class="video-box pc js_video-box">',
    '  <a class="tm_video_link" href="/porn-video/318782461/">',
    '   <img data-poster="https://pix-cdn77.t8cdn.com/thumbs/search.jpg" alt="Search result title">',
    '  </a>',
    '  <a class="video-title-text" href="/porn-video/318782461/">Search result title</a>',
    ' </article>',
    '</div>',
  ].join('\\n');

  const metas = provider.getCatalogMetas(html, 'https://www.tube8.es/searches.html?q=wife');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.tube8.es/porn-video/318782461/');
  assert.equal(metas[0].name, 'Search result title');
  assert.equal(metas[0].poster, 'https://pix-cdn77.t8cdn.com/thumbs/search.jpg');
});

});

describe("Upornia — catalog", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createUpornia = require('./upornia');

const provider = createUpornia();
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

});

describe("Xhamster — catalog", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createXhamster = require('./xhamster');
const { catalogs } = require('../catalog');
const catalog = require('../catalog/xhamster.json');

const provider = createXhamster();
const expectedCategories = [
  "18 Year Old",
  "69",
  "Amateur",
  "American",
  "Anal",
  "Asian",
  "ASMR",
  "Ass to Mouth",
  "Babe",
  "Babysitter",
  "BBW",
  "Big Ass",
  "Big Cock",
  "Big Tits",
  "Blonde",
  "Blowjob",
  "Brunette",
  "Bukkake",
  "Cheating",
  "Close-up",
  "Compilation",
  "Cosplay",
  "Cougar",
  "Cowgirl",
  "Creampie",
  "Cuckold",
  "Cum in Mouth",
  "Cum Swallowing",
  "Cumshot",
  "Deep Throat",
  "Erotica",
  "European",
  "Extreme Insertion",
  "Face Fuck",
  "Funny",
  "Game",
  "Gaping",
  "Girlfriend",
  "Hentai",
  "Housewife",
  "Interracial",
  "JAV",
  "Latina",
  "Massage",
  "MILF",
  "Mom",
  "Old & Young",
  "Parody",
  "PAWG",
  "POV",
  "Pregnant",
  "Redhead",
  "Rimjob",
  "Role Play",
  "School Uniform",
  "Squirting",
  "Student",
  "Taboo",
  "Teacher",
  "Teen",
  "Threesome",
  "Uncensored",
  "Uniform",
  "Wife",
  "Yoga"
];
const expectedPinned = ["60FPS","Best (Daily)","Best (Weekly)","Best (Monthly)","Trending"];

test('XHamster is exposed as one catalog with only the selected categories', () => {
  const xhamsterCatalogs = catalogs.filter(item => item.id.startsWith('xhamster'));

  assert.equal(xhamsterCatalogs.length, 1);
  assert.equal(xhamsterCatalogs[0].id, 'xhamster');
  assert.equal(xhamsterCatalogs[0].name, 'OnlyPorn: Xhamster');

  const genre = catalog.extra.find(item => item.name === 'genre');
  assert.deepEqual(genre.options, [...expectedPinned, ...expectedCategories]);
  assert.deepEqual(genre.options.slice(0, expectedPinned.length), expectedPinned);
});


test('XHamster uses Newest for the homepage and category routes', () => {
  assert.equal(
    provider.getInitialUrl('xhamster'),
    'https://xhamster.com/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: {} }),
    'https://xhamster.com/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Amateur' } }),
    'https://xhamster.com/categories/amateur/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Close-up' } }),
    'https://xhamster.com/categories/close-up/4k/newest'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Old & Young' } }),
    'https://xhamster.com/categories/old-young/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Big Ass' } }),
    'https://xhamster.com/categories/big-ass/4k/newest'
  );

  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: '60FPS' } }),
    'https://xhamster.com/4k/newest?fps=60'
  );

  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/newest?fps=60',
      { extra: { skip: 40 } }
    ),
    'https://xhamster.com/4k/2?fps=60'
  );
  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/2?fps=60',
      { extra: { skip: 80 } }
    ),
    'https://xhamster.com/4k/3?fps=60'
  );
  assert.equal(
    provider.handlePagination(
      'https://xhamster.com/4k/2?fps=60',
      { extra: { skip: 0 } }
    ),
    'https://xhamster.com/4k/newest?fps=60'
  );
});


test('XHamster maps Best feeds under the 4K path and exposes Trending', () => {
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Daily)' } }),
    'https://xhamster.com/4k/best/daily'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Weekly)' } }),
    'https://xhamster.com/4k/best/weekly'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Best (Monthly)' } }),
    'https://xhamster.com/4k/best/monthly'
  );
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: 'Trending' } }),
    'https://xhamster.com/4k'
  );
});


test('XHamster keeps the 60FPS filter and existing search route', () => {
  assert.equal(
    provider.handleGenre({ id: 'xhamster', extra: { genre: '60FPS' } }),
    'https://xhamster.com/4k/newest?fps=60'
  );
  assert.equal(
    provider.handleSearch({ extra: { search: 'two words' } }),
    'https://xhamster.com/search/two%20words/'
  );
});


test('XHamster stops recursive embedded-catalog traversal at its intended candidate cap', () => {
  const testProvider = createXhamster();
  testProvider.limit = 2;
  const videos = Array.from({ length: 20 }, (_, index) => ({
    pageURL: '/videos/catalog-cap-' + index,
    title: 'Catalog video ' + index,
    imageURL: 'https://images.example.com/' + index + '.jpg',
  }));
  const html = 'window.initials = ' + JSON.stringify({ nested: { videos } }) + ';';

  const metas = testProvider.getCatalogMetas(html);

  assert.equal(metas.length, 4);
});

});

describe("Xnxx — catalog", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXnxx = require('./xnxx');
const { catalog: xnxxCatalog, categories } = require('../catalog/xnxx');

test('XNXX catalog selector options are generated from one editable category list', () => {
  const genreField = xnxxCatalog.extra.find(field => field.name === 'genre');
  assert.ok(genreField);
  assert.deepEqual(
    genreField.options,
    categories.map(category => (
      typeof category === 'string' ? category : category.name
    ))
  );
  assert.deepEqual(
    genreField.options.slice(0, 4),
    [
      'Most Viewed',
      'Most Viewed (This Month)',
      'Most Viewed (This Week)',
      'Most Viewed (Today)',
    ]
  );
  assert.equal(xnxxCatalog.id, 'xnxx');
});


test('XNXX builds search, keyword, special-feed and page URLs consistently', () => {
  const provider = createXnxx();
  assert.equal(provider.shouldCollectCatalogFromFirstPage(), true);

  assert.equal(
    provider.handleSearch({ extra: { search: 'sample video' } }),
    'https://www.xnxx.com/search/sample+video/'
  );
  assert.equal(
    provider.handleSearch({ extra: { search: '18' } }),
    'https://www.xnxx.com/search/18/'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/search/18/', { extra: { skip: 48 } }),
    'https://www.xnxx.com/search/18/1'
  );
  const specialFeeds = [
    ['Most Viewed', '/hits'],
    ['Most Viewed (This Month)', '/hits/month'],
    ['Most Viewed (This Week)', '/hits/week'],
    ['Most Viewed (Today)', '/hits/day'],
  ];

  for (const [label, path] of specialFeeds) {
    const url = `https://www.xnxx.com${path}`;
    assert.equal(provider.handleGenre({ extra: { genre: label } }), url);
    assert.equal(
      provider.handlePagination(url, { extra: { skip: 48 } }),
      `${url}/1`
    );
    assert.equal(
      provider.handlePagination(url, { extra: { skip: 96 } }),
      `${url}/2`
    );
  }

  // Keep compatibility with callers still sending the previous special value.
  assert.equal(
    provider.handleGenre({ extra: { genre: 'hits' } }),
    'https://www.xnxx.com/hits'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: '  aMaTeUr  ' } }),
    'https://www.xnxx.com/search/amateur/'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Stepmom    and   Stepson' } }),
    'https://www.xnxx.com/search/stepmom+and+stepson/'
  );

  // Every ordinary string entry automatically uses the same search URL builder.
  for (const category of categories.filter(item => typeof item === 'string')) {
    const expected = encodeURIComponent(category.toLowerCase()).replace(/%20/g, '+');
    assert.equal(
      provider.handleGenre({ extra: { genre: category } }),
      `https://www.xnxx.com/search/${expected}/`
    );
  }

  assert.equal(
    provider.handlePagination('https://www.xnxx.com/search/sample+video/', { extra: { skip: 48 } }),
    'https://www.xnxx.com/search/sample+video/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/search/amateur/', { extra: { skip: 48 } }),
    'https://www.xnxx.com/search/amateur/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/hits', { extra: { skip: 48 } }),
    'https://www.xnxx.com/hits/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xnxx.com/todays-selection', { extra: { skip: 48 } }),
    'https://www.xnxx.com/todays-selection/1'
  );
});

});

describe("Xvideos — catalog", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXvideos = require('./xvideos');
const xvideosCatalogConfig = require('../catalog/xvideos');

test('XVideos catalog parsing normalizes cards and removes duplicate video IDs', () => {
  const provider = createXvideos();
  const html = [
    '<div class="thumb-block">',
    '<a href="/video123456/sample-video/" title="XVideos Video Sample clip">',
    '<img data-thumb_url="//thumbs1.xvideos-cdn.com/746713ac-0a4c-444e-94b8-20a8114358f4/0/xv_12_t.jpg" alt="Sample clip">',
    '</a>',
    '<div class="thumb-under"><p class="title"><a href="/video123456/sample-video/" title="Sample clip">Sample clip <span class="duration">8 min</span></a></p><p class="metadata"><a href="/uploader">Uploader</a></p></div>',
    '</div>',
    '<div class="thumb-block">',
    '<a href="/video123456/sample-video/?from=related" title="Duplicate">',
    '<img data-thumb_url="//thumbs2.xvideos-cdn.com/thumbs/sample_xv_123_t.jpg" alt="Duplicate">',
    '</a>',
    '</div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.xvideos.com/video123456/sample-video');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample clip');
  assert.equal(metas[0].poster, 'https://thumb-cdn77.xvideos-cdn.com/746713ac-0a4c-444e-94b8-20a8114358f4/0/xv_12_t.jpg');
});


test('XVideos catalog keeps fixed categories and editable top-search terms separate', () => {
  const { catalog, categories, topSearchTerms } = xvideosCatalogConfig;
  const genreOptions = catalog.extra.find(extra => extra.name === 'genre').options;

  assert.deepEqual(
    genreOptions,
    [...categories.map(category => category.name), ...topSearchTerms]
  );
  assert.ok(categories.every(category => category.path.startsWith('/c/')));
  assert.ok(topSearchTerms.every(term => typeof term === 'string' && term.length > 0));
  assert.equal(categories.some(category => category.name.toLowerCase() === 'teen'), false);
});


test('XVideos routes categories and top-search selectors to their native URLs', () => {
  const provider = createXvideos();

  assert.equal(
    provider.handleSearch({ extra: { search: 'hot milf' } }),
    'https://www.xvideos.com/?k=hot%20milf'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Amateur' } }),
    'https://www.xvideos.com/c/Amateur-65'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Big Ass' } }),
    'https://www.xvideos.com/c/Big_Ass-24'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Pov' } }),
    'https://www.xvideos.com/?k=pov&top'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'Compilation' } }),
    'https://www.xvideos.com/?k=compilation&top'
  );
  assert.equal(
    provider.handleGenre({ extra: { genre: 'unknown custom value' } }),
    'https://www.xvideos.com/?k=unknown%20custom%20value'
  );
});


test('XVideos paginates category, search and top-search routes independently', () => {
  const provider = createXvideos();

  assert.equal(
    provider.handlePagination('https://www.xvideos.com/c/Amateur-65', { extra: { skip: 48 } }),
    'https://www.xvideos.com/c/Amateur-65/1'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/c/Amateur-65', { extra: { skip: 96 } }),
    'https://www.xvideos.com/c/Amateur-65/2'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/c/Amateur-65/1', { extra: { skip: 0 } }),
    'https://www.xvideos.com/c/Amateur-65'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/c/Amateur-65/1', { extra: { skip: 96 } }),
    'https://www.xvideos.com/c/Amateur-65/2'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=sample', { extra: { skip: 48 } }),
    'https://www.xvideos.com/?k=sample&p=1'
  );

  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=pov&top', { extra: { skip: 48 } }),
    'https://www.xvideos.com/?k=pov&top&p=1'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=pov&top&p=1', { extra: { skip: 96 } }),
    'https://www.xvideos.com/?k=pov&top&p=2'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=pov&top&p=1', { extra: { skip: 0 } }),
    'https://www.xvideos.com/?k=pov&top'
  );
  assert.equal(
    provider.handlePagination('https://www.xvideos.com/?k=pov&p=1', { extra: { skip: 96 } }),
    'https://www.xvideos.com/?k=pov&p=2'
  );

  assert.equal(
    provider.handlePagination('https://www.xvideos.com/', { extra: { skip: 48 } }),
    'https://www.xvideos.com/new/1'
  );
});

});

describe("Youporn — catalog", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createYouporn = require('./youporn');

const provider = createYouporn();

test('YouPorn builds verified search, genre and sort routes', () => {
  assert.equal(
    provider.getInitialUrl(),
    'https://www.you-porn.com/recommended/'
  );

  assert.equal(
    provider.handleSearch({ extra: { search: 'amateur' } }),
    'https://www.you-porn.com/search/?query=amateur'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Big Dick' } }),
    'https://www.you-porn.com/category/bigdick/'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: '18-25' } }),
    'https://www.you-porn.com/category/teens/'
  );

  assert.equal(
    provider.handleGenre({ extra: { genre: 'Double Penetration' } }),
    'https://www.you-porn.com/category/doublepenetration/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Newest' } }),
    'https://www.you-porn.com/browse/time/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Top Rated' } }),
    'https://www.you-porn.com/top_rated/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Viewed' } }),
    'https://www.you-porn.com/most_viewed/'
  );

  assert.equal(
    provider.handleSort({ extra: { sort: 'Most Favorited' } }),
    'https://www.you-porn.com/most_favorited/'
  );
});


test('YouPorn uses 28-result logical pagination and preserves query parameters', () => {
  assert.equal(provider.limit, 28);

  assert.equal(
    provider.handlePagination(provider.getInitialUrl(), {
      extra: { skip: 28 },
    }),
    'https://www.you-porn.com/recommended/?page=2'
  );

  assert.equal(
    provider.handlePagination(
      'https://www.you-porn.com/search/?query=amateur',
      { extra: { skip: 56 } }
    ),
    'https://www.you-porn.com/search/?query=amateur&page=3'
  );
});


test('YouPorn reads cards only from the main recommended listing', () => {
  const html = `
    <div data-testid="videoListing">
      <article data-testid="video-box">
        <a
          data-testid="plw_video_thumbnail_link"
          href="/watch/103764461/"
        >
          <img
            data-src="https://pix-cdn77.ypncdn.com/thumbs/sample.jpg"
            alt="Recommended Sample"
          >
        </a>
        <div class="video-title-text">Recommended Sample</div>
        <div class="video-duration tm_video_duration">16:41</div>
      </article>
    </div>

    <div data-testid="home-recommended-videos">
      <a
        data-testid="plw_video_thumbnail_link"
        href="/watch/17133601/"
      >
        <img alt="Homepage Sidebar Sample">
      </a>
    </div>
  `;

  const metas = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/recommended/'
  );

  assert.equal(metas.length, 1);
  assert.equal(
    metas[0].id,
    'https://www.you-porn.com/watch/103764461/'
  );
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Recommended Sample');
  assert.equal(
    metas[0].poster,
    'https://pix-cdn77.ypncdn.com/thumbs/sample.jpg'
  );
  assert.equal(metas[0].posterShape, 'landscape');
});


test('YouPorn uses the separate search and category result containers', () => {
  const html = `
    <div data-testid="searchResults">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/103764461/">
          <img alt="Search Result">
        </a>
        <div class="video-title-text">Search Result</div>
      </article>
    </div>

    <div data-testid="recommendedCategoryVideos">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/17133601/">
          <img alt="Category Recommendation">
        </a>
      </article>
    </div>

    <div data-testid="recommendedCategoryVideoListing">
      <article data-testid="video-box">
        <a data-testid="plw_video_thumbnail_link" href="/watch/103284651/">
          <img alt="Category Result">
        </a>
        <div class="video-title-text">Category Result</div>
      </article>
    </div>
  `;

  const search = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/search/?query=amateur'
  );

  const category = provider.getCatalogMetas(
    html,
    'https://www.you-porn.com/category/bigdick/'
  );

  assert.deepEqual(search.map(item => item.name), ['Search Result']);
  assert.deepEqual(category.map(item => item.name), ['Category Result']);
});


test('YouPorn category pagination combines source pages and removes overlaps', async () => {
  const testProvider = createYouporn();

  const makePage = ids => `
    <div data-testid="recommendedCategoryVideoListing">
      ${ids.map(id => `
        <article data-testid="video-box">
          <a data-testid="plw_video_thumbnail_link" href="/watch/${id}/">
            <img alt="Video ${id}">
          </a>
          <div class="video-title-text">Video ${id}</div>
        </article>
      `).join('')}
    </div>
  `;

  const firstIds = Array.from({ length: 30 }, (_, index) => (
    100000000 + index
  ));

  const secondIds = [
    firstIds[29],
    ...Array.from({ length: 30 }, (_, index) => 200000000 + index),
  ];

  const requestedUrls = [];

  testProvider.fetchHtml = async url => {
    requestedUrls.push(url);

    return url.includes('page=2')
      ? makePage(secondIds)
      : makePage(firstIds);
  };

  const result = await testProvider.handleCatalog({
    id: 'youporn',
    type: 'movie',
    extra: {
      genre: 'Big Dick',
      skip: 28,
    },
  });

  assert.equal(result.metas.length, 32);

  assert.equal(
    new Set(result.metas.map(item => item.id)).size,
    32
  );

  assert.equal(
    result.metas[0].id,
    'https://www.you-porn.com/watch/100000028/'
  );

  assert.equal(
    result.metas[2].id,
    'https://www.you-porn.com/watch/200000000/'
  );

  assert.deepEqual(requestedUrls, [
    'https://www.you-porn.com/category/bigdick/',
    'https://www.you-porn.com/category/bigdick/?page=2',
    'https://www.you-porn.com/category/bigdick/?page=3',
  ]);
});

});
