const { addonBuilder } = require('stremio-addon-sdk');
const { loadProvider } = require('./provider');
const manifest = require('./manifest');
const logger = require('./logger');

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
