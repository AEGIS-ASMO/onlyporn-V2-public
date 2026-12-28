'use strict';

const { describe } = require('node:test');

// Provider fixtures are grouped by concern, with one isolated setup per provider.

describe('Shared metadata model contracts', () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  MetaPreview,
  MetaResponse,
  MetaConverter,
} = require('../model/meta');

const landscapeImage = 'https://images.example.com/video-frame-16x9.jpg';
const separateBackground = 'https://images.example.com/wide-backdrop.jpg';
test('landscape catalog previews expose Nuvio landscape artwork fields', () => {
  const preview = new MetaPreview(
    'provider:video-1',
    'movie',
    'Video',
    landscapeImage,
    { posterShape: 'landscape' }
  );

  assert.equal(preview.poster, landscapeImage);
  assert.equal(preview.posterShape, 'landscape');
  assert.equal(preview.landscapePoster, landscapeImage);
  assert.equal(preview.background, landscapeImage);
});


test('metadata responses expose landscapePoster and retain existing background fallback', () => {
  const response = new MetaResponse(
    'provider:video-1',
    'movie',
    'Video',
    {
      poster: landscapeImage,
      posterShape: 'landscape',
    }
  );

  assert.equal(response.landscapePoster, landscapeImage);
  assert.equal(response.background, landscapeImage);
});


test('explicit background and landscapePoster remain distinct from the poster', () => {
  const preview = new MetaPreview(
    'provider:video-1',
    'movie',
    'Video',
    'https://images.example.com/poster.jpg',
    {
      posterShape: 'poster',
      background: separateBackground,
      landscapePoster: landscapeImage,
    }
  );

  assert.equal(preview.poster, 'https://images.example.com/poster.jpg');
  assert.equal(preview.background, separateBackground);
  assert.equal(preview.landscapePoster, landscapeImage);

  const response = new MetaResponse(
    'provider:video-1',
    'movie',
    'Video',
    {
      poster: preview.poster,
      posterShape: preview.posterShape,
      background: preview.background,
      landscapePoster: preview.landscapePoster,
    }
  );

  assert.equal(response.background, separateBackground);
  assert.equal(response.landscapePoster, landscapeImage);
});


test('metadata converters preserve background and landscapePoster in both directions', () => {
  const response = new MetaResponse(
    'provider:video-1',
    'movie',
    'Video',
    {
      poster: landscapeImage,
      posterShape: 'landscape',
      background: separateBackground,
      landscapePoster: landscapeImage,
    }
  );

  const preview = MetaConverter.metaResponseToPreview(response);
  assert.equal(preview.background, separateBackground);
  assert.equal(preview.landscapePoster, landscapeImage);

  const convertedResponse = MetaConverter.metaPreviewToResponse(preview);
  assert.equal(convertedResponse.background, separateBackground);
  assert.equal(convertedResponse.landscapePoster, landscapeImage);
});


test('portrait-only previews do not invent landscape artwork', () => {
  const poster = new MetaPreview(
    'provider:video-2',
    'movie',
    'Portrait Video',
    'https://images.example.com/poster-2x3.jpg'
  );

  assert.equal(poster.posterShape, 'poster');
  assert.equal(poster.landscapePoster, undefined);
  assert.equal(poster.background, undefined);
});


test('metadata converters preserve the Nuvio raw poster retry URL', () => {
  const rawPosterUrl = 'https://thumb-cdn77.xvideos-cdn.com/token/8/xv_15_p.jpg';
  const response = new MetaResponse(
    'xvideos:video-1',
    'movie',
    'Video',
    {
      poster: 'https://thumb-cdn77.xvideos-cdn.com/token/8/xv_15_p.avif',
      posterShape: 'landscape',
      rawPosterUrl,
    }
  );

  const preview = MetaConverter.metaResponseToPreview(response);
  assert.equal(preview._rawPosterUrl, rawPosterUrl);

  const convertedResponse = MetaConverter.metaPreviewToResponse(preview);
  assert.equal(convertedResponse._rawPosterUrl, rawPosterUrl);
});

});

describe("Eporner — metadata", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');
const provider = createEporner();

test('Eporner detail metadata prefers the actual Video.js player poster', () => {
  const id = 'https://www.eporner.com/video-test/';
  const playerPoster = 'https://img.example.com/eporner-player-360.jpg?token=keep';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="Eporner sample">',
      '<meta property="og:image" content="https://img.example.com/eporner-og.jpg">',
      '<video id="EPvideo_html5_api" poster="' + playerPoster + '"></video>',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Pornhub — metadata", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createPornhub = require('./pornhub');

const provider = createPornhub();

test('Pornhub parses Open Graph metadata, descriptions, poster and tags', () => {
  const id = 'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="Sample Video | Pornhub">',
      '<meta property="og:image" content="https://pix-cdn77.phncdn.com/poster.jpg">',
      '<meta property="og:description" content="A sample description">',
      '<meta name="keywords" content="amateur, sample tag">',
    ].join(''),
  });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample Video');
  assert.equal(result.poster, 'https://pix-cdn77.phncdn.com/poster.jpg');
  assert.equal(result.background, 'https://pix-cdn77.phncdn.com/poster.jpg');
  assert.match(result.description, /sample description/);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
});


test('Pornhub detail metadata uses the MGP main player poster, not seek thumbnails', () => {
  const id = 'https://www.pornhub.org/view_video.php?viewkey=sample123';
  const playerPoster = 'https://ei.phncdn.com/videos/201907/05/233503841/original/(m=q-XK-XUbeaAaGwObaaaa)(mh=USODlw21NSBv6CE8)0.jpg';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:image" content="https://pix-cdn77.phncdn.com/og.jpg">',
      '<div class="mgp_videoWrapper">',
      '<video class="mgp_videoElement" poster=""></video>',
      '<div class="mgp_videoPoster mgp_hidden"><picture>',
      '<source type="image/webp">',
      '<img src="' + playerPoster + '" alt="Main player poster">',
      '</picture></div></div>',
      '<div class="mgp_thumbnails"><img class="mgp_image" src="data:image/png;base64,AA=="></div>',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Redtube — metadata", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createRedtube = require('./redtube');

const provider = createRedtube();

test('RedTube metadata parser reads Open Graph details and keywords', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Sample RedTube Video | RedTube.com">
        <meta property="og:image" content="//ei-ph.rdtcdn.com/poster.jpg">
        <meta
          property="og:description"
          content="A sample video description."
        >
        <meta name="keywords" content="amateur, sample tag">
      </head>
      <body>
        <h1>Fallback title</h1>
      </body>
    </html>
  `;

  const id = 'https://www.redtube.net/189047421';
  const result = provider.parseVideoPage({ id, html });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample RedTube Video');
  assert.equal(
    result.poster,
    'https://ei-ph.rdtcdn.com/poster.jpg'
  );
  assert.equal(result.posterShape, 'landscape');
  assert.match(result.description, /sample video description/i);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
  assert.equal(result.videoPageUrl, id);
});


test('RedTube catalog chooses the largest declared responsive picture source', () => {
  const largest = 'https://ei-ph.rdtcdn.com/thumbs/448x252.jpg?hash=keep';
  const html = [
    '<div id="recommended_videos">',
    '<a data-testid="plw_video_thumbnail_link" href="/189047421">',
    '<picture>',
    '<source srcset="https://ei-ph.rdtcdn.com/thumbs/304x171.jpg 1x, ' + largest + ' 2x">',
    '<img src="https://ei-ph.rdtcdn.com/thumbs/224x126.jpg" alt="Responsive sample">',
    '</picture></a></div>',
  ].join('');

  const metas = provider.getCatalogMetas(html, 'https://www.redtube.net/recommended');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, largest);
});


test('RedTube detail metadata prefers the preloaded current-video artwork', () => {
  const id = 'https://www.redtube.net/189047421';
  const playerPoster = 'https://ei-ph.rdtcdn.com/content/189047421/player-poster.jpg?hash=keep';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="RedTube sample">',
      '<meta property="og:image" content="https://ei-ph.rdtcdn.com/og.jpg">',
      '<link rel="preload" as="image" href="' + playerPoster + '">',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Tnaflix — metadata", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createTnaflix = require('./tnaflix');

const provider = createTnaflix();

test('TNAFlix metadata parser reads Open Graph, tags and exposed sources', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="A Test Video | TNAFlix.com">
        <meta property="og:image" content="//img.tnaflix.com/poster.jpg">
        <meta property="og:description" content="A sample public video description.">
        <meta name="keywords" content="amateur, hd, 1080p, sample tag">
      </head>
      <body>
        <h1>Fallback title</h1>
        <video poster="https://img.tnaflix.com/player-poster.jpg">
          <source src="https://cdn.example.com/sample-1080p.mp4" type="video/mp4" data-quality="1080p">
          <source src="https://cdn.example.com/master.m3u8" type="application/vnd.apple.mpegurl">
          <source src="https://cdn.example.com/manifest.mpd" type="application/dash+xml">
          <source src="https://cdn.example.com/alternate-720p.webm" type="video/webm" label="720p">
        </video>
        <div class="video-tags"><a href="/homemade-porn">Homemade Porn</a></div>
      </body>
    </html>
  `;

  const result = provider.parseVideoPage({
    id: 'https://www.tnaflix.com/amateur-porn/test-video/video12345',
    html,
  });

  assert.equal(result.id, 'https://www.tnaflix.com/amateur-porn/test-video/video12345');
  assert.equal(result.name, 'A Test Video');
  assert.equal(result.poster, 'https://img.tnaflix.com/player-poster.jpg');
  assert.match(result.description, /sample public video description/);
  assert.ok(result.genres.includes('amateur'));
  assert.equal(result.extra.videoId, '12345');
  assert.equal(result.extra.sourceCount, 4);
  assert.deepEqual(result.extra.sourceFormats.sort(), ['dash', 'hls', 'mp4', 'webm']);
});


test('TNAFlix detail metadata prefers the player poster over Open Graph artwork', () => {
  const id = 'https://www.tnaflix.com/amateur-porn/test-video/video12345';
  const playerPoster = 'https://img.tnaflix.com/a16:9q80w920/player.jpg?token=keep';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:image" content="https://img.tnaflix.com/og.jpg">',
      '<video id="video-player" poster="' + playerPoster + '"></video>',
      '<div class="plyr__poster" style="background-image: url(https://img.tnaflix.com/plyr.jpg)"></div>',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Tube8 — metadata", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createTube8 = require('./tube8');

const provider = createTube8();

test('Tube8 extracts only unique thumbnail anchors from the main listing', () => {
  const html = [
    '<div class="video_listing full-row-thumbs topRightPlace">',
    ' <div class="video-box pc js_video-box">',
    '  <a class="video-box-image" data-testid="plw_video_thumbnail_link" href="/porn-video/318782461/" title="Am I your type? Text me 😊">',
    '   <img data-src="https://pix-cdn77.t8cdn.com/thumbs/sample.jpg" alt="Am I your type? Text me 😊">',
    '  </a>',
    '  <div class="thumb-info-wrapper"><a class="video-title-text" href="/porn-video/318782461/">Title duplicate</a></div>',
    ' </div>',
    ' <div class="video-box"><a href="/porn-video/318782391/"><img alt="Missing test id"></a></div>',
    '</div>',
    '<div class="sidebar"><a data-testid="plw_video_thumbnail_link" href="/porn-video/999999999/"><img alt="Sidebar item"></a></div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html, 'https://www.tube8.es/newest.html');
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.tube8.es/porn-video/318782461/');
  assert.equal(metas[0].name, 'Am I your type? Text me 😊');
  assert.equal(metas[0].poster, 'https://pix-cdn77.t8cdn.com/thumbs/sample.jpg');
});


test('Tube8 parses Open Graph metadata and tags', () => {
  const id = 'https://www.tube8.es/porn-video/318448501/';
  const parsed = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:title" content="Sample Tube8 Video | Tube8">',
      '<meta property="og:image" content="https://pix-cdn77.t8cdn.com/poster.jpg">',
      '<meta property="og:description" content="A test description">',
      '<meta name="keywords" content="amateur, sample tag">',
    ].join('\n'),
  });

  assert.equal(parsed.id, id);
  assert.equal(parsed.name, 'Sample Tube8 Video');
  assert.equal(parsed.poster, 'https://pix-cdn77.t8cdn.com/poster.jpg');
  assert.deepEqual(parsed.genres, ['amateur', 'sample tag']);
});


test('Tube8 detail metadata prefers the MGP player poster and preserves the full URL', () => {
  const id = 'https://www.tube8.es/porn-video/318448501/';
  const playerPoster = 'https://ei.phncdn.com/videos/sample/original/player.jpg?hash=keep';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:image" content="https://pix-cdn77.t8cdn.com/og.jpg">',
      '<div class="mgp_videoWrapper"><div class="mgp_videoPoster"><picture>',
      '<img src="' + playerPoster + '">',
      '</picture></div></div>',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});


test('Tube8 catalog prefers its displayed card image before fallback poster attributes', () => {
  const displayed = 'https://pix-cdn77.t8cdn.com/thumbs/displayed-card.jpg';
  const metas = provider.getCatalogMetas([
    '<div class="video_listing full-row-thumbs">',
    '<div class="video-box">',
    '<a class="video-box-image" data-testid="plw_video_thumbnail_link" href="/porn-video/318448501/" title="Card artwork sample">',
    '<img src="' + displayed + '" data-poster="https://pix-cdn77.t8cdn.com/thumbs/fallback-poster.jpg" alt="Card artwork sample">',
    '</a></div></div>',
  ].join(''), 'https://www.tube8.es/newest.html');

  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, displayed);
});

});

describe("Upornia — metadata", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createUpornia = require('./upornia');

const provider = createUpornia();
const samplePage =
  'https://www.upornia.com/videos/6292023/shameless-whore-mind-blowing-porn/';

test('Upornia builds metadata buckets and parses categories and tags', () => {
  assert.equal(
    provider.getMetadataApiUrl('6292023'),
    'https://www.upornia.com/api/json/video/86400/6000000/6292000/6292023.json'
  );
  assert.equal(provider.getMetadataApiUrl('../bad'), null);

  const result = provider.parseMetadataVideo({
    video_id: '6292023',
    dir: 'sample-video',
    title: 'Sample Video',
    description: 'A sample description',
    thumb: '/contents/videos_screenshots/6292000/6292023/360x240/1.jpg',
    categories: {
      47: { title: 'HD', dir: 'hd' },
      48: { title: 'Amateur', dir: 'amateur' },
    },
    tags: {
      1: { title: 'Outdoor', dir: 'outdoor' },
      2: { title: 'HD', dir: 'hd' },
    },
  }, samplePage);

  assert.equal(result.id, 'https://www.upornia.com/videos/6292023/sample-video/');
  assert.equal(result.name, 'Sample Video');
  assert.equal(result.description, 'A sample description');
  assert.deepEqual(result.genres, ['HD', 'Amateur', 'Outdoor']);
  assert.match(result.poster, /tn\.upornia\.com|www\.upornia\.com/);
});


test('Upornia getMetadata calls the app-derived metadata API', async () => {
  const testProvider = createUpornia();
  let requestedUrl = '';

  testProvider.fetchHtml = async url => {
    assert.equal(url, samplePage);
    return '<html></html>';
  };

  testProvider.fetchJson = async url => {
    requestedUrl = url;
    return {
      data: {
        video: {
          video_id: '6292023',
          dir: 'metadata-sample',
          title: 'Metadata Sample',
          thumb: '/contents/sample.jpg',
        },
      },
    };
  };

  const result = await testProvider.getMetadata({ id: samplePage });

  assert.equal(
    requestedUrl,
    'https://www.upornia.com/api/json/video/86400/6000000/6292000/6292023.json'
  );
  assert.equal(result.name, 'Metadata Sample');
  assert.equal(
    result.id,
    'https://www.upornia.com/videos/6292023/metadata-sample/'
  );
});


test('Upornia detail metadata prefers the JW player preview over API thumbnails', () => {
  const playerPoster = 'https://tn.upornia.com/contents/videos_screenshots/6292000/6292023/preview.jpg?token=keep';
  const result = provider.parseMetadataVideo({
    video_id: '6292023',
    dir: 'sample-video',
    title: 'Sample Video',
    thumb: '/contents/videos_screenshots/6292000/6292023/360x240/1.jpg',
  }, samplePage, [
    '<div class="videoplayer" style="background-image: url(https://tn.upornia.com/outer-preview.jpg)">',
    '<div class="jw-preview" style="background-image: url(\'' + playerPoster + '\')"></div>',
    '</div>',
  ].join(''));

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Xhamster — metadata", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createXhamster = require('./xhamster');

const provider = createXhamster();

test('XHamster catalog prefers the displayed card src over embedded thumbnail variants', () => {
  const pageUrl = 'https://xhamster.com/videos/artwork-sample';
  const displayed = 'https://thumb-v3.xhcdn.com/sample/1280x720.webp';
  const payload = {
    videoList: [{
      pageURL: pageUrl,
      title: 'Artwork sample',
      thumbURL: 'https://thumb-v3.xhcdn.com/sample/526x298-thumb.webp',
      imageURL: 'https://thumb-v3.xhcdn.com/sample/fallback.webp',
    }],
  };
  const html = 'window.initials = ' + JSON.stringify(payload) + ';' +
    '<div class="video-thumb"><a href="' + pageUrl + '"><img src="' + displayed +
    '" srcset="https://thumb-v3.xhcdn.com/sample/526x298.webp 526w"></a></div>' +
    '<!--' + 'x'.repeat(1100) + '-->';

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, displayed);
});


test('XHamster detail metadata prefers the player preload image over videoModel thumbURL', () => {
  const id = 'https://xhamster.com/videos/artwork-sample';
  const playerPoster = 'https://thumb-v3.xhcdn.com/sample/1280x720-player.webp?hash=keep';
  const payload = {
    videoEntity: { title: 'Artwork sample' },
    videoModel: {
      title: 'Artwork sample',
      description: 'Description',
      thumbURL: 'https://thumb-v3.xhcdn.com/sample/526x298-thumb.webp',
      sources: {},
    },
  };
  const result = createXhamster().parseVideoPage({
    id,
    html: 'window.initials = ' + JSON.stringify(payload) + ';' +
      '<img class="xp-preload-image" src="' + playerPoster + '">',
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});

describe("Xnxx — metadata", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXnxx = require('./xnxx');

const PAGE_URL = 'https://www.xnxx.com/video-123456/sample-video/';
const HLS_URL = 'https://cdn.example.com/xnxx/master.m3u8';

function makePageHtml(sourceUrl) {
  return [
    '<meta property="og:title" content="XNXX Sample clip">',
    '<meta property="og:image" content="https://images.example.com/xnxx-poster.jpg">',
    '<meta name="description" content="Sample description">',
    '<meta name="keywords" content="sample, test">',
    '<script>html5player.setVideoHLS("' + sourceUrl + '");</script>',
  ].join('\n');
}

test('XNXX catalog preserves exact modern thumbnail URLs and deduplicates cards', () => {
  const provider = createXnxx();
  const poster = 'https://thumb-cdn77.xnxx-cdn.com/4fd36786-eab8-47ac-962a-89582b413a69/6/xn_18_t.jpg';
  const html = [
    '<div class="thumb-block">',
    '<a href="/video-123456/sample-video/"><img data-src="' + poster + '" alt="Sample clip"></a>',
    '<div class="thumb-under"><p><a href="/video-123456/sample-video/">  Sample   clip </a></p></div>',
    '</div>',
    '<div class="thumb-block">',
    '<a href="/video-123456/sample-video/?from=related"><img data-src="' + poster + '"></a>',
    '</div>',
  ].join('\n');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].id, 'https://www.xnxx.com/video-123456/sample-video');
  assert.equal(metas[0].type, 'movie');
  assert.equal(metas[0].name, 'Sample clip');
  assert.equal(metas[0].poster, poster);
});


test('XNXX metadata parsing extracts the player source and page details', () => {
  const provider = createXnxx();
  const parsed = provider.parseVideoPage({ id: PAGE_URL, html: makePageHtml(HLS_URL) });

  assert.equal(parsed.videoPageUrl, HLS_URL);
  assert.equal(parsed.metaResponse.id, PAGE_URL);
  assert.equal(parsed.metaResponse.name, 'Sample clip');
  assert.equal(parsed.metaResponse.description, 'Sample description');
  assert.equal(parsed.metaResponse.poster, 'https://images.example.com/xnxx-poster.jpg');
  assert.deepEqual(parsed.metaResponse.genres, ['sample', 'test']);
});


test('XNXX detail metadata uses the trusted main-player artwork and preserves AVIF URLs', () => {
  const playerPoster =
    'https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_29_p.avif?secure=keep';
  const result = createXnxx().parseVideoPage({
    id: PAGE_URL,
    html: makePageHtml(HLS_URL).replace(
      '</script>',
      '</script><div class="video-bg-pic"><div class="video-pic"><img src="' + playerPoster + '"></div></div>'
    ),
  });

  assert.equal(result.metaResponse.poster, playerPoster);
  assert.equal(result.metaResponse.background, playerPoster);
});


test('XNXX catalog preserves the exact declared AVIF thumbnail URL', () => {
  const displayed = 'https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_15_t.avif?sig=keep';
  const metas = createXnxx().getCatalogMetas(
    '<div class="thumb-block"><a href="/video-123456/sample-video/">' +
    '<img src="' + displayed + '" alt="Sample clip"></a></div>'
  );

  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, displayed);
});


test('XNXX catalog skips placeholders, prefers AVIF, and keeps an exact same-frame JPG retry', () => {
  const videoDirectory = '01234567-89ab-cdef-0123-456789abcdef/8/';
  const avif = 'https://thumb-cdn77.xnxx-cdn.com/' + videoDirectory + 'xn_19_t.avif?sig=preserve';
  const jpegFallback = 'https://thumb-cdn77.xnxx-cdn.com/' + videoDirectory + 'xn_19_t.jpg';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video-1lazy123/1/0/sample">',
    '<img src="https://assets-cdn77.xnxx-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src="' + jpegFallback + '"',
    ' data-src-avif="' + avif + '"',
    ' data-sfwthumb-avif="https://thumb-cdn77.xnxx-cdn.com/' + videoDirectory + 'xv_24_t.avif"',
    ' data-mzl="https://thumb-cdn77.xnxx-cdn.com/' + videoDirectory + 'mozaique_listing.jpg"',
    ' data-pvv="https://thumb-cdn77.xnxx-cdn.com/' + videoDirectory + 'preview.mp4">',
    '</a></div></div></div></div>',
  ].join('');

  const metas = createXnxx().getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, avif);
  assert.equal(metas[0]._rawPosterUrl, jpegFallback);
  assert.equal(Object.keys(metas[0]).includes('_rawPosterUrl'), false);
});


test('XNXX catalog accepts video and search-video card routes with trusted posters', () => {
  const provider = createXnxx();
  const relativePoster = 'https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_19_t.avif?sig=relative';
  const absolutePoster = 'https://thumbs-gcore.xnxx-cdn.com/fedcba98-7654-3210-fedc-ba9876543210/0/xn_22_t.avif?sig=absolute';
  const searchPoster = 'https://thumb-cdn77.xnxx-cdn.com/00112233-4455-6677-8899-aabbccddeeff/6/xv_7_t.jpg';
  const html = [
    '<div class="mozaique cust-nb-cols virtual-listing">',
    '<div class="thumb-block with-uploader">',
    '<div class="thumb-inside"><div class="thumb">',
    '<a href="/video-1jc3go9e/61545531/0/relative-video"><img src="' + relativePoster + '"></a>',
    '</div></div>',
    '<div class="thumb-under"><p><a href="/video-1jc3go9e/61545531/0/relative-video" title="Relative video">Relative video</a></p></div>',
    '</div>',
    '<div class="thumb-block with-uploader">',
    '<div class="thumb-inside"><div class="thumb">',
    '<a href="https://www.xnxx.com/video-1jca0i63/61545531/20/absolute-video"><img src="' + absolutePoster + '"></a>',
    '</div></div>',
    '<div class="thumb-under"><p><a title="Absolute video">Absolute video</a></p></div>',
    '</div>',
    '<div class="thumb-block with-uploader">',
    '<div class="thumb-inside"><div class="thumb">',
    '<a href="/search-video/opaque_base64_blob"><img src="' + searchPoster + '"></a>',
    '</div></div>',
    '<div class="thumb-under"><p><a title="Search video">Search video</a></p></div>',
    '</div>',
    '<div class="thumb-block"><a href="https://not-xnxx.example/video-invalid/61545531/0/invalid"><img src="' + relativePoster + '"></a></div>',
    '</div>',
  ].join('');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 3);
  assert.deepEqual(metas.map(item => item.id), [
    'https://www.xnxx.com/video-1jc3go9e/61545531/0/relative-video',
    'https://www.xnxx.com/video-1jca0i63/61545531/20/absolute-video',
    'https://www.xnxx.com/search-video/opaque_base64_blob',
  ]);
  assert.deepEqual(metas.map(item => item.poster), [relativePoster, absolutePoster, searchPoster]);
  assert.deepEqual(metas.map(item => item.name), ['Relative video', 'Absolute video', 'Search video']);
});


test('XNXX resolves THUMBNUM from a matching declared player thumbnail frame', async () => {
  const provider = createXnxx();
  const firstDirectory = '01234567-89ab-cdef-0123-456789abcdef/8/';
  const secondDirectory = 'fedcba98-7654-3210-fedc-ba9876543210/6/';
  const firstTemplate =
    'https://thumb-cdn77.xnxx-cdn.com/' + firstDirectory + 'xn_THUMBNUM_t.avif?sig=preserve';
  const secondTemplate =
    'https://thumb-cdn77.xnxx-cdn.com/' + secondDirectory + 'xn_THUMBNUM_t.avif';
  const firstId = 'https://www.xnxx.com/video-1frame01/12345/sample-a';
  const secondId = 'https://www.xnxx.com/video-1frame02/12345/sample-b';
  const listingHtml = [
    '<div class="mozaique">',
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video-1frame01/12345/THUMBNUM/sample-a">',
    '<img src="https://assets-cdn77.xnxx-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + firstTemplate + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p><a title="Sample A">Sample A</a></p></div></div>',
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video-1frame02/12345/THUMBNUM/sample-b">',
    '<img src="https://assets-cdn77.xnxx-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + secondTemplate + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p><a title="Sample B">Sample B</a></p></div></div>',
    '</div>',
  ].join('');

  const detailPages = new Map([
    [
      firstId,
      '<div class="video-bg-pic"><div class="video-pic"><img src="https://thumb-cdn77.xnxx-cdn.com/' + firstDirectory + 'xn_3_p.avif"></div></div>' +
      '<script>' +
      'html5player.setThumbUrl("https://thumb-cdn77.xnxx-cdn.com/' + firstDirectory + 'xn_7_p.avif");' +
      'html5player.setThumbUrl169("https://thumb-cdn77.xnxx-cdn.com/' + firstDirectory + 'xn_15_p.avif");' +
      '</script>',
    ],
    [
      secondId,
      '<script>html5player.setThumbUrl169("https://thumb-cdn77.xnxx-cdn.com/other-video/6/xn_12_p.avif");</script>',
    ],
  ]);

  const initialUrl = provider.getInitialUrl();
  provider.fetchHtml = async url => {
    if (url === initialUrl) return listingHtml;
    if (url === initialUrl + '/1') return '';
    return detailPages.get(url) || '';
  };

  const result = await provider.handleCatalog({ type: 'movie', id: 'xnxx' });
  assert.equal(result.metas.length, 2);
  assert.deepEqual(
    result.metas.map(item => item.id),
    [firstId, secondId],
    'XNXX IDs must remove only the THUMBNUM segment and preserve the video slug'
  );

  // setThumbUrl169 is the 16:9 catalog frame and is preferred over setThumbUrl.
  const resolved =
    'https://thumb-cdn77.xnxx-cdn.com/' + firstDirectory + 'xn_15_p.avif';
  assert.equal(result.metas[0].poster, resolved);
  assert.equal(result.metas[0].landscapePoster, resolved);
  assert.equal(result.metas[0].background, resolved);
  assert.equal(result.metas[0].posterShape, 'landscape');

  // A declaration from a different video directory cannot fill the template.
  const fallback = 'https://thumb-cdn77.xnxx-cdn.com/default.jpg';
  assert.equal(result.metas[1].poster, fallback);
  assert.equal(result.metas[1].landscapePoster, fallback);
  assert.equal(result.metas[1].background, fallback);
  assert.doesNotMatch(result.metas[1].poster, /THUMBNUM/i);
});


test('XNXX accepts the observed Gcore modern thumbnail origin but rejects untrusted catalog hosts', () => {
  const provider = createXnxx();
  const gcore = 'https://thumbs-gcore.xnxx-cdn.com/fedcba98-7654-3210-fedc-ba9876543210/0/xn_27_t.jpg';
  const metas = provider.getCatalogMetas([
    '<div class="thumb-block"><a href="/video-gcore123/sample"><img src="' + gcore + '"></a></div>',
    '<div class="thumb-block"><a href="/video-evil123/sample"><img src="https://evil.xnxx-cdn.com/fedcba98-7654-3210-fedc-ba9876543210/0/xn_27_t.jpg"></a></div>',
    '<div class="thumb-block"><a href="/video-http123/sample"><img src="http://thumbs-gcore.xnxx-cdn.com/fedcba98-7654-3210-fedc-ba9876543210/0/xn_27_t.jpg"></a></div>',
    '<div class="thumb-block"><a href="/video-assets123/sample"><img src="https://assets-cdn77.xnxx-cdn.com/fedcba98-7654-3210-fedc-ba9876543210/0/xn_27_t.jpg"></a></div>',
  ].join(''));

  assert.equal(metas.length, 4);
  assert.equal(metas[0].poster, gcore);
  assert.equal(metas[1].poster, 'https://thumb-cdn77.xnxx-cdn.com/default.jpg');
  assert.equal(metas[2].poster, 'https://thumb-cdn77.xnxx-cdn.com/default.jpg');
  assert.equal(metas[3].poster, 'https://thumb-cdn77.xnxx-cdn.com/default.jpg');
});


test('XNXX keeps the older hash-based picture-CDN thumbnail URL exact without rewriting it', () => {
  const legacy = 'https://cdn77-pic.xnxx-cdn.com/videos/thumbs169xnxxll/b8/e2/25/b8e225510c582e2f9500f48eb8674ac6/b8e225510c582e2f9500f48eb8674ac6.5.jpg';
  const metas = createXnxx().getCatalogMetas(
    '<div class="thumb-block"><a href="/video-legacy123/sample"><img src="' + legacy + '"></a></div>'
  );

  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, legacy);
});


test('XNXX detail metadata prefers a trusted 16:9 setter and falls back past invalid setter URLs', () => {
  const declared = 'https://thumbs-gcore.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_25_p.avif';
  const generic = 'https://thumbs-gcore.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_24_p.avif';
  const result = createXnxx().parseVideoPage({
    id: PAGE_URL,
    html: [
      '<meta property="og:title" content="XNXX declared thumbnail">',
      '<script>html5player.setThumbUrl("' + generic + '");</script>',
      '<script>html5player.setThumbUrl169("https://assets-cdn77.xnxx-cdn.com/invalid.jpg");</script>',
      '<script>html5player.setThumbUrl169("' + declared + '");</script>',
    ].join(''),
  });

  assert.equal(result.metaResponse.poster, declared);
  assert.equal(result.metaResponse.background, declared);
});


test('XNXX preserves a trusted card-declared _p AVIF and only pairs its same-frame _p JPG', () => {
  const directory = 'abcdef12-3456-7890-abcd-ef1234567890/8/';
  const avif = 'https://thumb-cdn77.xnxx-cdn.com/' + directory + 'xn_15_p.avif?sig=keep';
  const sameFrameJpeg = 'https://thumb-cdn77.xnxx-cdn.com/' + directory + 'xn_15_p.jpg';
  const otherVariantJpeg = 'https://thumb-cdn77.xnxx-cdn.com/' + directory + 'xn_15_t.jpg';
  const html = [
    '<div class="thumb-block">',
    '<a href="/video-player123/sample">',
    '<img data-src-avif="' + avif + '" data-src="' + sameFrameJpeg + '" ',
    'data-thumb_url169="' + otherVariantJpeg + '">',
    '</a></div>',
  ].join('');

  const metas = createXnxx().getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, avif);
  assert.equal(metas[0]._rawPosterUrl, sameFrameJpeg);
  assert.notEqual(metas[0]._rawPosterUrl, otherVariantJpeg);
});


test('XNXX does not overwrite a trusted direct poster with recovery from another THUMBNUM attribute', async () => {
  const provider = createXnxx();
  const direct = 'https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_19_t.avif';
  const template = 'https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_THUMBNUM_t.avif';
  const html = [
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video-direct123/sample">',
    '<img src="' + direct + '" data-src-avif="' + template + '">',
    '</a></div></div></div>',
  ].join('');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, direct);

  let detailFetchCount = 0;
  provider.fetchHtml = async () => {
    detailFetchCount += 1;
    return '<script>html5player.setThumbUrl169("https://thumb-cdn77.xnxx-cdn.com/01234567-89ab-cdef-0123-456789abcdef/8/xn_22_p.avif");</script>';
  };
  await provider.resolveCatalogThumbs(metas);

  assert.equal(metas[0].poster, direct);
  assert.equal(detailFetchCount, 0);
});


test('XNXX does not resolve a THUMBNUM template from a different thumbnail filename prefix', async () => {
  const provider = createXnxx();
  const directory = '01234567-89ab-cdef-0123-456789abcdef/8/';
  const template = 'https://thumb-cdn77.xnxx-cdn.com/' + directory + 'xv_THUMBNUM_t.avif';
  const html = [
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video-prefix123/sample/THUMBNUM">',
    '<img data-src-avif="' + template + '">',
    '</a></div></div></div>',
  ].join('');
  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 1);

  provider.fetchHtml = async () =>
    '<script>html5player.setThumbUrl169("https://thumb-cdn77.xnxx-cdn.com/' +
    directory + 'xn_15_p.avif");</script>';
  await provider.resolveCatalogThumbs(metas);

  assert.equal(metas[0].poster, 'https://thumb-cdn77.xnxx-cdn.com/default.jpg');
});

});

describe("Xvideos — metadata", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXvideos = require('./xvideos');

const PAGE_URL = 'https://www.xvideos.com/video123456/sample-video/';
const HLS_URL = 'https://cdn.example.com/xvideos/master.m3u8';

function makePageHtml(sourceUrl) {
  return [
    '<meta property="og:title" content="XVideos Video Sample clip">',
    '<meta property="og:image" content="https://images.example.com/xvideos-poster.jpg">',
    '<meta name="description" content="Sample description">',
    '<meta name="keywords" content="sample, test">',
    '<div class="video-tags"><a href="/tags/sample/">Sample tag</a></div>',
    '<script>html5player.setVideoHLS("' + sourceUrl + '");</script>',
  ].join('\n');
}

test('XVideos metadata parsing extracts the player source and page details', () => {
  const provider = createXvideos();
  const parsed = provider.parseVideoPage({ id: PAGE_URL, html: makePageHtml(HLS_URL) });

  assert.equal(parsed.videoPageUrl, HLS_URL);
  assert.equal(parsed.metaResponse.id, PAGE_URL);
  assert.equal(parsed.metaResponse.name, 'Sample clip');
  assert.equal(parsed.metaResponse.description, 'Sample description');
  assert.equal(parsed.metaResponse.poster, 'https://images.example.com/xvideos-poster.jpg');
  assert.deepEqual(parsed.metaResponse.genres, ['sample', 'test']);
  assert.equal(parsed.metaResponse.links[0].name, 'Sample tag');
});


test('XVideos detail metadata uses the main player artwork and preserves AVIF URLs', () => {
  const playerPoster = 'https://thumb-cdn77.xvideos-cdn.com/token/8/xv_20_p.avif?secure=keep';
  const result = createXvideos().parseVideoPage({
    id: PAGE_URL,
    html: makePageHtml(HLS_URL).replace(
      '</script>',
      '</script><div class="video-bg-pic"><div class="video-pic"><img src="' + playerPoster + '"></div></div>'
    ),
  });

  assert.equal(result.metaResponse.poster, playerPoster);
  assert.equal(result.metaResponse.background, playerPoster);
});


test('XVideos catalog prefers the displayed AVIF image over safe-frame alternatives', () => {
  const displayed = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_16_t.avif';
  const lazyAvif = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_22_t.avif';
  const metas = createXvideos().getCatalogMetas(
    '<div class="thumb-block"><a href="/video123456/sample-video/">' +
    '<img src="' + displayed + '" data-src-avif="' + lazyAvif + '" data-src="https://thumb-cdn77.xvideos-cdn.com/token/xv_18_t.jpg" data-sfwthumb="https://thumb-cdn77.xvideos-cdn.com/token/sfw.jpg" data-mzl="https://thumb-cdn77.xvideos-cdn.com/token/mosaic.jpg">' +
    '</a></div>'
  );

  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, displayed);
});


test('XVideos catalog skips the lazy placeholder and prefers the source AVIF thumbnail', () => {
  const avif = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_23_t.avif?sig=preserve';
  const jpegFallback = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_23_t.jpg';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.lazy123/1/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src="' + jpegFallback + '"',
    ' data-src-avif="' + avif + '"',
    ' data-sfwthumb-avif="https://thumb-cdn77.xvideos-cdn.com/token/xv_25_t.avif"',
    ' data-mzl="https://thumb-cdn77.xvideos-cdn.com/token/mozaique_listing.jpg"',
    ' data-pvv="https://thumb-cdn77.xvideos-cdn.com/token/preview.mp4">',
    '</a></div></div></div></div>',
  ].join('');

  const metas = createXvideos().getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].poster, avif);
});


test('XVideos catalog reads the card thumbnail anchor for relative and absolute same-site links', () => {
  const provider = createXvideos();
  const relativePoster = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_6_t.avif?sig=relative';
  const absolutePoster = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_8_t.avif?sig=absolute';
  const html = `
    <div class="mozaique virtual-listing">
      <div class="thumb-block">
        <div class="thumb-inside"><div class="thumb">
          <a href="/video.relative123/61545048/0/relative-video">
            <img src="${relativePoster}" data-sfwthumb="https://thumb-cdn77.xvideos-cdn.com/token/other.jpg"
              data-mzl="https://thumb-cdn77.xvideos-cdn.com/token/mozaique_listing.jpg"
              data-pvv="https://thumb-cdn77.xvideos-cdn.com/token/preview.mp4">
            <div class="videopv"><a href="https://cdn.example.com/preview.mp4"></a></div>
          </a>
        </div></div>
        <div class="thumb-under"><p class="title"><a href="/video.relative123/61545048/0/relative-video" title="Relative video">Relative video <span class="duration">4 min</span></a></p><p class="metadata"><a href="/uploader">Uploader</a></p></div>
      </div>
      <div class="thumb-block">
        <div class="thumb-inside"><div class="thumb">
          <a href="https://www.xvideos.com/video.absolute456/61545048/26/absolute-video"><img src="${absolutePoster}" data-sfwthumb="https://thumb-cdn77.xvideos-cdn.com/token/other-frame.jpg"></a>
        </div></div>
        <div class="thumb-under"><p class="title"><a href="https://www.xvideos.com/video.absolute456/61545048/26/absolute-video" title="Absolute video">Absolute video <span class="duration">5 min</span></a></p><p class="metadata"><a href="/uploader">Uploader</a></p></div>
      </div>
      <div class="thumb-block">
        <div class="thumb-inside"><div class="thumb">
          <a href="https://not-xvideos.example/video.invalid/1/0/invalid"><img src="https://thumb-cdn77.xvideos-cdn.com/token/invalid.avif"></a>
        </div></div>
      </div>
    </div>
    <div class="thumb-block"><a href="/video.outside999/1/0/outside"><img src="https://thumb-cdn77.xvideos-cdn.com/token/outside.avif"></a></div>
  `;
  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 2);
  assert.deepEqual(metas.map(item => item.id), [
    'https://www.xvideos.com/video.relative123/61545048/0/relative-video',
    'https://www.xvideos.com/video.absolute456/61545048/26/absolute-video',
  ]);
  assert.deepEqual(metas.map(item => item.poster), [relativePoster, absolutePoster]);
  assert.deepEqual(metas.map(item => item.name), ['Relative video', 'Absolute video']);
});


test('XVideos catalog rejects untrusted and insecure image hosts and continues to a valid Gcore candidate', () => {
  const validGcore = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_23_t.avif';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.rejectposter001/1/0/sample">',
    '<img src="https://images.example.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_22_t.jpg"',
    ' data-src-avif="http://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_23_t.avif"',
    ' data-src="' + validGcore + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Validated poster">Validated poster</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, validGcore);
});


test('XVideos catalog does not use an unrecognized external image as a poster', () => {
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.rejectposter002/1/0/sample">',
    '<img src="https://images.example.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_22_t.jpg">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Untrusted poster">Untrusted poster</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');
});


test('XVideos catalog skips unresolved thumbnail templates without guessing a frame', () => {
  const provider = createXvideos();
  const jpegFallback = 'https://thumb-cdn77.xvideos-cdn.com/token/xv_19_t.jpg';
  const html = [
    '<div class="mozaique">',
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video.template001/1/0/unresolved-template">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/token/xv_THUMBNUM_t.avif"',
    ' data-src="https://thumb-cdn77.xvideos-cdn.com/token/xv_THUMBNUM_t.jpg">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Unresolved template">Unresolved template</a></p></div></div>',
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb">',
    '<a href="/video.template002/1/0/real-jpeg-fallback">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/token/xv_THUMBNUM_t.avif"',
    ' data-src="' + jpegFallback + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="JPEG fallback">JPEG fallback</a></p></div></div>',
    '</div>',
  ].join('');

  const metas = provider.getCatalogMetas(html);
  assert.equal(metas.length, 2);
  assert.equal(metas[0].poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');
  assert.equal(metas[1].poster, jpegFallback);
  assert.ok(metas.every(item => !/THUMBNUM/i.test(item.poster)));
});


test('XVideos catalog title comes from the card title link, not metadata links or duration text', () => {
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.title123/1/0/sample">',
    '<img src="https://thumb-cdn77.xvideos-cdn.com/token/xv_10_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under">',
    '<p class="title"><a title="Exact card title">Exact card title <span class="duration">16 min</span></a></p>',
    '<p class="metadata"><a href="/channel">Channel name</a></p>',
    '</div></div></div>',
  ].join('');

  const metas = createXvideos().getCatalogMetas(html);
  assert.equal(metas.length, 1);
  assert.equal(metas[0].name, 'Exact card title');
});


test('XVideos catalog exposes a same-frame JPEG retry URL while keeping AVIF primary', () => {
  const avif = 'https://thumb-cdn77.xvideos-cdn.com/video-a/8/xv_23_t.avif?avif_sig=keep';
  const jpeg = 'https://thumb-cdn77.xvideos-cdn.com/video-a/8/xv_23_t.jpg?jpg_sig=keep';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.fallback001/1/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + avif + '" data-src="' + jpeg + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Sample">Sample</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, avif);
  assert.equal(item._rawPosterUrl, jpeg);
  assert.equal(item.posterShape, 'landscape');
});


test('XVideos catalog preserves Gcore thumbnails and exact same-frame JPEG retry URLs', () => {
  const avif = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_23_t.avif?avif_sig=keep';
  const jpeg = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_23_t.jpg?jpg_sig=keep';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.gcoreposter001/1/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + avif + '" data-src="' + jpeg + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Gcore poster">Gcore poster</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, avif);
  assert.equal(item._rawPosterUrl, jpeg);
});


test('XVideos detail metadata recognizes a Gcore player-frame poster URL', () => {
  const gcorePoster = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_15_p.avif';
  const parsed = createXvideos().parseVideoPage({
    id: PAGE_URL,
    html: makePageHtml(HLS_URL).replace(
      '</script>',
      '</script><script>window.playerPoster="' + gcorePoster + '";</script>'
    ),
  });

  assert.equal(parsed.metaResponse.poster, gcorePoster);
});


test('XVideos catalog never pairs an AVIF poster with a different JPEG frame', () => {
  const avif = 'https://thumb-cdn77.xvideos-cdn.com/video-a/8/xv_23_t.avif';
  const jpeg = 'https://thumb-cdn77.xvideos-cdn.com/video-a/8/xv_22_t.jpg';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.fallback002/1/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + avif + '" data-src="' + jpeg + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Sample">Sample</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, avif);
  assert.equal(item._rawPosterUrl, undefined);
});


test('XVideos catalog skips the source no-image fallback and uses a real lazy thumbnail', () => {
  const avif = 'https://thumb-cdn77.xvideos-cdn.com/video-a/8/xv_10_t.avif';
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.noimg001/1/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/v3/img/skins/default/no-img.png"',
    ' data-src-avif="' + avif + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Sample">Sample</a></p></div>',
    '</div></div>',
  ].join('');

  const [item] = createXvideos().getCatalogMetas(html);
  assert.equal(item.poster, avif);
});


test('XVideos catalog recovers a default poster from the exact video-pic player image', async () => {
  const provider = createXvideos();
  const videoId = 'https://www.xvideos.com/video.playerfallback/123456';
  const playerPoster =
    'https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_p.avif?secure=preserve';
  const unrelatedPoster =
    'https://thumb-cdn77.xvideos-cdn.com/other-token/8/xv_9_p.avif';
  const existingPoster =
    'https://thumb-cdn77.xvideos-cdn.com/existing/8/xv_4_t.avif';

  const listingHtml = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.playerfallback/123456">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_THUMBNUM_t.avif"',
    ' data-src="https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_THUMBNUM_t.jpg">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Player fallback">Player fallback</a></p></div>',
    '</div>',
    '<div class="thumb-block"><div class="thumb-inside"><div class="thumb"><a href="/video.existingposter/123456">',
    '<img src="' + existingPoster + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Existing poster">Existing poster</a></p></div></div>',
    '</div>',
  ].join('');

  const metas = provider.getCatalogMetas(listingHtml);
  assert.equal(metas.length, 2);
  assert.equal(metas[0].poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');
  assert.equal(metas[1].poster, existingPoster);

  const fetched = [];
  provider.fetchHtml = async url => {
    fetched.push(url);
    return [
      '<script>var video_related=[{"i":"' + unrelatedPoster + '"}];</script>',
      '<meta property="og:image" content="' + unrelatedPoster + '">',
      '<script>html5player.setThumbUrl169("' + unrelatedPoster + '");</script>',
      '<div class="video-bg-pic"><div class="video-pic"><img src="' + playerPoster + '"></div></div>',
      '<div class="seek-thumb" style="background-image:url("' + unrelatedPoster + '")"></div>',
    ].join('');
  };

  await provider.resolveCatalogThumbs(metas);

  assert.deepEqual(fetched, [videoId]);
  assert.equal(metas[0].poster, playerPoster);
  assert.equal(metas[0].landscapePoster, playerPoster);
  assert.equal(metas[0].background, playerPoster);
  assert.equal(metas[0].posterShape, 'landscape');
  assert.equal(metas[1].poster, existingPoster);
});


test('XVideos recovers a THUMBNUM listing image from the exact same-directory setThumbUrl declaration', async () => {
  const provider = createXvideos();
  const directory = 'https://thumb-cdn77.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6';
  const declaredThumbnail = directory + '/xv_12_t.jpg';
  const unrelatedThumbnail =
    'https://thumb-cdn77.xvideos-cdn.com/another-video/6/xv_12_t.jpg';
  const sfwThumbnail = directory + '/xv_3_t.jpg';

  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.declaredthumb/61558395/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + directory + '/xv_THUMBNUM_t.avif"',
    ' data-src="' + directory + '/xv_THUMBNUM_t.jpg"',
    ' data-sfwthumb="' + sfwThumbnail + '">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Declared thumbnail">Declared thumbnail</a></p></div>',
    '</div></div>',
  ].join(''));

  assert.equal(item.poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');

  provider.fetchHtml = async () => [
    '<meta property="og:image" content="' + declaredThumbnail + '">',
    '<script>',
    'html5player.setThumbUrl("' + unrelatedThumbnail + '");',
    'html5player.setThumbUrl("' + declaredThumbnail + '");',
    'html5player.setThumbUrl169("' + directory + '/xv_1_p.avif");',
    'var unrelated="' + unrelatedThumbnail + '";',
    '</script>',
  ].join('');

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, declaredThumbnail);
  assert.equal(item.landscapePoster, declaredThumbnail);
  assert.equal(item.background, declaredThumbnail);
  assert.equal(item._posterRecoverySource, 'declared-player-thumbnail');
  assert.equal(item._rawPosterUrl, undefined);
  assert.equal(item._posterTemplateUrl, directory + '/xv_THUMBNUM_t.avif');
  assert.equal(Object.keys(item).includes('_posterTemplateUrl'), false);
});


test('XVideos recovers a THUMBNUM listing image from a same-directory Gcore setThumbUrl declaration', async () => {
  const provider = createXvideos();
  const directory = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6';
  const declaredThumbnail = directory + '/xv_12_t.jpg';
  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.gcoredeclared/61558395/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + directory + '/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Gcore declared">Gcore declared</a></p></div>',
    '</div></div>',
  ].join(''));

  provider.fetchHtml = async () =>
    '<script>html5player.setThumbUrl("' + declaredThumbnail + '");</script>';

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, declaredThumbnail);
  assert.equal(item.landscapePoster, declaredThumbnail);
  assert.equal(item.background, declaredThumbnail);
  assert.equal(item._posterRecoverySource, 'declared-player-thumbnail');
});


test('XVideos rejects a CDN77 declared thumbnail for a Gcore listing template', async () => {
  const provider = createXvideos();
  const directory = 'https://thumbs-gcore.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6';
  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.gcorecrosscdn/61558395/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + directory + '/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Cross CDN">Cross CDN</a></p></div>',
    '</div></div>',
  ].join(''));

  provider.fetchHtml = async () =>
    '<script>html5player.setThumbUrl("https://thumb-cdn77.xvideos-cdn.com/9eb2ed95-3d79-43e5-9e66-206ec1a947fa/6/xv_12_t.jpg");</script>';

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');
  assert.equal(item._posterRecoverySource, undefined);
});


test('XVideos rejects page-declared catalog thumbnails from a different CDN directory', async () => {
  const provider = createXvideos();
  const templateDirectory =
    'https://thumb-cdn77.xvideos-cdn.com/video-original/8';
  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.wrongdir/61558395/0/sample">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="' + templateDirectory + '/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Wrong directory">Wrong directory</a></p></div>',
    '</div></div>',
  ].join(''));

  provider.fetchHtml = async () => [
    '<meta property="og:image" content="https://thumb-cdn77.xvideos-cdn.com/related-video/8/xv_12_t.jpg">',
    '<script>',
    'html5player.setThumbUrl("https://thumb-cdn77.xvideos-cdn.com/related-video/8/xv_12_t.jpg");',
    '</script>',
  ].join('');

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, 'https://thumb-cdn77.xvideos-cdn.com/default.jpg');
  assert.equal(item._posterRecoverySource, undefined);
});


test('XVideos catalog uses a same-directory declared thumbnail when the player DOM image is untrusted', async () => {
  const provider = createXvideos();
  const html = [
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.untrustedfallback/123456">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/token/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Untrusted fallback">Untrusted fallback</a></p></div>',
    '</div></div>',
  ].join('');
  const [item] = provider.getCatalogMetas(html);

  provider.fetchHtml = async () =>
    '<div class="video-bg-pic"><div class="video-pic"><img src="https://images.example.com/xv_12_p.avif"></div></div>' +
    '<meta property="og:image" content="https://thumb-cdn77.xvideos-cdn.com/token/xv_12_t.jpg">';

  await provider.resolveCatalogThumbs([item]);

  assert.equal(
    item.poster,
    'https://thumb-cdn77.xvideos-cdn.com/token/xv_12_t.jpg'
  );
  assert.equal(item.landscapePoster, item.poster);
  assert.equal(item.background, item.poster);
  assert.equal(item._posterRecoverySource, 'declared-player-thumbnail');
});


test('XVideos detail metadata resolves only valid same-site tag links', () => {
  const html = makePageHtml(HLS_URL).replace(
    '<div class="video-tags"><a href="/tags/sample/">Sample tag</a></div>',
    [
      '<div class="video-tags">',
      '<a href="/tags/anal/">Anal</a>',
      '<a href="https://www.xvideos.com/tags/amateur/">Amateur</a>',
      '<a href="https://example.com/tags/external/">External</a>',
      '<a href="javascript:alert(1)">Invalid</a>',
      '<a>No href</a>',
      '</div>',
    ].join('')
  );

  const parsed = createXvideos().parseVideoPage({ id: PAGE_URL, html });

  assert.deepEqual(
    parsed.metaResponse.links.map(link => [link.name, link.url]),
    [
      ['Anal', 'https://www.xvideos.com/tags/anal/'],
      ['Amateur', 'https://www.xvideos.com/tags/amateur/'],
    ]
  );
});


test('XVideos detail metadata rejects invalid protocols and placeholder artwork', () => {
  const invalidProtocolHtml = makePageHtml(HLS_URL).replace(
    'https://images.example.com/xvideos-poster.jpg',
    'javascript:alert(1)'
  );
  const placeholderHtml = makePageHtml(HLS_URL).replace(
    'https://images.example.com/xvideos-poster.jpg',
    'https://thumb-cdn77.xvideos-cdn.com/default.jpg'
  );

  const provider = createXvideos();
  const invalidProtocol = provider.parseVideoPage({ id: PAGE_URL, html: invalidProtocolHtml });
  const placeholder = provider.parseVideoPage({ id: PAGE_URL, html: placeholderHtml });
  const defaultPoster = 'https://thumb-cdn77.xvideos-cdn.com/default.jpg';

  assert.equal(invalidProtocol.metaResponse.poster, defaultPoster);
  assert.equal(placeholder.metaResponse.poster, defaultPoster);
});


test('XVideos player-image fallback attaches only a declared exact same-frame JPEG retry', async () => {
  const provider = createXvideos();
  const playerAvif =
    'https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_p.avif?avif=keep';
  const matchingJpeg =
    'https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_p.jpg?jpeg=keep';

  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.playerjpeg/123456">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Player JPEG">Player JPEG</a></p></div>',
    '</div></div>',
  ].join(''));

  provider.fetchHtml = async () => [
    '<div class="video-bg-pic"><div class="video-pic"><img src="' + playerAvif + '"></div></div>',
    '<script>window.explicitJpeg="' + matchingJpeg + '";</script>',
    '<script>html5player.setThumbUrl("https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_t.jpg");</script>',
  ].join('');

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, playerAvif);
  assert.equal(item._rawPosterUrl, matchingJpeg);
});


test('XVideos player-image fallback never derives a JPEG from another frame or thumbnail variant', async () => {
  const provider = createXvideos();
  const playerAvif =
    'https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_p.avif';

  const [item] = provider.getCatalogMetas([
    '<div class="mozaique"><div class="thumb-block">',
    '<div class="thumb-inside"><div class="thumb"><a href="/video.playerjpegmiss/123456">',
    '<img src="https://assets-cdn77.xvideos-cdn.com/img/lightbox/lightbox-blank.gif"',
    ' data-src-avif="https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_THUMBNUM_t.avif">',
    '</a></div></div>',
    '<div class="thumb-under"><p class="title"><a title="Player JPEG miss">Player JPEG miss</a></p></div>',
    '</div></div>',
  ].join(''));

  provider.fetchHtml = async () => [
    '<div class="video-bg-pic"><div class="video-pic"><img src="' + playerAvif + '"></div></div>',
    '<script>window.otherFrame="https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_14_p.jpg";</script>',
    '<script>html5player.setThumbUrl("https://thumb-cdn77.xvideos-cdn.com/video-token/8/xv_15_t.jpg");</script>',
  ].join('');

  await provider.resolveCatalogThumbs([item]);

  assert.equal(item.poster, playerAvif);
  assert.equal(item._rawPosterUrl, undefined);
});


test('XVideos detail metadata falls through an invalid player image to valid page artwork', () => {
  const html = makePageHtml(HLS_URL).replace(
    '</script>',
    '</script><div class="video-bg-pic"><div class="video-pic"><img src="javascript:alert(1)"></div></div>'
  );

  const parsed = createXvideos().parseVideoPage({ id: PAGE_URL, html });
  assert.equal(
    parsed.metaResponse.poster,
    'https://images.example.com/xvideos-poster.jpg'
  );
});

});

describe("Youporn — metadata", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createYouporn = require('./youporn');

const provider = createYouporn();

test('YouPorn metadata parser reads Open Graph details and keywords', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Sample YouPorn Video | Youporn">
        <meta property="og:image" content="https://cdn.example.com/poster.jpg">
        <meta
          property="og:description"
          content="A sample video description."
        >
        <meta name="keywords" content="amateur, sample tag">
      </head>
      <body>
        <h1>Fallback title</h1>
      </body>
    </html>
  `;

  const id = 'https://www.you-porn.com/watch/103764461/';
  const result = provider.parseVideoPage({ id, html });

  assert.equal(result.id, id);
  assert.equal(result.type, 'movie');
  assert.equal(result.name, 'Sample YouPorn Video');
  assert.equal(result.poster, 'https://cdn.example.com/poster.jpg');
  assert.equal(result.posterShape, 'landscape');
  assert.match(result.description, /sample video description/i);
  assert.deepEqual(result.genres, ['amateur', 'sample tag']);
  assert.equal(result.videoPageUrl, id);
});


test('YouPorn detail metadata prefers the current video player poster', () => {
  const id = 'https://www.you-porn.com/watch/103764461/';
  const playerPoster = 'https://ei.phncdn.com/videos/sample/original/player.jpg?hash=keep';
  const result = provider.parseVideoPage({
    id,
    html: [
      '<meta property="og:image" content="https://cdn.example.com/og.jpg">',
      '<img class="videoElementPoster" src="' + playerPoster + '">',
    ].join(''),
  });

  assert.equal(result.poster, playerPoster);
  assert.equal(result.background, playerPoster);
});

});
