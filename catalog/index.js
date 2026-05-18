const shuffle = require('fisher-yates');
const porntrexCatalog = require('./porntrex');
const { spankbangCatalogs } = require('./spankbang');
const xhamsterCatalogs = require('./xhamster');
const { catalogs: epornerCatalogs } = require('./eporner');
const xvideosCatalog = require('./xvideos.json');
const xnxxCatalog = require('./xnxx.json');
const freepornvideos catalog = require('./freepornvideos.json');

function randomize(catalogs) {
  const arr = catalogs.map((_e, i) => i);
  return shuffle(arr).map(i => catalogs[i]);
}

const catalogNames = [
  'freepornvideos',
  'spankbang',
  'porntrex',
  'xhamster',
  'eporner',
  'xvideos',
  'xnxx',
];

const catalogs = [
  ...epornerCatalogs,
  ...spankbangCatalogs,
  ...xhamsterCatalogs,
  porntrexCatalog,
  xvideosCatalog,
  xnxxCatalog,
  freepornvideosCatalog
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