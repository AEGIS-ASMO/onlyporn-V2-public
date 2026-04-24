const shuffle = require('fisher-yates');
const porntrexCatalog = require('./porntrex');
const { spankbangCatalogs } = require('./spankbang');
const xhamsterCatalogs = require('./xhamster');
const { catalogs: epornerCatalogs } = require('./eporner');
const xvideosCatalog = require('./xvideos.json');
const oppaistreamCatalog = require('./oppaistream.json');
const xnxxCatalog = require('./xnxx.json');

function randomize(catalogs) {
  const arr = catalogs.map((_e, i) => i);
  return shuffle(arr).map(i => catalogs[i]);
}

const catalogNames = [
  'spankbang',
  'porntrex',
  'xhamster',
  'eporner',
  'xvideos',
  'oppaistream',
  'xnxx',
];

const catalogs = [
  ...epornerCatalogs,
  ...spankbangCatalogs,
  ...xhamsterCatalogs,
  porntrexCatalog,
  xvideosCatalog,
  oppaistreamCatalog,
  xnxxCatalog
];

const addonEnabled = (id) => {
  return getActiveProvider(id) !== null;
}

const getActiveProvider = (id) => {
  for (const name of catalogNames) {
    if (id.includes(name)) {
      return name;
    }
  }
  return null;
}

module.exports = {
  catalogs,
  catalogNames,
  addonEnabled,
  getActiveProvider
};