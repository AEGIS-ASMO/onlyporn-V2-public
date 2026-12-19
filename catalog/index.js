const xhamsterCatalogs = require('./xhamster');
const { catalogs: epornerCatalogs } = require('./eporner');
const xvideosCatalog = require('./xvideos.json');
const xnxxCatalog = require('./xnxx.json');
const tnaflixCatalog = require('./tnaflix.json');
const redtubeCatalog = require('./redtube.json');
const youpornCatalog = require('./youporn.json');
const tube8Catalog = require('./tube8.json');
const uporniaCatalog = require('./upornia.json');
const pornhubCatalog = require('./pornhub.json');

const catalogNames = [
  'eporner',
  'xhamster',
  'xvideos',
  'xnxx',
  'tnaflix',
  'redtube',
  'youporn',
  'tube8',
  'upornia',
  'pornhub',
];

const catalogs = [
  ...epornerCatalogs,
  ...xhamsterCatalogs,
  xvideosCatalog,
  xnxxCatalog,
  tnaflixCatalog,
  redtubeCatalog,
  youpornCatalog,
  tube8Catalog,
  uporniaCatalog,
  pornhubCatalog,
];

module.exports = {
  catalogs,
  catalogNames,
};
