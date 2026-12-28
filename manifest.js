const packageInfo = require('./package.json');
const { catalogs } = require('./catalog');

module.exports = {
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
