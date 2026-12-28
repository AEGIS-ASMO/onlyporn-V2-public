const xhamsterCatalogs = require('./xhamster');
const { catalogs: epornerCatalogs } = require('./eporner');
const { catalog: xvideosCatalog } = require('./xvideos');
const { catalog: xnxxCatalog } = require('./xnxx');
const { catalog: tnaflixCatalog } = require('./tnaflix');
const redtubeCatalog = require('./redtube.json');
const youpornCatalog = require('./youporn.json');
const tube8Catalog = require('./tube8.json');
const uporniaCatalog = require('./upornia.json');
const pornhubCatalog = require('./pornhub.json');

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

// Derive provider modules from catalog IDs so adding a catalog cannot silently
// omit its provider registration. Dotted catalog IDs share their base provider.
const catalogNames = [
  ...new Set(catalogs.map(catalog => String(catalog.id).split('.')[0])),
];

module.exports = {
  catalogs,
  catalogNames,
};
