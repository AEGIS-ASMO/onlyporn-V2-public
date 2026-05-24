const shuffle = require('fisher-yates');
const porntrexCatalog = require('./porntrex');
const { spankbangCatalogs } = require('./spankbang');
const { catalogs: epornerCatalogs } = require('./eporner');
const freepornvideosCatalog = require('./freepornvideos.json');
const xvideosCatalog = require('./xvideos.json');
const xnxxCatalog = require('./xnxx.json');

function randomize(catalogs) {
  const arr = catalogs.map((_e, i) => i);
  return shuffle(arr).map(i => catalogs[i]);
}

const catalogNames = [
  'freepornvideos',
  'spankbang',
  'porntrex',
  'eporner',
  'xvideos',
  'xnxx',
];

const catalogs = [
  ...epornerCatalogs,
  ...spankbangCatalogs,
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