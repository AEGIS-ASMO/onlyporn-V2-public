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
