'use strict';

// Edit this list to add or remove XNXX keyword selectors.
// The catalog manifest and genre URL handler both use this single list.
const categories = [
  // Dedicated Most Viewed feeds. Keep these at the top of the selector.
  { name: 'Most Viewed', path: '/hits' },
  { name: 'Most Viewed (This Month)', path: '/hits/month' },
  { name: 'Most Viewed (This Week)', path: '/hits/week' },
  { name: 'Most Viewed (Today)', path: '/hits/day' },

  // Ordinary entries are search keywords; their routes are generated automatically.
  'Compilation',
  'Deepthroat',
  'Amateur',
  'Anal',
  'Stepmom and Stepson',
  'Stepsister',
  '18 year old',
  'POV',
  'Asian',
  'European',
  'Family',
  'Big Cock',
  'Big Ass',
  'Big Tits',
  'Caught',
  'Cheating',
  'Closeup',
  'Creampie',
];

const catalog = {
  type: 'movie',
  name: 'OnlyPorn: XNXX',
  id: 'xnxx',
  posterShape: 'landscape',
  extra: [
    { name: 'search' },
    {
      name: 'genre',
      options: categories.map(category => (
        typeof category === 'string' ? category : category.name
      )),
    },
    { name: 'skip' },
  ],
  extraSupported: ['search', 'genre', 'skip'],
};

module.exports = {
  catalog,
  categories,
};
