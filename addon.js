const { addonBuilder } = require('stremio-addon-sdk');
const { loadProvider } = require('./provider');
const packageInfo = require('./package.json');
const { catalogs } = require('./catalog');
const logger = require('./logger');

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

  catalogs,

  behaviorHints: {
    adult: true,
  },
};

const builder = new addonBuilder(manifest);

builder.defineCatalogHandler((args) => {
  return loadProvider(args.id)
    .handleCatalog(args)
    .catch((err) => {
      logger.error({ err }, 'Catalog handler failed');
      return { metas: [] };
    });
});

builder.defineStreamHandler((args) => {
  return loadProvider(args.id)
    .handleStream(args)
    .catch((err) => {
      logger.error({ err }, 'Stream handler failed');
      return { streams: [] };
    });
});

builder.defineMetaHandler((args) => {
  return loadProvider(args.id)
    .handleMeta(args)
    .catch((err) => {
      logger.error({ err }, 'Metadata handler failed');
      return { meta: {} };
    });
});

console.info({ version: manifest.version });

module.exports = builder.getInterface();
