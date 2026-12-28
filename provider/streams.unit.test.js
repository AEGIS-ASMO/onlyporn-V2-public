'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const Provider = require('./provider');
const { catalogs, catalogNames } = require('../catalog');
const { loadProvider } = require('./index');

test('shared stream transformer rejects unsupported and credentialed URL schemes', () => {
  const provider = new Provider('https://example.com/', 'test-security-provider', 50);
  for (const unsafeUrl of [
    'javascript:alert(1)','file:///etc/passwd','data:text/plain,unsafe',
    'ftp://cdn.example.com/video.mp4','https://user:password@cdn.example.com/video.mp4',
  ]) {
    assert.equal(provider.transformStream('https://example.com/',{url:unsafeUrl}),null,
      'Unsafe stream URL must be rejected: '+unsafeUrl.split(':')[0]);
  }
  const relative=provider.transformStream('https://cdn.example.com/videos/page/',
    {url:'../1080/master.m3u8',name:'1080p'});
  assert.equal(relative.url,'https://cdn.example.com/videos/1080/master.m3u8');
});

test('HLS variant parsing preserves measured dimensions, bandwidth and codecs without guessing', () => {
  const provider=new Provider('https://example.com/','test-hls-provider',50);
  const playlist=[
    '#EXTM3U','#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=4800000,AVERAGE-BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="avc1.4d401f,mp4a.40.2",FRAME-RATE=30',
    '1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2200000,RESOLUTION=1280x720',
    '720/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000',
    'unknown-quality/index.m3u8',
  ].join('\n');
  const streams=provider.parseM3u8(playlist);
  assert.equal(streams.length,3);
  assert.deepEqual(streams.map(item=>item.height),[1080,720,undefined]);
  assert.deepEqual(streams.map(item=>item.name),['1080p','720p','900 kbps']);
  assert.equal(streams[0].width,1920);
  assert.equal(streams[0].bandwidth,4800000);
  assert.equal(streams[0].averageBandwidth,4000000);
  assert.equal(streams[0].codecs,'avc1.4d401f,mp4a.40.2');
  assert.equal(streams[0].frameRate,30);
  assert.equal(streams[2].resolution,undefined);
  assert.equal(streams[2].height,undefined);
});

test('provider stream handlers return a controlled empty result for malformed extractor responses', async () => {
  const provider=new Provider('https://example.com/','test-handler-provider',50);
  for(const malformed of [null,{}, {streams:null},{streams:'not-an-array'}]){
    provider.processStreams=async()=>malformed;
    assert.deepEqual(await provider.handleStream({type:Provider.TYPE,id:'https://example.com/video/1'}),{streams:[]});
  }
});

test('all registered providers reject unrelated source origins before selecting content', () => {
  const seen=new Set();
  for(const catalog of catalogs){
    const name=String(catalog.id).split('.')[0];
    if(seen.has(name))continue;
    seen.add(name);
    const provider=loadProvider(catalog.id);
    assert.equal(provider.activate('https://untrusted-example.invalid/video/1'),false,
      name+': accepted an unrelated source origin');
    assert.equal(provider.activate('javascript:alert(1)'),false,
      name+': accepted a non-HTTP source identifier');
  }
  assert.deepEqual([...seen].sort(),[...catalogNames].sort());
});

describe("Eporner — streams", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createEporner = require('./eporner');
const provider = createEporner();

test('Eporner converts valid hexadecimal hashes and rejects malformed values', () => {
  assert.equal(
    provider.hash('00000001000000020000000300000004'),
    '1234'
  );

  for (const invalidHash of [
    '',
    'invalid-hash',
    'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
    '1234567890abcdef1234567890abcde',
  ]) {
    assert.equal(provider.hash(invalidHash), '');
  }
});


test('Eporner selects DASH when HLS is unavailable', async () => {
  const result = await provider.selectSources({
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, 'https://cdn.example.com/video.mpd');
  assert.equal(result.streams[0].name, 'DASH');
});


test('Eporner rejects unsupported MP4 URL schemes', async () => {
  const result = await provider.selectSources({
    mp4: {
      bad: {
        src: 'javascript:alert(1)',
      },
      good: {
        src: 'https://cdn.example.com/video.mp4',
        label: '720p',
      },
    },
  });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, 'https://cdn.example.com/video.mp4');
});


test('Eporner retains HLS, DASH and MP4 alternatives', async () => {
  const testProvider = createEporner();

  testProvider.getStreams = async () => ({
    streams: [{
      url: 'https://cdn.example.com/master.m3u8',
      name: 'HLS',
      type: 'movie',
    }],
  });

  const result = await testProvider.selectSources({
    hls: {
      auto: {
        src: 'https://cdn.example.com/master.m3u8',
      },
    },
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
    mp4: {
      high: {
        src: 'https://cdn.example.com/video.mp4',
        label: '1080p',
      },
    },
  });

  assert.equal(result.streams.length, 3);

  assert.deepEqual(
    result.streams.map(stream => stream.name),
    ['HLS', 'DASH', '1080p · MP4']
  );
});


test('Eporner preserves page HLS when API request fails', async () => {
  const testProvider = createEporner();

  testProvider.fetchHtml = async () => `
    <script>
      EP.video = {
        id: 123,
        hash: '0123456789abcdef0123456789abcdef'
      };
    </script>
    https://cdn.example.com/page.m3u8
  `;

  testProvider.parseVideoPage = () => ({
    extra: {
      videoId: '123',
      hash: '0123456789abcdef0123456789abcdef',
    },
  });

  testProvider.getStreams = async () => ({
    streams: [{
      url: 'https://cdn.example.com/page.m3u8',
      name: 'HLS',
      type: 'movie',
    }],
  });

  testProvider.fetchJson = async () => {
    throw new Error('API unavailable');
  };

  const result = await testProvider.processStreams({
    id: 'https://www.eporner.com/video-test/',
  });

  assert.equal(result.streams.length, 1);
  assert.equal(
    result.streams[0].url,
    'https://cdn.example.com/page.m3u8'
  );
});


test('Eporner retains DASH and MP4 when HLS extraction fails', async () => {
  const testProvider = createEporner();

  testProvider.getStreams = async () => {
    throw new Error('HLS unavailable');
  };

  const result = await testProvider.selectSources({
    hls: {
      auto: {
        src: 'https://cdn.example.com/master.m3u8',
      },
    },
    dash: {
      auto: {
        src: 'https://cdn.example.com/video.mpd',
      },
    },
    mp4: {
      high: {
        src: 'https://cdn.example.com/video.mp4',
        label: '1080p',
      },
    },
  });

  assert.deepEqual(
    result.streams.map(stream => stream.url),
    [
      'https://cdn.example.com/master.m3u8',
      'https://cdn.example.com/video.mpd',
      'https://cdn.example.com/video.mp4',
    ]
  );
});


test('Eporner retains codec-specific H.265, VP9 and AV1 sources when the API exposes them', async () => {
  const testProvider = createEporner();

  const result = await testProvider.selectSources({
    h265: {
      auto: {
        src: 'https://cdn.example.com/1080p-h265.mp4',
        label: '1080p',
      },
    },
    vp9: {
      high: {
        src: 'https://cdn.example.com/720p-vp9.webm',
        label: '720p',
      },
    },
    av1: {
      auto: {
        src: 'https://cdn.example.com/2160p-av1.mp4',
        label: '2160p',
      },
    },
  });

  assert.deepEqual(
    result.streams.map(stream => stream.name),
    ['1080p · MP4 · H.265', '720p · WEBM · VP9', '2160p · MP4 · AV1']
  );
  assert.deepEqual(
    result.streams.map(stream => stream.resolution),
    ['1080p', '720p', '2160p']
  );
});


test('Eporner retains multiple HLS, DASH and MP4 entries from nested source groups', async () => {
  const testProvider = createEporner();
  testProvider.getStreams = async ({ videoPageUrl }) => ({
    streams: [{
      type: 'movie',
      url: videoPageUrl.replace('master', 'variant'),
      name: 'HLS',
      height: videoPageUrl.includes('1080') ? 1080 : 720,
    }],
  });

  const result = await testProvider.selectSources({
    hls: {
      auto: { src: 'https://cdn.example.com/master-1080.m3u8' },
      backup: { src: 'https://cdn.example.com/master-720.m3u8' },
    },
    dash: {
      auto: { src: 'https://cdn.example.com/manifest-1080p.mpd' },
      backup: { src: 'https://cdn.example.com/manifest-720p.mpd' },
    },
    mp4: {
      high: { src: 'https://cdn.example.com/video-1080p.mp4' },
      low: { src: 'https://cdn.example.com/video-480p.mp4' },
    },
  });

  assert.equal(result.streams.length, 6);
  assert.equal(result.streams.filter(stream => /HLS/.test(stream.name)).length, 2);
  assert.equal(result.streams.filter(stream => /DASH/.test(stream.name)).length, 2);
  assert.equal(result.streams.filter(stream => /MP4/.test(stream.name)).length, 2);
});


test('Eporner retains page HLS when playlist inspection returns no variants', async () => {
  const testProvider = createEporner();
  const pageUrl = 'https://www.eporner.com/video-test/';
  testProvider.fetchHtml = async () => `
    <script>
      EP.video = {
        id: 123,
        hash: '0123456789abcdef0123456789abcdef'
      };
    </script>
    https://cdn.example.com/page.m3u8
  `;
  testProvider.parseVideoPage = () => ({
    extra: {
      videoId: '123',
      hash: '0123456789abcdef0123456789abcdef',
    },
  });
  testProvider.getStreams = async () => ({ streams: [] });
  testProvider.fetchJson = async () => null;

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, 'https://cdn.example.com/page.m3u8');
  assert.equal(result.streams[0].name, 'HLS');
});


test('Eporner starts API-derived source expansion without waiting for page HLS inspection', async () => {
  const testProvider = createEporner();
  const pageUrl = 'https://www.eporner.com/video-parallel-test/';
  let finishPageHls;
  let pageHlsStarted = false;
  let apiSourceExpansionStarted = false;

  testProvider.fetchHtml = async () => (
    'https://cdn.example.com/page-parallel.m3u8'
  );
  testProvider.parseVideoPage = () => ({
    extra: {
      videoId: '123',
      hash: '0123456789abcdef0123456789abcdef',
    },
  });
  testProvider.getStreams = async () => {
    pageHlsStarted = true;
    return new Promise(resolve => {
      finishPageHls = () => resolve({ streams: [] });
    });
  };
  testProvider.fetchJson = async () => ({ sources: {} });
  testProvider.selectSources = async () => {
    apiSourceExpansionStarted = true;
    return { streams: [] };
  };

  const processing = testProvider.processStreams({ id: pageUrl });
  await new Promise(resolve => setImmediate(resolve));

  try {
    assert.equal(pageHlsStarted, true);
    assert.equal(apiSourceExpansionStarted, true);
  } finally {
    finishPageHls?.();
  }

  const result = await processing;
  assert.ok(result.streams.some(stream => stream.url === 'https://cdn.example.com/page-parallel.m3u8'));
});

});

describe("Pornhub — streams", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createPornhub = require('./pornhub');

const provider = createPornhub();

test('Pornhub normalizes supported video pages and rejects untrusted URLs', () => {
  assert.equal(provider.activate('pornhub'), true);
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e'
    ),
    'https://www.pornhub.org/view_video.php?viewkey=6b19cf6a1960e'
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.com/view_video.php?viewkey=Abc123_X'
    ),
    'https://www.pornhub.org/view_video.php?viewkey=Abc123_X'
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://outside.example/view_video.php?viewkey=6b19cf6a1960e'
    ),
    null
  );
  assert.equal(
    provider.normalizePageUrl(
      'https://www.pornhub.org/view_video.php?viewkey=bad'
    ),
    null
  );
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
});


test('Pornhub extracts direct HLS sources and the MP4 media API endpoint safely', () => {
  const html =
    '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"hls","quality":"1080p","videoUrl":"https://ev-h.phncdn.com/hls/sample/1080P_4000K_video.mp4/master.m3u8","remote":true},' +
    '{"format":"hls","quality":"720p","videoUrl":"https://ev-h.phncdn.com/hls/sample/720P_4000K_video.mp4/master.m3u8","remote":true},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=test","remote":true}' +
    ']};</script>';

  const sources = provider.extractMediaSources(
    html,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );

  assert.deepEqual(sources.hls.map(item => item.height), [1080, 720]);
  assert.equal(sources.mp4Endpoints.length, 1);
  assert.equal(
    sources.mp4Endpoints[0],
    'https://www.pornhub.org/video/get_media?session=test'
  );
  assert.equal(sources.mp4.length, 0);

  const unsafe =
    '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"hls","videoUrl":"https://outside.example/master.m3u8"},' +
    '{"format":"mp4","videoUrl":"https://outside.example/video.mp4"},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media","remote":true},' +
    '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?x=1","remote":false}' +
    ']};</script>';

  const rejected = provider.extractMediaSources(
    unsafe,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );
  assert.equal(rejected.hls.length, 0);
  assert.equal(rejected.mp4.length, 0);
  assert.equal(rejected.mp4Endpoints.length, 0);
});


test('Pornhub accepts only trusted CDN variants with real media formats and quality labels', () => {
  const variants = provider.parseApiVariants([
    { quality: '1080p', videoUrl: 'https://ev.phncdn.com/videos/sample/1080P_video.mp4' },
    { quality: '720', videoUrl: 'https://ev.phncdn.com/videos/sample/720P_video.mp4' },
    { quality: '480', videoUrl: 'https://outside.example/videos/480P_video.mp4' },
    { quality: '360', videoUrl: 'https://ev.phncdn.com/videos/sample/360P_video.m3u8' },
    { quality: '240', videoUrl: 'http://ev.phncdn.com/videos/sample/240P_video.mp4' },
  ], 'mp4');

  assert.equal(variants.length, 2);
  assert.deepEqual(variants.map(item => item.height), [1080, 720]);
});


test('Pornhub preserves HLS and MP4 alternatives with quality labels and playback headers', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=sample123';
  const hlsSources = [1080, 720, 480, 240].map(height => ({
    url: 'https://ev-h.phncdn.com/hls/sample/' + height +
      'P_video.mp4/master.m3u8',
    height,
  }));
  const mp4Sources = [1080, 720, 480, 240].map(height => ({
    quality: height + 'p',
    videoUrl: 'https://ev.phncdn.com/videos/sample/' +
      height + 'P_video.mp4',
  }));

  const definitions = hlsSources.map(source => JSON.stringify({
    format: 'hls',
    videoUrl: source.url,
    remote: true,
  })).join(',');

  const pageHtml =
    '<script>playerConfig = {"mediaDefinitions":[' +
    definitions +
    ',{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=test","remote":true}]};</script>';

  testProvider.fetchHtml = async (url, options = {}) => {
    if (url === pageUrl) return pageHtml;
    assert.equal(options.headers.Referer, pageUrl);
    const height = hlsSources.find(source => source.url === url)?.height || 0;
    return '#EXTM3U\n#PLAYLIST-HEIGHT:' + height + '\n';
  };

  testProvider.fetchJson = async (url, options = {}) => {
    assert.equal(
      url,
      'https://www.pornhub.org/video/get_media?session=test'
    );
    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.pornhub.org');
    return mp4Sources;
  };

  testProvider.parseM3u8 = content => {
    const height = Number(content.match(/#PLAYLIST-HEIGHT:(\d+)/)?.[1]);
    return height ? [{
      type: 'movie',
      url: 'variant-' + height + '.m3u8',
      name: height + 'p',
      height,
      resolution: height + 'p',
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 8);
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [1080, 1080, 720, 720, 480, 480, 240, 240]
  );
  assert.match(result.streams[0].name, /Pornhub.*HLS.*1080p/);
  assert.match(result.streams[1].name, /Pornhub.*MP4.*1080p/);
  assert.ok(result.streams.every(stream => (
    stream.behaviorHints.notWebReady === true &&
    stream.behaviorHints.proxyHeaders.request.Referer === pageUrl &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://www.pornhub.org'
  )));
  assert.equal(
    result.streams[0].url,
    'https://ev-h.phncdn.com/hls/sample/1080P_video.mp4/variant-1080.m3u8'
  );
});


test('Pornhub retains explicitly declared DASH and WebM source alternatives', () => {
  const html = '<script>playerConfig = {"mediaDefinitions":[' +
    '{"format":"dash","videoUrl":"https://ev.phncdn.com/video/manifest-1080p.mpd","remote":true},' +
    '{"format":"webm","videoUrl":"https://ev.phncdn.com/video/video-720p.webm","remote":true},' +
    '{"format":"webm","videoUrl":"https://outside.example/video-480p.webm","remote":true}' +
    ']};</script>';

  const sources = provider.extractMediaSources(
    html,
    'https://www.pornhub.org/view_video.php?viewkey=sample123'
  );

  assert.deepEqual(sources.dash.map(item => item.height), [1080]);
  assert.deepEqual(sources.webm.map(item => item.height), [720]);
});


test('Pornhub includes direct DASH and WebM fallbacks when player definitions expose them', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=sample123';
  testProvider.fetchHtml = async url => {
    assert.equal(url, pageUrl);
    return '<script>playerConfig = {"mediaDefinitions":[' +
      '{"format":"dash","videoUrl":"https://ev.phncdn.com/video/manifest-1080p.mpd","remote":true},' +
      '{"format":"webm","videoUrl":"https://ev.phncdn.com/video/video-720p.webm","remote":true}' +
      ']};</script>';
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 2);
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.match(result.streams[0].name, /DASH/);
  assert.match(result.streams[1].name, /WEBM/);
});


test('Pornhub starts independent HLS playlist inspection before awaiting the MP4 API', async () => {
  const testProvider = createPornhub();
  const pageUrl = 'https://www.pornhub.org/view_video.php?viewkey=paralleltest';
  let hlsInspectionStarted = false;

  testProvider.fetchHtml = async url => {
    if (url === pageUrl) {
      return '<script>playerConfig = {"mediaDefinitions":[' +
        '{"format":"hls","videoUrl":"https://ev-h.phncdn.com/hls/sample/master.m3u8","remote":true},' +
        '{"format":"mp4","videoUrl":"https://www.pornhub.org/video/get_media?session=parallel","remote":true}' +
        ']};</script>';
    }

    hlsInspectionStarted = true;
    return '#EXTM3U\n#EXTINF:10,\nsegment.ts\n';
  };

  testProvider.fetchJson = async () => {
    assert.equal(
      hlsInspectionStarted,
      true,
      'HLS inspection should already be running while the independent API request starts'
    );
    return [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.ok(result.streams.some(stream => stream.url.endsWith('/master.m3u8')));
});

});

describe("Redtube — streams", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createRedtube = require('./redtube');

const provider = createRedtube();

test('RedTube accepts valid video-page URLs and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/189047421'),
    'https://www.redtube.net/189047421'
  );

  assert.equal(
    provider.normalizePageUrl('https://www.redtube.com/189047421'),
    'https://www.redtube.com/189047421'
  );

  assert.equal(
    provider.normalizePageUrl('https://example.com/189047421'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('javascript:alert(1)'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('https://www.redtube.net/category/example'),
    null
  );
});


test('RedTube extracts fresh HLS and MP4 endpoints from player configuration', () => {
  const html = String.raw`
    page_params.generalVideoConfig = {
      mainRoll: {
        mediaDefinition: [
          {
            "format": "hls",
            "videoUrl": "\/media\/hls?s=test-hls",
            "remote": true
          },
          {
            "format": "mp4",
            "videoUrl": "\/media\/mp4?s=test-mp4",
            "remote": true
          }
        ]
      }
    };
  `;

  const definitions = provider.extractMediaDefinitions(html);
  assert.equal(definitions.length, 2);

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.redtube.net/189047421'
  );

  assert.equal(
    endpoints.hls,
    'https://www.redtube.net/media/hls?s=test-hls'
  );
  assert.equal(
    endpoints.mp4,
    'https://www.redtube.net/media/mp4?s=test-mp4'
  );
});


test('RedTube accepts only matching CDN URLs and media formats', () => {
  const variants = provider.parseApiVariants([
    {
      quality: 1080,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
    {
      quality: 480,
      videoUrl: 'https://outside.example/sample/master.m3u8',
    },
    {
      quality: 360,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/360P_video.mp4',
    },
  ], 'hls');

  assert.equal(variants.length, 2);
  assert.deepEqual(
    variants.map((item) => item.height),
    [1080, 720]
  );
});


test('RedTube preserves HLS and MP4 alternatives in descending quality order', async () => {
  const testProvider = createRedtube();
  const pageUrl = 'https://www.redtube.net/189047421';

  const pageHtml = String.raw`
    page_params.generalVideoConfig = {
      mainRoll: {
        mediaDefinition: [
          {
            "format": "hls",
            "videoUrl": "\/media\/hls?s=test-hls",
            "remote": true
          },
          {
            "format": "mp4",
            "videoUrl": "\/media\/mp4?s=test-mp4",
            "remote": true
          }
        ]
      }
    };
  `;

  const hlsSources = [
    {
      quality: 1080,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: 720,
      videoUrl: 'https://ev-h-ph.rdtcdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
  ];

  const mp4Sources = [
    {
      quality: 1080,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: 720,
      videoUrl: 'https://ev-ph.rdtcdn.com/videos/sample/720P_video.mp4',
    },
  ];

  testProvider.fetchHtml = async (url) => {
    if (url === pageUrl) return pageHtml;

    const match = url.match(/\/(1080|720)P_/);
    return match ? `#EXTM3U\n#TEST-HEIGHT:${match[1]}\n` : '';
  };

  testProvider.fetchJson = async (url) => {
    const pathname = new URL(url).pathname;
    return pathname === '/media/hls' ? hlsSources : mp4Sources;
  };

  testProvider.parseM3u8 = (content) => {
    const match = content.match(/#TEST-HEIGHT:(\d+)/);
    const height = Number(match?.[1]);

    return height ? [{
      type: 'movie',
      url: 'index-v1-a1.m3u8',
      name: `${height}p`,
      height,
      resolution: `${height}p`,
      bandwidth: height * 1000,
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 4);

  assert.deepEqual(
    result.streams.map((stream) => stream.height),
    [1080, 1080, 720, 720]
  );

  assert.match(result.streams[0].name, /HLS.*1080p/);
  assert.match(result.streams[1].name, /MP4.*1080p/);
  assert.match(result.streams[2].name, /HLS.*720p/);
  assert.match(result.streams[3].name, /MP4.*720p/);

  assert.ok(
    result.streams.every((stream) => (
      stream.url.startsWith('https://') &&
      stream.resolution === `${stream.height}p`
    ))
  );

  for (const stream of result.streams) {
    assert.equal(stream.behaviorHints.notWebReady, true);

    assert.deepEqual(stream.behaviorHints.proxyHeaders.request, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36',
      Referer: pageUrl,
      Origin: 'https://www.redtube.net',
      Accept: '*/*',
    });
  }
});


test('RedTube accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080p', videoUrl: 'https://ev-ph.rdtcdn.com/manifest-1080p.mpd' },
    { quality: '720p', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720p', videoUrl: 'https://ev-ph.rdtcdn.com/video-720p.webm' },
    { quality: '480p', videoUrl: 'https://ev-ph.rdtcdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});

});

describe("Tnaflix — streams", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createTnaflix = require('./tnaflix');

const provider = createTnaflix();

test('TNAFlix reads JSON-LD content URLs but does not mistake embed pages for MP4', () => {
  const html = `
    <html><head>
      <meta property="og:video" content="https://player.example.com/embed/12345">
      <script type="application/ld+json">
        {
          "@type": "VideoObject",
          "name": "JSON-LD clip",
          "contentUrl": "https://cdn.example.com/jsonld-1080p.mp4",
          "encodingFormat": "video/mp4",
          "thumbnailUrl": ["https://img.tnaflix.com/jsonld-poster.jpg"]
        }
      </script>
    </head><body></body></html>
  `;

  const id = 'https://www.tnaflix.com/amateur-porn/test/video12345';
  const sources = provider.collectMediaSources(html, id);
  const result = provider.parseVideoPage({ id, html });

  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://cdn.example.com/jsonld-1080p.mp4');
  assert.equal(sources[0].height, 1080);
  assert.equal(result.poster, 'https://img.tnaflix.com/jsonld-poster.jpg');
});


test('TNAFlix source collector recognizes escaped URLs and rejects unsafe protocols', () => {
  const html = String.raw`
    <script>
      const player = {
        source: "https:\/\/cdn.example.com\/clip-720p.mp4",
        unsafe: "javascript:alert(1).mp4"
      };
    </script>
    <video><source src="javascript:alert(2).mp4" type="video/mp4"></video>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video123'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://cdn.example.com/clip-720p.mp4');
  assert.equal(sources[0].format, 'mp4');
  assert.equal(sources[0].height, 720);
});


test('TNAFlix retains HLS, DASH and multiple direct MP4 alternatives in quality order', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';

  testProvider.fetchHtml = async (url) => {
    assert.equal(url, pageUrl);
    return `
      <video>
        <source src="https://cdn.example.com/clip-720p.mp4" type="video/mp4" label="720p">
        <source src="https://cdn.example.com/clip-1080p.mp4" type="video/mp4" label="1080p">
        <source src="https://cdn.example.com/manifest.mpd" type="application/dash+xml" label="1080p">
        <source src="https://cdn.example.com/master.m3u8" type="application/vnd.apple.mpegurl">
      </video>
    `;
  };

  testProvider.getStreams = async () => ({
    streams: [
      { type: 'movie', url: 'https://cdn.example.com/hls-1080.m3u8', name: '1080p', height: 1080 },
      { type: 'movie', url: 'https://cdn.example.com/hls-720.m3u8', name: '720p', height: 720 },
    ],
  });

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 5);
  assert.equal(result.streams[0].height, 1080);
  assert.equal(result.streams[0].name, 'TNAFlix · 1080p');
  assert.ok(result.streams.some((stream) => stream.url.endsWith('clip-1080p.mp4')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('clip-720p.mp4')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('manifest.mpd')));
  assert.ok(result.streams.some((stream) => stream.url.endsWith('hls-720.m3u8')));
});


test('TNAFlix retains a declared HLS source quality when only a media playlist is available', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  testProvider.fetchHtml = async () => `
    <video>
      <source src="https://cdn.example.com/clip.m3u8" type="application/vnd.apple.mpegurl" label="1080p">
    </video>
  `;
  testProvider.getStreams = async () => ({
    streams: [{
      type: 'movie',
      url: 'https://cdn.example.com/clip.m3u8',
      name: 'HLS',
      behaviorHints: { notWebReady: true },
    }],
  });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, 'TNAFlix · 1080p');
  assert.equal(result.streams[0].height, 1080);
  assert.equal(result.streams[0].resolution, '1080p');
});


test('TNAFlix refuses non-provider video page IDs', async () => {
  const testProvider = createTnaflix();
  testProvider.fetchHtml = async () => {
    throw new Error('Should not request an untrusted page');
  };

  assert.deepEqual(
    await testProvider.processStreams({ id: 'https://evil.example/video123' }),
    { streams: [] }
  );
  assert.deepEqual(
    await testProvider.getMetadata({ id: 'javascript:alert(1)' }),
    {}
  );
});


test('TNAFlix excludes media belonging to unrelated recommended videos', () => {
  const html = `
    <video>
      <source
        src="https://sl.example.com/11/83/1234567/clip-720p.mp4"
        type="video/mp4"
      >
    </video>

    <script>
      const recommendations = [
        "https://cdnl.tnaflix.com/220/98/02/9802358/trailer.mp4?secure=1",
        "https://sl.example.com/7654321/other-video-1080p.mp4"
      ];
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video1234567'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 720);
  assert.match(sources[0].url, /1234567/);
});


test('TNAFlix recognizes 144p sources', () => {
  const sources = provider.collectMediaSources(
    '<video><source src="https://cdn.example.com/clip-144p.mp4" type="video/mp4"></video>',
    'https://www.tnaflix.com/amateur-porn/test/video12345'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 144);
});


test('TNAFlix excludes trailer CDN assets from playback sources', () => {
  const html = String.raw`
    <video>
      <source
        src="https://sl.example.com/70/14/7014492/clip-1080p.mp4"
        type="video/mp4"
      >
    </video>

    <script>
      const trailers = [
        "https://fck-cl38.tnaflix.com/trailer/tnaflix/a/b/3/ab3c144b3a643ca6442c.mp4",
        "https://fck-cl36.tnaflix.com/trailer/tnaflix/a/3/6/a36198c7866a2edbdc83.mp4"
      ];
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video7014492'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, 1080);
  assert.match(sources[0].url, /7014492/);
});


test('TNAFlix does not infer resolution from incidental URL hash digits', () => {
  const html = String.raw`
    <script>
      const playerSource =
        "https://cdn.example.com/video/123456/ab3c144b3a643ca6442c.mp4";
    </script>
  `;

  const sources = provider.collectMediaSources(
    html,
    'https://www.tnaflix.com/amateur-porn/test/video123456'
  );

  assert.equal(sources.length, 1);
  assert.equal(sources[0].height, undefined);
});


test('TNAFlix recognizes and returns explicitly declared WebM source alternatives', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  const html = `
    <video>
      <source src="https://cdn.example.com/clip-720p.webm" type="video/webm" label="720p">
      <source src="https://cdn.example.com/clip-1080p.mp4" type="video/mp4" label="1080p">
    </video>
  `;

  testProvider.fetchHtml = async () => html;
  const sources = testProvider.collectMediaSources(html, pageUrl);
  assert.deepEqual(sources.map(source => source.format), ['mp4', 'webm']);

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 2);
  assert.ok(result.streams.some(stream => stream.name.includes('WEBM')));
  assert.ok(result.streams.some(stream => stream.name.includes('MP4')));
});


test('TNAFlix retains the declared HLS source when playlist inspection returns no variants', async () => {
  const testProvider = createTnaflix();
  const pageUrl = 'https://www.tnaflix.com/amateur-porn/test/video123';
  const sourceUrl = 'https://cdn.example.com/master.m3u8';
  testProvider.fetchHtml = async () => `
    <video><source src="${sourceUrl}" type="application/vnd.apple.mpegurl" label="1080p"></video>
  `;
  testProvider.getStreams = async () => ({ streams: [] });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, sourceUrl);
  assert.equal(result.streams[0].height, 1080);
});

});

describe("Tube8 — streams", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createTube8 = require('./tube8');

const provider = createTube8();

test('Tube8 normalizes valid video pages and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/porn-video/318448501/'),
    'https://www.tube8.es/porn-video/318448501/'
  );
  assert.equal(
    provider.normalizePageUrl('https://www.tube8.com/porn-video/318448501/'),
    'https://www.tube8.es/porn-video/318448501/'
  );
  assert.equal(
    provider.normalizePageUrl('https://example.com/porn-video/318448501/'),
    null
  );
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
  assert.equal(provider.activate('tube8'), true);
});


test('Tube8 discovers HLS and MP4 endpoints from either media definition property', () => {
  const html = [
    'playerConfig = {',
    '"mediaDefinition": [{"format":"hls","videoUrl":"\\/media\\/hls\\/?s=test-hls","remote":true}],',
    '"mediaDefinitions": [',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=test-mp4","remote":true},',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=local","remote":false}',
    ']}',
  ].join('\n');
  const endpoints = provider.extractMediaEndpoints(html, 'https://www.tube8.es/porn-video/318448501/');
  assert.equal(endpoints.hls, 'https://www.tube8.es/media/hls/?s=test-hls');
  assert.equal(endpoints.mp4, 'https://www.tube8.es/media/mp4/?s=test-mp4');
});


test('Tube8 accepts only t8cdn HLS and MP4 variants in quality order', () => {
  const hls = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/720P_master.mp4/master.m3u8' },
    { quality: '1080', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/1080P_master.mp4/master.m3u8' },
    { quality: '480', videoUrl: 'https://outside.example/hls/480P_master.m3u8' },
  ], 'hls');
  const mp4 = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/720P_video.mp4' },
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/1080P_video.mp4' },
    { quality: '480', videoUrl: 'https://outside.example/videos/480P_video.mp4' },
  ], 'mp4');

  assert.deepEqual(hls.map(item => item.height), [1080, 720]);
  assert.deepEqual(mp4.map(item => item.height), [1080, 720]);
});


test('Tube8 preserves HLS and MP4 quality alternatives with playback headers', async () => {
  const testProvider = createTube8();
  const pageUrl = 'https://www.tube8.es/porn-video/318448501/';
  const pageHtml = [
    'playerConfig = {',
    '"mediaDefinitions": [',
    '{"format":"hls","videoUrl":"\\/media\\/hls\\/?s=test-hls","remote":true},',
    '{"format":"mp4","videoUrl":"\\/media\\/mp4\\/?s=test-mp4","remote":true}',
    ']}',
  ].join('\n');
  const hlsSources = [
    { quality: '1080', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/1080P_master.mp4/master.m3u8' },
    { quality: '720', videoUrl: 'https://ev-h-ph.t8cdn.com/hls/sample/720P_master.mp4/master.m3u8' },
  ];
  const mp4Sources = [
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/1080P_video.mp4' },
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/videos/sample/720P_video.mp4' },
  ];

  testProvider.fetchHtml = async url => {
    if (url === pageUrl) return pageHtml;
    const match = url.match(/\/(1080|720)P_/);
    return match ? '#EXTM3U\n#TEST-HEIGHT:' + match[1] + '\n' : '';
  };
  testProvider.fetchJson = async (url, options) => {
    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.tube8.es');
    return new URL(url).pathname === '/media/hls/' ? hlsSources : mp4Sources;
  };
  testProvider.parseM3u8 = content => {
    const height = Number(content.match(/#TEST-HEIGHT:(\d+)/)?.[1]);
    return height ? [{
      type: 'movie',
      url: 'index-v1-a1.m3u8',
      name: height + 'p',
      height,
      resolution: height + 'p',
      bandwidth: height * 1000,
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(result.streams.map(item => item.height), [1080, 1080, 720, 720]);
  assert.match(result.streams[0].name, /Tube8.*HLS.*1080p/);
  assert.match(result.streams[1].name, /Tube8.*MP4.*1080p/);
  assert.ok(result.streams.every(item =>
    item.behaviorHints.proxyHeaders.request.Referer === pageUrl &&
    item.behaviorHints.proxyHeaders.request.Origin === 'https://www.tube8.es'
  ));
});


test('Tube8 accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080', videoUrl: 'https://ev-ph.t8cdn.com/manifest-1080p.mpd' },
    { quality: '720', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.t8cdn.com/video-720p.webm' },
    { quality: '480', videoUrl: 'https://ev-ph.t8cdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});

});

describe("Upornia — streams", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createUpornia = require('./upornia');

const provider = createUpornia();
const samplePage =
  'https://www.upornia.com/videos/6292023/shameless-whore-mind-blowing-porn/';

function encodeGe(value) {
  const alphabet =
    'АВСDЕFGHIJKLМNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,~';
  const bytes = Buffer.from(value, 'latin1');
  let result = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? bytes[index + 1] : 0;
    const third = hasThird ? bytes[index + 2] : 0;

    const a = first >> 2;
    const b = ((first & 3) << 4) | (second >> 4);
    const c = hasSecond ? (((second & 15) << 2) | (third >> 6)) : 64;
    const d = hasThird ? (third & 63) : 64;

    result += alphabet[a] + alphabet[b] + alphabet[c] + alphabet[d];
  }

  return result;
}

test('Upornia normalizes only valid Upornia video URLs', () => {
  assert.equal(provider.activate('upornia'), true);
  assert.equal(provider.activate(samplePage), true);
  assert.equal(provider.activate('https://example.com/videos/6292023/sample/'), false);

  assert.equal(provider.normalizePageUrl(samplePage), samplePage);
  assert.equal(
    provider.normalizePageUrl('https://upornia.com/videos/6292023/sample'),
    'https://www.upornia.com/videos/6292023/sample/'
  );
  assert.equal(provider.normalizePageUrl('https://example.com/videos/6292023/sample/'), null);
  assert.equal(provider.normalizePageUrl('javascript:alert(1)'), null);
  assert.equal(provider.normalizePageUrl('https://www.upornia.com/watch/6292023/'), null);
});


test("Upornia reproduces the current site's custom decoder", () => {
  const url =
    '/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture&br=720';
  const encoded = encodeGe(url);

  assert.equal(provider.decodeVideoUrl(encoded), url);
  assert.equal(
    provider.resolveMediaUrl(encoded),
    'https://www.upornia.com' + url
  );
  assert.equal(provider.decodeVideoUrl(''), null);
  assert.equal(provider.decodeVideoUrl('***'), null);
});


test('Upornia accepts only signed same-site get_file MP4 URLs', () => {
  const accepted = encodeGe(
    '/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture'
  );
  const foreign = encodeGe(
    'https://outside.example/get_file/7/test/6292000/6292023/6292023.mp4/?token=fixture'
  );
  const noQuery = encodeGe('/get_file/7/test/6292000/6292023/6292023.mp4/');
  const wrongPath = encodeGe('/other/6292023.mp4/?token=fixture');

  assert.ok(provider.resolveMediaUrl(accepted));
  assert.equal(provider.resolveMediaUrl(foreign), null);
  assert.equal(provider.resolveMediaUrl(noQuery), null);
  assert.equal(provider.resolveMediaUrl(wrongPath), null);
});


test('Upornia preserves valid MP4 alternatives and sorts explicit quality/defaults', () => {
  const payload = [
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/720/6292000/6292023/720.mp4/?token=720'),
      quality: '720',
      is_default: 0,
    },
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/default/6292000/6292023/default.mp4/?token=default'),
      is_default: 1,
    },
    {
      format: '.mp4',
      video_url: encodeGe('/get_file/7/1080/6292000/6292023/1080.mp4/?token=1080'),
      quality: '1080',
      is_default: 0,
    },
    {
      format: '.m3u8',
      video_url: encodeGe('/get_file/7/hls/6292000/6292023/master.m3u8/?token=hls'),
    },
    {
      format: '.mp4',
      video_url: encodeGe('https://outside.example/get_file/7/x/1/2/3.mp4/?token=x'),
    },
  ];

  const sources = provider.parsePlayerSources(payload);

  assert.equal(sources.length, 3);
  assert.deepEqual(sources.map(source => source.height), [1080, 720, null]);
  assert.equal(sources[2].isDefault, true);
});


test('Upornia player stream includes source-site playback headers and no guessed quality', async () => {
  const testProvider = createUpornia();
  const requests = [];

  testProvider.fetchJson = async (url, options) => {
    requests.push({ url, options });
    return [{
      format: '.mp4',
      video_url: encodeGe(
        '/get_file/7/default/6292000/6292023/6292023.mp4/?token=fixture'
      ),
      is_default: 1,
      c: 'memc',
    }];
  };

  const result = await testProvider.processStreams({ id: samplePage });

  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    'https://www.upornia.com/api/videofile.php?video_id=6292023&lifetime=86400'
  );
  assert.equal(requests[0].options.headers.Referer, samplePage);

  // The fetchJson stub intercepts before the provider's request-header wrapper.
  // Verify the wrapper's defaults directly, while the stream hints are checked below.
  const sourceHeaders = testProvider.requestHeaders(samplePage);
  assert.equal(sourceHeaders['User-Agent'],
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36');
  assert.equal(sourceHeaders.Referer, samplePage);
  assert.equal(sourceHeaders.Origin, 'https://www.upornia.com');

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, 'Upornia · MP4');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
  assert.equal(result.streams[0].url.includes('token=fixture'), true);
  assert.equal(result.streams[0].behaviorHints.notWebReady, true);

  assert.deepEqual(result.streams[0].behaviorHints.proxyHeaders.request, {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
    Referer: samplePage,
    Origin: 'https://www.upornia.com',
    Accept: '*/*',
  });
});

});

describe("Xhamster — streams", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createXhamster = require('./xhamster');
const Provider = require('./provider');
test('XHamster parses the embedded player source and video metadata', () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const streamUrl = 'https://cdn.example.com/xhamster/master.m3u8';
  const payload = {
    videoEntity: { title: 'Sample XHamster video' },
    videoModel: {
      description: 'Sample description',
      thumbURL: 'https://images.example.com/xhamster-poster.jpg',
    },
    xplayerSettings: {
      sources: { hls: { h264: { url: streamUrl } } },
    },
  };

  const parsed = testProvider.parseVideoPage({
    id: pageUrl,
    html: 'window.initials = ' + JSON.stringify(payload) + ';',
  });

  assert.equal(parsed.id, pageUrl);
  assert.equal(parsed.name, 'Sample XHamster video');
  assert.equal(parsed.description, 'Sample description');
  assert.equal(parsed.poster, 'https://images.example.com/xhamster-poster.jpg');
  assert.equal(parsed.videoPageUrl, streamUrl);
});


test('XHamster collects all advertised HLS, DASH and MP4 source variants', () => {
  const testProvider = createXhamster();
  const sources = testProvider.extractMediaSources({
    xplayerSettings: {
      sources: {
        hls: {
          h264: { url: 'https://cdn.example.com/master.m3u8', codec: 'h264' },
        },
        dash: {
          h265: { url: 'https://cdn.example.com/manifest.mpd', height: 1080 },
        },
        mp4: {
          high: { url: 'https://cdn.example.com/video-1080p.mp4' },
          low: { url: 'https://cdn.example.com/video-480p.mp4' },
        },
      },
    },
  });

  assert.deepEqual(
    sources.map(source => source.format),
    ['hls', 'dash', 'mp4', 'mp4']
  );
  assert.deepEqual(
    sources.map(source => source.height),
    [undefined, 1080, 1080, 480]
  );
});


test('XHamster expands HLS and retains MP4/DASH fallbacks with playback headers', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    xplayerSettings: {
      sources: {
        hls: { h264: { url: 'https://cdn.example.com/master.m3u8' } },
        dash: { auto: { url: 'https://cdn.example.com/manifest.mpd', height: 1080 } },
        mp4: { high: { url: 'https://cdn.example.com/video-720p.mp4' } },
      },
    },
  };

  testProvider.fetchHtml = async url => {
    assert.equal(url, pageUrl);
    return 'window.initials = ' + JSON.stringify(payload) + ';';
  };
  testProvider.getStreams = async () => ({
    streams: [{
      type: 'movie',
      url: 'https://cdn.example.com/hls-1080.m3u8',
      name: '1080p',
      height: 1080,
      resolution: '1080p',
      behaviorHints: { notWebReady: true },
    }],
  });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [1080, 1080, 720]
  );
  assert.match(result.streams[0].name, /XHamster.*HLS.*1080p/);
  assert.ok(result.streams.every(stream =>
    stream.behaviorHints.notWebReady === true &&
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/' &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://xhamster.com'
  ));
});


test('XHamster stream transformation resolves URLs and preserves playback headers', () => {
  const testProvider = createXhamster();
  const stream = testProvider.transformStream(
    'https://cdn.example.com/xhamster/master.m3u8',
    {
      type: 'movie',
      url: '../720/index.m3u8',
      name: '720p',
      behaviorHints: {
        notWebReady: true,
        proxyHeaders: { request: { 'X-Test-Header': 'preserved' } },
      },
    }
  );

  assert.equal(stream.url, 'https://cdn.example.com/720/index.m3u8');
  assert.equal(stream.behaviorHints.notWebReady, true);
  assert.equal(stream.behaviorHints.proxyHeaders.request.Referer, 'https://xhamster.com/');
  assert.equal(stream.behaviorHints.proxyHeaders.request.Origin, 'https://xhamster.com');
  assert.equal(stream.behaviorHints.proxyHeaders.request['User-Agent'], 'Mozilla/5.0');
  assert.equal(stream.behaviorHints.proxyHeaders.request['X-Test-Header'], 'preserved');
});


test('XHamster retains its HLS master URL when playlist inspection fails', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    xplayerSettings: {
      sources: {
        hls: { h264: { url: 'https://cdn.example.com/master.m3u8' } },
        mp4: { high: { url: 'https://cdn.example.com/video-720p.mp4' } },
      },
    },
  };
  testProvider.fetchHtml = async () => 'window.initials = ' + JSON.stringify(payload) + ';';
  testProvider.getStreams = async () => ({ streams: [] });

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.ok(result.streams.some(stream => stream.url === 'https://cdn.example.com/master.m3u8'));
  assert.ok(result.streams.some(stream => stream.url.endsWith('video-720p.mp4')));
});


test('XHamster extracts plain videoModel source URLs when player settings are absent', () => {
  const testProvider = createXhamster();
  const sources = testProvider.extractMediaSources({
    videoModel: {
      sources: {
        mp4: {
          '1080p': 'https://video-cf.xhcdn.com/sample/1080p.h264.mp4',
          '720p': 'https://video-cf.xhcdn.com/sample/720p.h264.mp4',
          '480p': 'https://video-cf.xhcdn.com/sample/480p.h264.mp4',
        },
        download: {
          '1080p': 'https://video-cf.xhcdn.com/download/1080p.mp4',
        },
      },
    },
  });

  assert.deepEqual(
    sources.map(source => [source.format, source.height]),
    [['mp4', 1080], ['mp4', 720], ['mp4', 480]]
  );
  assert.equal(
    sources.some(source => source.url.includes('/download/')),
    false
  );
});


test('XHamster discovers direct page-level HLS and MP4 sources while excluding thumbnail clips', () => {
  const testProvider = createXhamster();
  const html = [
    'https://video-nss.xhmediacdn.com/token/media=hls4/multi=3840x2160:2160p,1920x1080:1080p/_TPL_.h264.mp4.m3u8',
    'https://video7.xhmediacdn.com/key=abc/end=123/720p.h264.mp4',
    'https://video7.xhmediacdn.com/key=def/end=123/480p.h264.mp4',
    'https://thumb-v3.xhmediacdn.com/a/poster/526x298.78.t.mp4',
    'https://thumb-v6.xhmediacdn.com/a/poster/526x298.94.3.5.t.av1.mp4',
  ].join(' ');

  const sources = testProvider.extractPageMediaSources(html);

  assert.deepEqual(
    sources.map(source => [source.format, source.height || null]),
    [['hls', null], ['mp4', 720], ['mp4', 480]]
  );
  assert.ok(sources.every(source => !source.url.includes('thumb-v')));
});


test('XHamster combines page-level HLS qualities with direct MP4 fallbacks', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const hlsUrl =
    'https://video-nss.xhmediacdn.com/token/media=hls4/multi=3840x2160:2160p/_TPL_.h264.mp4.m3u8';
  const html = [
    hlsUrl,
    'https://video7.xhmediacdn.com/key=720/end=123/720p.h264.mp4',
    'https://video7.xhmediacdn.com/key=480/end=123/480p.h264.mp4',
    'https://thumb-v3.xhmediacdn.com/a/poster/526x298.78.t.mp4',
  ].join(' ');

  testProvider.fetchHtml = async () => html;
  testProvider.getStreams = async ({ videoPageUrl }) => {
    assert.equal(videoPageUrl, hlsUrl);
    return {
      streams: [2160, 1080, 720, 480, 240, 144].map(height => ({
        type: 'movie',
        url: 'https://video-nss.xhmediacdn.com/variant/' + height + 'p/index.m3u8',
        name: height + 'p',
        height,
        resolution: height + 'p',
        behaviorHints: { notWebReady: true },
      })),
    };
  };

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 8);
  assert.deepEqual(
    result.streams.map(stream => stream.height),
    [2160, 1080, 720, 720, 480, 480, 240, 144]
  );
  assert.ok(result.streams.every(stream =>
    !stream.url.includes('thumb-v') &&
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/'
  ));
});


test('XHamster emits videoModel MP4 renditions as ordered streams with playback headers', async () => {
  const testProvider = createXhamster();
  const pageUrl = 'https://xhamster.com/videos/sample-video';
  const payload = {
    videoModel: {
      title: 'Sample XHamster video',
      sources: {
        mp4: {
          '720p': 'https://video-cf.xhcdn.com/sample/720p.h264.mp4',
          '1080p': 'https://video-cf.xhcdn.com/sample/1080p.h264.mp4',
        },
      },
    },
  };

  testProvider.fetchHtml = async () =>
    'window.initials = ' + JSON.stringify(payload) + ';';

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.ok(result.streams.every(stream =>
    stream.behaviorHints.proxyHeaders.request.Referer === 'https://xhamster.com/' &&
    stream.behaviorHints.proxyHeaders.request.Origin === 'https://xhamster.com'
  ));
});


test('XHamster does not retry or probe the alternate hostname after an unqualified 429', async () => {
  const originalFetchHtml = Provider.prototype.fetchHtml;
  const requests = [];
  Provider.prototype.fetchHtml = async function (url) {
    requests.push(url);
    const error = new Error('Too many requests');
    error.response = { status: 429, headers: {} };
    throw error;
  };

  try {
    const testProvider = createXhamster();
    const result = await testProvider.fetchHtml(
      'https://xhamster.com/4k/newest?audit-429=no-retry'
    );

    assert.equal(result, '');
    assert.deepEqual(requests, [
      'https://xhamster.com/4k/newest?audit-429=no-retry',
    ]);
  } finally {
    Provider.prototype.fetchHtml = originalFetchHtml;
  }
});


test('XHamster retries a 429 once on the same host only with a short Retry-After', async () => {
  const originalFetchHtml = Provider.prototype.fetchHtml;
  const requests = [];
  Provider.prototype.fetchHtml = async function (url) {
    requests.push(url);
    if (requests.length === 1) {
      const error = new Error('Too many requests');
      error.response = {
        status: 429,
        headers: { 'retry-after': '0.001' },
      };
      throw error;
    }
    return 'x'.repeat(1001);
  };

  try {
    const testProvider = createXhamster();
    const result = await testProvider.fetchHtml(
      'https://xhamster.com/4k/newest?audit-429=short-retry'
    );

    assert.equal(result.length, 1001);
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
  } finally {
    Provider.prototype.fetchHtml = originalFetchHtml;
  }
});

});

describe("Xnxx — streams", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXnxx = require('./xnxx');

const PAGE_URL = 'https://www.xnxx.com/video-123456/sample-video/';
const MP4_PAGE_URL = 'https://www.xnxx.com/video-987654/direct-source/';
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

function makeMasterPlaylist() {
  return [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    'variant-1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"',
    'variant-720/index.m3u8',
  ].join('\n');
}

test('XNXX expands HLS variants and orders streams by actual playlist resolution', async () => {
  const provider = createXnxx();
  const playlist = makeMasterPlaylist();
  const pageHtml = makePageHtml(HLS_URL);

  provider.fetchHtml = async url => {
    if (url === PAGE_URL) return pageHtml;
    if (url === HLS_URL) return playlist;
    return '';
  };

  const result = await provider.processStreams({ id: PAGE_URL });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.deepEqual(result.streams.map(stream => stream.name), ['XNXX · HLS · 1080p', 'XNXX · HLS · 720p']);
  assert.deepEqual(result.streams.map(stream => stream.url), [
    'https://cdn.example.com/xnxx/variant-1080/index.m3u8',
    'https://cdn.example.com/xnxx/variant-720/index.m3u8',
  ]);
});


test('XNXX preserves direct MP4 fallback without guessing a resolution', async () => {
  const provider = createXnxx();
  const mp4Url = 'https://cdn.example.com/xnxx/video.mp4?token=sample';
  const pageHtml = [
    '<meta property="og:title" content="XNXX Direct source">',
    '<script>html5player.setVideoUrlHigh("' + mp4Url + '");</script>',
  ].join('\n');

  provider.fetchHtml = async url => url === MP4_PAGE_URL ? pageHtml : '';
  const result = await provider.processStreams({ id: MP4_PAGE_URL });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, mp4Url);
  assert.equal(result.streams[0].name, 'XNXX · MP4 · High');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
  assert.equal(result.streams[0].quality, undefined);
});


test('XNXX collects HLS, high and low player source alternatives', () => {
  const testProvider = require('./xnxx')();
  const pageUrl = 'https://www.xnxx.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XNXX video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  const parsed = testProvider.parseVideoPage({ id: pageUrl, html });
  assert.deepEqual(
    parsed.videoSources.map(source => [source.format, source.height]),
    [['hls', undefined], ['mp4', 1080], ['mp4', 480]]
  );
});


test('XNXX returns HLS and MP4 alternatives in quality-first order', async () => {
  const testProvider = require('./xnxx')();
  const pageUrl = 'https://www.xnxx.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XNXX video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  testProvider.fetchHtml = async () => html;
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) {
      return { streams: [{ type: 'movie', url: 'https://cdn.example.com/hls-720.m3u8', name: '720p', height: 720 }] };
    }
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720, 480]);
  assert.match(result.streams[0].name, /XNXX.*MP4.*1080p/);
  assert.match(result.streams[1].name, /XNXX.*HLS.*720p/);
});


test('XNXX keeps MP4 alternatives when HLS playlist inspection fails', async () => {
  const testProvider = require('./xnxx')();
  const pageUrl = 'https://www.xnxx.com/video-test';
  testProvider.fetchHtml = async () => [
    '<meta property="og:title" content="Sample XNXX video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) throw new Error('HLS playlist unavailable');
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(
    result.streams.filter(stream => /MP4/.test(stream.name)).map(stream => stream.height),
    [1080, 480]
  );
  assert.ok(result.streams.some(stream => /HLS/.test(stream.name)));
});


test('XNXX player source parser retains multiple setter declarations and explicit dimensions', () => {
  const provider = createXnxx();
  const html = [
    'html5player.setVideoHLS("https://cdn.example.com/master-a.m3u8");',
    'html5player.setVideoHLS("https://cdn.example.com/master-b.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1920x1080.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-640x360.mp4");',
  ].join('');

  const parsed = provider.parseVideoPage({
    id: PAGE_URL,
    html: html + '<meta property="og:title" content="Source test">',
  });

  assert.equal(parsed.videoSources.length, 4);
  assert.deepEqual(
    parsed.videoSources.map(source => [source.format, source.width, source.height]),
    [
      ['hls', undefined, undefined],
      ['hls', undefined, undefined],
      ['mp4', 1920, 1080],
      ['mp4', 640, 360],
    ]
  );
});

});

describe("Xvideos — streams", () => {
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const createXvideos = require('./xvideos');

const PAGE_URL = 'https://www.xvideos.com/video123456/sample-video/';
const MP4_PAGE_URL = 'https://www.xvideos.com/video987654/direct-source/';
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

function makeMasterPlaylist() {
  return [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    'variant-1080/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"',
    'variant-720/index.m3u8',
  ].join('\n');
}

test('XVideos expands HLS variants and orders streams by actual playlist resolution', async () => {
  const provider = createXvideos();
  const playlist = makeMasterPlaylist();
  const pageHtml = makePageHtml(HLS_URL);

  provider.fetchHtml = async url => {
    if (url === PAGE_URL) return pageHtml;
    if (url === HLS_URL) return playlist;
    return '';
  };

  const result = await provider.processStreams({ id: PAGE_URL });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720]);
  assert.deepEqual(result.streams.map(stream => stream.name), ['XVIDEOS · HLS · 1080p', 'XVIDEOS · HLS · 720p']);
  assert.deepEqual(result.streams.map(stream => stream.url), [
    'https://cdn.example.com/xvideos/variant-1080/index.m3u8',
    'https://cdn.example.com/xvideos/variant-720/index.m3u8',
  ]);
});


test('XVideos preserves direct MP4 fallback without inventing an unknown resolution', async () => {
  const provider = createXvideos();
  const mp4Url = 'https://cdn.example.com/xvideos/video.mp4?token=sample';
  const pageHtml = [
    '<meta property="og:title" content="XVideos Video Direct source">',
    '<script>html5player.setVideoUrlHigh("' + mp4Url + '");</script>',
  ].join('\n');

  provider.fetchHtml = async url => url === MP4_PAGE_URL ? pageHtml : '';
  const result = await provider.processStreams({ id: MP4_PAGE_URL });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].url, mp4Url);
  assert.equal(result.streams[0].name, 'XVIDEOS · MP4 · High');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].resolution, undefined);
  assert.equal(result.streams[0].quality, undefined);
});


test('XVideos collects HLS, high and low player source alternatives', () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  const parsed = testProvider.parseVideoPage({ id: pageUrl, html });
  assert.deepEqual(
    parsed.videoSources.map(source => [source.format, source.height]),
    [['hls', undefined], ['mp4', 1080], ['mp4', 480]]
  );
});


test('XVideos returns HLS and MP4 alternatives in quality-first order', async () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  const html = [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');

  testProvider.fetchHtml = async () => html;
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) {
      return { streams: [{ type: 'movie', url: 'https://cdn.example.com/hls-720.m3u8', name: '720p', height: 720 }] };
    }
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(result.streams.map(stream => stream.height), [1080, 720, 480]);
  assert.match(result.streams[0].name, /XVIDEOS.*MP4.*1080p/);
  assert.match(result.streams[1].name, /XVIDEOS.*HLS.*720p/);
});


test('XVideos keeps MP4 alternatives when HLS playlist inspection fails', async () => {
  const testProvider = require('./xvideos')();
  const pageUrl = 'https://www.xvideos.com/video-test';
  testProvider.fetchHtml = async () => [
    '<meta property="og:title" content="Sample XVideos video">',
    'html5player.setVideoHLS("https://cdn.example.com/master.m3u8");',
    'html5player.setVideoUrlHigh("https://cdn.example.com/video-1080p.mp4");',
    'html5player.setVideoUrlLow("https://cdn.example.com/video-480p.mp4");',
  ].join('');
  testProvider.getStreams = async ({ videoPageUrl }) => {
    if (videoPageUrl.endsWith('.m3u8')) throw new Error('HLS playlist unavailable');
    return { streams: [{ type: 'movie', url: videoPageUrl, name: 'MP4' }] };
  };

  const result = await testProvider.processStreams({ id: pageUrl });
  assert.deepEqual(
    result.streams.filter(stream => /MP4/.test(stream.name)).map(stream => stream.height),
    [1080, 480]
  );
  assert.ok(result.streams.some(stream => /HLS/.test(stream.name)));
});


test('XVideos preserves bandwidth labels for HLS variants without declared resolution', async () => {
  const provider = createXvideos();
  const playlist = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=2800000',
    'variant-bitrate/index.m3u8',
  ].join('\n');
  const pageHtml = makePageHtml(HLS_URL);

  provider.fetchHtml = async url => {
    if (url === PAGE_URL) return pageHtml;
    if (url === HLS_URL) return playlist;
    return '';
  };

  const result = await provider.processStreams({ id: PAGE_URL });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].name, 'XVIDEOS · HLS · 2800 kbps');
  assert.equal(result.streams[0].height, undefined);
  assert.equal(result.streams[0].bandwidth, 2800000);
});


test('XVideos does not infer resolution from a bare numeric path segment', () => {
  const provider = createXvideos();
  const parsed = provider.parseVideoPage({
    id: PAGE_URL,
    html: [
      '<meta property="og:title" content="Sample video">',
      '<script>',
      'html5player.setVideoUrlHigh("https://cdn.example.com/video/1080/session/file.mp4");',
      'html5player.setVideoUrlLow("https://cdn.example.com/video/1920x1080/session/file.mp4");',
      '</script>',
    ].join(''),
  });

  assert.equal(parsed.videoSources[0].height, undefined);
  assert.equal(parsed.videoSources[0].resolution, undefined);
  assert.equal(parsed.videoSources[1].height, 1080);
  assert.equal(parsed.videoSources[1].width, 1920);
});


test('XVideos preserves explicit source dimensions in returned streams', async () => {
  const provider = createXvideos();
  const pageUrl = 'https://www.xvideos.com/video1920x1080/dimensions-test/';
  const mediaUrl = 'https://cdn.example.com/video/1920x1080/file.mp4';

  provider.fetchHtml = async url => url === pageUrl
    ? [
      '<meta property="og:title" content="Dimension test">',
      '<script>html5player.setVideoUrlHigh("' + mediaUrl + '");</script>',
    ].join('')
    : '';

  provider.getStreams = async () => ({
    streams: [{ type: 'movie', url: mediaUrl, name: 'MP4' }],
  });

  const result = await provider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 1);
  assert.equal(result.streams[0].height, 1080);
  assert.equal(result.streams[0].width, 1920);
  assert.equal(result.streams[0].resolution, '1080p');
});

});

describe("Youporn — streams", () => {
const { test } = require('node:test');
const assert = require('node:assert/strict');

const createYouporn = require('./youporn');

const provider = createYouporn();

test('YouPorn normalizes valid watch URLs and rejects invalid URLs', () => {
  assert.equal(
    provider.normalizePageUrl('/watch/103764461/'),
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(
    provider.normalizePageUrl('/watch/17133601/example-video/'),
    'https://www.you-porn.com/watch/17133601/'
  );

  assert.equal(
    provider.normalizePageUrl('https://example.com/watch/103764461/'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('javascript:alert(1)'),
    null
  );

  assert.equal(
    provider.normalizePageUrl('https://www.you-porn.com/category/bigdick/'),
    null
  );
});


test('YouPorn extracts fresh HLS and MP4 endpoints from player configuration', () => {
  const html = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=test-hls",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=test-mp4",
          "remote": true
        }
      ]
    };
  `;

  const definitions = provider.extractMediaDefinitions(html);
  assert.equal(definitions.length, 2);

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(
    endpoints.hls,
    'https://www.you-porn.com/media/hls/?s=test-hls'
  );

  assert.equal(
    endpoints.mp4,
    'https://www.you-porn.com/media/mp4/?s=test-mp4'
  );
});


test('YouPorn rejects untrusted endpoints and accepts only matching CDN formats', () => {
  const html = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "https:\/\/outside.example\/media\/hls\/?s=bad",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=valid",
          "remote": true
        },
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=",
          "remote": true
        }
      ]
    };
  `;

  const endpoints = provider.extractMediaEndpoints(
    html,
    'https://www.you-porn.com/watch/103764461/'
  );

  assert.equal(endpoints.hls, undefined);
  assert.equal(
    endpoints.mp4,
    'https://www.you-porn.com/media/mp4/?s=valid'
  );

  const hlsVariants = provider.parseApiVariants([
    {
      quality: '1080',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
    {
      quality: '480',
      videoUrl: 'https://outside.example/sample/master.m3u8',
    },
    {
      quality: '360',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/360P_video.mp4',
    },
  ], 'hls');

  assert.equal(hlsVariants.length, 2);
  assert.deepEqual(
    hlsVariants.map((item) => item.height),
    [1080, 720]
  );

  const mp4Variants = provider.parseApiVariants([
    {
      quality: '1080',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/720P_video.mp4',
    },
    {
      quality: '480',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/master.m3u8',
    },
  ], 'mp4');

  assert.equal(mp4Variants.length, 2);
  assert.deepEqual(
    mp4Variants.map((item) => item.height),
    [1080, 720]
  );
});


test('YouPorn preserves HLS and MP4 alternatives in descending quality order with playback headers', async () => {
  const testProvider = createYouporn();
  const pageUrl = 'https://www.you-porn.com/watch/103764461/';

  const pageHtml = String.raw`
    playerConfig = {
      "mediaDefinitions": [
        {
          "format": "hls",
          "videoUrl": "\/media\/hls\/?s=test-hls",
          "remote": true
        },
        {
          "format": "mp4",
          "videoUrl": "\/media\/mp4\/?s=test-mp4",
          "remote": true
        }
      ]
    };
  `;

  const hlsSources = [
    {
      quality: '1080',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/1080P_master.mp4/master.m3u8',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-h-ph.ypncdn.com/hls/sample/720P_master.mp4/master.m3u8',
    },
  ];

  const mp4Sources = [
    {
      quality: '1080',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/1080P_video.mp4',
    },
    {
      quality: '720',
      videoUrl: 'https://ev-ph.ypncdn.com/videos/sample/720P_video.mp4',
    },
  ];

  const requestedUrls = [];

  testProvider.fetchHtml = async (url) => {
    requestedUrls.push(url);

    if (url === pageUrl) return pageHtml;

    const match = url.match(/\/(1080|720)P_/);
    return match ? `#EXTM3U\n#TEST-HEIGHT:${match[1]}\n` : '';
  };

  testProvider.fetchJson = async (url, options) => {
    requestedUrls.push(url);

    assert.equal(options.headers.Referer, pageUrl);
    assert.equal(options.headers.Origin, 'https://www.you-porn.com');

    const pathname = new URL(url).pathname;
    return pathname === '/media/hls/' ? hlsSources : mp4Sources;
  };

  testProvider.parseM3u8 = (content) => {
    const match = content.match(/#TEST-HEIGHT:(\d+)/);
    const height = Number(match?.[1]);

    return height ? [{
      type: 'movie',
      url: 'index-v1-a1.m3u8',
      name: `${height}p`,
      height,
      resolution: `${height}p`,
      bandwidth: height * 1000,
    }] : [];
  };

  const result = await testProvider.processStreams({ id: pageUrl });

  assert.equal(result.streams.length, 4);

  assert.deepEqual(
    result.streams.map((stream) => stream.height),
    [1080, 1080, 720, 720]
  );

  assert.match(result.streams[0].name, /HLS.*1080p/);
  assert.match(result.streams[1].name, /MP4.*1080p/);
  assert.match(result.streams[2].name, /HLS.*720p/);
  assert.match(result.streams[3].name, /MP4.*720p/);

  assert.ok(
    result.streams.every((stream) => (
      stream.url.startsWith('https://') &&
      stream.resolution === `${stream.height}p`
    ))
  );

  for (const stream of result.streams) {
    assert.equal(stream.behaviorHints.notWebReady, true);

    assert.deepEqual(stream.behaviorHints.proxyHeaders.request, {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36',
      Referer: pageUrl,
      Origin: 'https://www.you-porn.com',
      Accept: '*/*',
    });
  }

  assert.ok(requestedUrls.includes(pageUrl));
  assert.ok(requestedUrls.includes(
    'https://www.you-porn.com/media/hls/?s=test-hls'
  ));
  assert.ok(requestedUrls.includes(
    'https://www.you-porn.com/media/mp4/?s=test-mp4'
  ));
});


test('YouPorn accepts explicitly declared DASH and WebM alternatives from its CDN', () => {
  const dash = provider.parseApiVariants([
    { quality: '1080', videoUrl: 'https://ev-ph.ypncdn.com/manifest-1080p.mpd' },
    { quality: '720', videoUrl: 'https://outside.example/manifest-720p.mpd' },
  ], 'dash');
  const webm = provider.parseApiVariants([
    { quality: '720', videoUrl: 'https://ev-ph.ypncdn.com/video-720p.webm' },
    { quality: '480', videoUrl: 'https://ev-ph.ypncdn.com/video-480p.mp4' },
  ], 'webm');

  assert.deepEqual(dash.map(item => item.height), [1080]);
  assert.deepEqual(webm.map(item => item.height), [720]);
});

});
