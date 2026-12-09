const xhamsterCatalogs = require('./xhamster');
const { catalogs: epornerCatalogs } = require('./eporner');
const xvideosCatalog = require('./xvideos.json');
const xnxxCatalog = require('./xnxx.json');

const catalogNames = [
  'eporner',
  'xhamster',
  'xvideos',
  'xnxx',
];

const catalogs = [
  ...epornerCatalogs,
  ...xhamsterCatalogs,
  xvideosCatalog,
  xnxxCatalog,
];

module.exports = {
  catalogs,
  catalogNames,
};