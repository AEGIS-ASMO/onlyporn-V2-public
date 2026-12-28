'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  getLargestSrcsetUrl,
  getCssBackgroundUrl,
  getMainRollPoster,
} = require('./image-source');

test('srcset selection chooses the largest declared width or density', () => {
  assert.equal(
    getLargestSrcsetUrl('https://img.example/304.jpg 1x, https://img.example/448.jpg 2x'),
    'https://img.example/448.jpg'
  );
  assert.equal(
    getLargestSrcsetUrl('https://img.example/304.jpg 304w, https://img.example/448.jpg 448w'),
    'https://img.example/448.jpg'
  );
  assert.equal(
    getLargestSrcsetUrl('https://img.example/first.jpg, https://img.example/second.jpg'),
    'https://img.example/first.jpg'
  );
  assert.equal(getLargestSrcsetUrl('data:image/png;base64,abc'), null);
});

test('CSS background extraction handles quoted and unquoted image URLs', () => {
  assert.equal(
    getCssBackgroundUrl('background-image: url("https://img.example/poster.jpg") center / cover; color: red'),
    'https://img.example/poster.jpg'
  );
  assert.equal(
    getCssBackgroundUrl('background: #000 url(https://img.example/preview.jpg) no-repeat center;'),
    'https://img.example/preview.jpg'
  );
  assert.equal(getCssBackgroundUrl('background-image: url(data:image/png;base64,abc)'), null);
});

test('mainRoll poster extraction stays scoped to the player config and unescapes URLs', () => {
  const escapedPlayerUrl = 'https:\\/\\/img.example\\/player.jpg';
  assert.equal(
    getMainRollPoster('page_params.generalVideoConfig = { mainRoll: { poster: "' + escapedPlayerUrl + '", controls: { enabled: true } } };'),
    'https://img.example/player.jpg'
  );
  assert.equal(
    getMainRollPoster('page_params.generalVideoConfig.mainRoll.poster = "https://img.example/assigned.jpg";'),
    'https://img.example/assigned.jpg'
  );
  assert.equal(
    getMainRollPoster('const unrelated = { poster: "https://img.example/wrong.jpg" };'),
    null
  );
});
