const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const genrePathMappings = {
  '4k porn': '4k-porn',
  'hd 1080p': 'hd-sex',
  '60fps': '60fps',
  'anal': 'anal',
  'pov': 'pov',
  'blowjob': 'blowjob',
  'stepsister': 'stepsister',
  'japanese': 'japanese',
  'asian porn': 'asian',
  'big tits': 'big-tits',
  'stepmom': 'stepmom',
  'family': 'family',
  'creampie': 'creampie',
  'hq porn': 'hq-porn',
};

const sortByMappings = {
  'Most Recent': '',
  'Weekly Top': 'SORT-top-weekly',
  'Monthly Top': 'SORT-top-monthly',
  'Most Viewed': 'SORT-most-viewed',
  'Top Rated': 'SORT-top-rated',
  'Longest': 'SORT-longest',
};

const cleanText = (value) =>
  (value || '')
    .replace(/\s+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();


const cleanUrl = (url, baseUrl = 'https://www.eporner.com') => {
  if (!url || typeof url !== 'string') return null;

  const normalized = url
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/\\u0026/g, '&')
    .trim();

  try {
    const parsed = new URL(normalized, baseUrl);

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }

    return parsed.href;
  } catch {
    return null;
  }
};


function getCodecLabel(codecs = '') {
  const value = codecs.toLowerCase();

  if (value.includes('av01')) return 'AV1';
  if (value.includes('hev1') || value.includes('hvc1')) return 'H.265';
  if (value.includes('avc1') || value.includes('avc3')) return 'H.264';
  if (value.includes('vp09')) return 'VP9';

  return null;
}

function getResolutionLabel(source, fallback = '') {
  const height = Number(source?.height);

  if (Number.isFinite(height) && height > 0) {
    return `${height}p`;
  }

  const value =
    source?.resolution ||
    source?.labelShort ||
    source?.label ||
    fallback;

  const match = String(value || '').match(/\d{3,5}p/i);

  return match ? match[0].toLowerCase() : null;
}



class EpornerProvider extends Provider {
  constructor() {
    super('https://www.eporner.com', 'eporner', 60);
  }

  static create() {
    return new EpornerProvider();
  }

  /*
   * CATALOG
   */

  getInitialUrl() {
    return `${this.baseUrl}/cat/all/`;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  /*
   * GENRE
   *
   * Example:
   * 4k Porn (Most Recent)
   * -> /cat/4k-porn/
   *
   * 4k Porn (Top Rated)
   * -> /cat/4k-porn/SORT-top-rated/
   */

  handleGenre({ extra = {} }) {
    const raw = cleanText(extra.genre);

    if (!raw) {
      return `${this.baseUrl}/cat/all/`;
    }

    let genreName = raw;
    let sortName = 'Most Recent';

    const match = raw.match(/^(.*?)\s*\((.*?)\)\s*$/);

    if (match) {
      genreName = cleanText(match[1]);
      sortName = cleanText(match[2]);
    }

    const category = genrePathMappings[genreName.toLowerCase()];

    if (!category) {
      logger.warn(
        { genre: raw },
        'Eporner unknown genre'
      );

      return `${this.baseUrl}/cat/all/`;
    }

    const sort = sortByMappings[sortName] ?? '';

    return sort
      ? `${this.baseUrl}/cat/${category}/${sort}/`
      : `${this.baseUrl}/cat/${category}/`;
  }

  /*
   * PAGINATION
   */

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);

    if (!page || page === '1') {
      return '';
    }

    const clean = url.replace(/\/+$/, '');

    // Replace an existing page number.
    if (/\/\d+$/.test(clean)) {
      return `${clean.replace(/\/\d+$/, '')}/${page}/`;
    }

    return `${clean}/${page}/`;
  }

  /*
   * CATALOG METADATA
   *
   * Eporner's normal catalog structure:
   *
   * div.mb
   *   -> .mbimg
   *   -> .mbcontent
   *   -> a
   *   -> img
   */

  getCatalogMetas(html) {
    if (!html) {
      return [];
    }

    const $ = load(html);
    const metadataList = [];

    $('div.mb').each((_, element) => {
      const $mb = $(element);
      const $a = $mb.find('.mbimg .mbcontent > a').first();
      const $img = $a.find('img').first();

      const videoPageUrl = $a.attr('href');

      if (!videoPageUrl) {
        return;
      }

      const poster = cleanUrl(
        $img.attr('data-src') || $img.attr('src'),
        this.baseUrl
      );

      const title = cleanText(
        $img.attr('alt') ||
        $a.attr('title') ||
        $a.text()
      );

      metadataList.push(
        new meta.MetaPreview(
          cleanUrl(videoPageUrl, this.baseUrl),
          Provider.TYPE,
          title || 'Eporner Video',
          poster,
          {
            videoPageUrl: cleanUrl(videoPageUrl, this.baseUrl),
            posterShape: 'landscape',
          }
        )
      );
    });

    logger.debug(
      { metasSize: metadataList.length },
      'Eporner catalog parsed'
    );

    return metadataList;
  }

  /*
   * VIDEO METADATA
   */

  async getMetadata({ id }) {
    const html = await this.fetchHtml(id);

    if (!html) {
      return {};
    }

    return this.parseVideoPage({ id, html });
  }

  parseVideoPage({ id, html }) {
    if (!html) {
      return {};
    }

    const $ = load(html);
    const metaMap = {};

    $('meta').each((_, element) => {
      const name =
        $(element).attr('name') ||
        $(element).attr('property');

      const content = $(element).attr('content');

      if (name && content) {
        metaMap[name] = content;
      }
    });

    const title = cleanText(
      metaMap['og:title'] ||
      $('title').text() ||
      'Eporner Video'
    );

    const poster = cleanUrl(
      metaMap['og:image'],
      this.baseUrl
    );

    const hashMatch = html.match(
      /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/i
    );

    const videoIdMatch = html.match(
      /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/i
    );

    const videoId =
      videoIdMatch?.[1] ||
      id.match(/\/video-([^/]+)\//i)?.[1] ||
      null;

    const hash = hashMatch?.[1] || null;

    const keywords =
      metaMap['keywords'] ||
      metaMap['video:tag'] ||
      '';

    const genres = keywords
      .split(',')
      .map(cleanText)
      .filter(Boolean);

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      title,
      {
        description: cleanText(
          metaMap['og:description'] ||
          metaMap['description'] ||
          ''
        ),

        poster,
        background: poster,
        posterShape: 'landscape',

        genres,
        links: [],

        extra: {
          hash,
          videoId,
        },
      }
    );
  }

  /*
   * HASH
   */

  hash(value) {
  if (typeof value !== 'string' || value.length < 32) {
    return '';
  }

  const hashValue = value.substring(0, 32);

  if (!/^[a-f0-9]{32}$/i.test(hashValue)) {
    return '';
  }

  return (
    parseInt(hashValue.substring(0, 8), 16).toString(36) +
    parseInt(hashValue.substring(8, 16), 16).toString(36) +
    parseInt(hashValue.substring(16, 24), 16).toString(36) +
    parseInt(hashValue.substring(24, 32), 16).toString(36)
  );
}

  /*
   * STREAMS
   */



async processStreams({ id }) {
  const html = await this.fetchHtml(id);

  if (!html) {
    return { streams: [] };
  }

  // Start direct page HLS extraction immediately.
  const hlsMatch = html.match(
    /https?:\/\/[^"'\\\s<>]+\.m3u8(?:\?[^"'\\\s<>]*)?/i
  );

  const pageHlsPromise = (async () => {
    if (!hlsMatch?.[0]) {
      return [];
    }

    const url = cleanUrl(hlsMatch[0], this.baseUrl);

    if (!url) {
      return [];
    }

    try {
      const result = await this.getStreams({
        videoPageUrl: url,
      });
      const streams = result?.streams || [];

      if (streams.length) return streams;

      // Keep the page's HLS URL available when playlist inspection returns
      // an invalid body or no variants.
      return [{
        url,
        type: Provider.TYPE,
        name: 'HLS',
        behaviorHints: { notWebReady: true },
      }];
    } catch (error) {
      logger.warn(
        { id, error: error.message },
        'Eporner page HLS extraction failed'
      );

      return [];
    }
  })();

  // Parse API credentials while page HLS extraction is running.
  const parsed = this.parseVideoPage({ id, html });
  const { videoId, hash } = parsed.extra || {};

  if (!videoId || !hash) {
    logger.warn(
      {
        id,
        hasVideoId: Boolean(videoId),
        hasHash: Boolean(hash),
        hasPlayerObject: html.includes('EP.video'),
        hasPlayerHash: html.includes('player.hash'),
        hasPlayerVid: html.includes('player.vid'),
        hasHashText: /\bhash\b/i.test(html),
      },
      'Eporner stream information missing'
    );

    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }

  const convertedHash = this.hash(hash);

  if (!convertedHash) {
    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }

  const xhrUrl =
    `${this.baseUrl}/xhr/video/${encodeURIComponent(videoId)}` +
    `?hash=${encodeURIComponent(convertedHash)}` +
    `&domain=www.eporner.com` +
    `&pixelRatio=2` +
    `&playerWidth=0` +
    `&playerHeight=0` +
    `&fallback=false` +
    `&embed=false` +
    `&supportedFormats=hls,dash,h265,vp9,av1,mp4`;

  // Fetch the API data while the independent page-level HLS inspection runs.
  const apiData = await this.fetchJson(xhrUrl, {
    headers: {
      Referer: id,
    },
  }).catch(error => {
    logger.warn(
      { id, error: error.message },
      'Eporner API request failed'
    );
    return null;
  });

  let data = apiData;

  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      logger.warn(
        { id },
        'Eporner stream API returned invalid JSON'
      );

      return {
        streams: this.dedupeStreams(await pageHlsPromise),
      };
    }
  }

  if (!data || typeof data !== 'object') {
    logger.warn(
      { id },
      'Eporner stream API returned no usable data'
    );

    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }

  // API-derived sources do not depend on the page-level HLS result.
  try {
    const apiResultPromise = this.selectSources(data.sources);
    const [pageStreams, apiResult] = await Promise.all([
      pageHlsPromise,
      apiResultPromise,
    ]);

    const combinedStreams = this.dedupeStreams([
      ...pageStreams,
      ...(apiResult?.streams || []),
    ]);

    return { streams: combinedStreams };
  } catch (error) {
    logger.warn(
      { id, error: error.message },
      'Eporner API source extraction failed'
    );

    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }
}


dedupeStreams(streams) {
  const byUrl = new Map();
  const qualityFields = [
    'height',
    'resolution',
    'bandwidth',
    'averageBandwidth',
    'codecs',
    'frameRate',
    'width',
  ];

  for (const stream of streams) {
    if (!stream?.url) continue;

    const existing = byUrl.get(stream.url);
    if (!existing) {
      byUrl.set(stream.url, { ...stream });
      continue;
    }

    const merged = { ...existing };
    for (const field of qualityFields) {
      if (merged[field] == null && stream[field] != null) {
        merged[field] = stream[field];
      }
    }

    if (
      stream.name &&
      (!merged.name || stream.name.length > merged.name.length)
    ) {
      merged.name = stream.name;
    }

    if (stream.behaviorHints || existing.behaviorHints) {
      const existingHeaders =
        existing.behaviorHints?.proxyHeaders?.request || {};
      const streamHeaders =
        stream.behaviorHints?.proxyHeaders?.request || {};

      merged.behaviorHints = {
        ...(stream.behaviorHints || {}),
        ...(existing.behaviorHints || {}),
        ...(stream.behaviorHints?.proxyHeaders || existing.behaviorHints?.proxyHeaders
          ? {
            proxyHeaders: {
              ...(stream.behaviorHints?.proxyHeaders || {}),
              ...(existing.behaviorHints?.proxyHeaders || {}),
              request: {
                ...streamHeaders,
                ...existingHeaders,
              },
            },
          }
          : {}),
      };
    }

    byUrl.set(stream.url, merged);
  }

  return [...byUrl.values()];
}

collectSourceEntries(group) {
  const entries = [];

  const visit = (value, path = []) => {
    if (!value || typeof value !== 'object') return;

    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, [...path, String(index)]));
      return;
    }

    if (typeof value.src === 'string' && value.src.trim()) {
      entries.push({ source: value, path });
      return;
    }

    for (const [key, child] of Object.entries(value)) {
      visit(child, [...path, key]);
    }
  };

  visit(group);
  return entries;
}


  /*
   * SOURCE SELECTION
   *
   * HLS first, MP4 second.
   */



async selectSources(sources) {
  if (!sources || typeof sources !== 'object') {
    return { streams: [] };
  }

  const streams = [];

  const getSourceInfo = (source, path = []) => {
    const url = cleanUrl(source?.src, this.baseUrl);
    if (!url) return null;

    try {
      const parsed = new URL(url);
      const resolution = getResolutionLabel(
        source,
        [path.join(' '), source.src].filter(Boolean).join(' ')
      );
      const height = Number(source?.height) ||
        Number(resolution?.match(/\d{3,4}/)?.[0]) ||
        null;

      return { url, parsed, resolution, height, path };
    } catch {
      return null;
    }
  };

  // Retain each separately declared HLS entry. Each master playlist may
  // expand into multiple resolution/bandwidth candidates.
  const hlsEntries = this.collectSourceEntries(sources.hls)
    .map(({ source, path }) => getSourceInfo(source, path))
    .filter(item => item && /\.m3u8$/i.test(item.parsed.pathname));

  const hlsGroups = await Promise.all(hlsEntries.map(async source => {
    try {
      const result = await this.getStreams({ videoPageUrl: source.url });
      const variants = result?.streams || [];

      if (variants.length) {
        return variants.map(stream => {
          const height = Number(stream.height) || source.height || null;
          const resolution = getResolutionLabel(stream) || source.resolution;
          const codec = getCodecLabel(stream.codecs);
          return {
            ...stream,
            name: [resolution, 'HLS', codec].filter(Boolean).join(' · ') || 'HLS',
            ...(height ? { height, resolution: height + 'p' } : {}),
          };
        });
      }
    } catch (error) {
      logger.warn(
        { url: source.url, error: error.message },
        'Eporner API HLS extraction failed'
      );
    }

    // Keep the original declared master as a candidate when inspection fails.
    return [{
      url: source.url,
      type: Provider.TYPE,
      name: [source.resolution, 'HLS'].filter(Boolean).join(' · ') || 'HLS',
      ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
      behaviorHints: { notWebReady: true },
    }];
  }));
  streams.push(...hlsGroups.flat());

  // DASH is retained as a manifest fallback; representations remain inside
  // the manifest for the playback client to select adaptively.
  for (const { source, path } of this.collectSourceEntries(sources.dash)) {
    const item = getSourceInfo(source, path);
    if (!item || !/\.mpd$/i.test(item.parsed.pathname)) continue;

    streams.push({
      url: item.url,
      type: Provider.TYPE,
      name: [item.resolution, 'DASH'].filter(Boolean).join(' · ') || 'DASH',
      ...(item.height ? { height: item.height, resolution: item.height + 'p' } : {}),
      behaviorHints: { notWebReady: true },
    });
  }

  // Keep every advertised direct MP4 quality, including nested API shapes.
  for (const { source, path } of this.collectSourceEntries(sources.mp4)) {
    const item = getSourceInfo(source, path);
    if (!item || !/\.(?:mp4|m4v)$/i.test(item.parsed.pathname)) continue;

    streams.push({
      url: item.url,
      type: Provider.TYPE,
      name: item.resolution ? item.resolution + ' · MP4' : 'MP4',
      ...(item.height ? { height: item.height, resolution: item.height + 'p' } : {}),
    });
  }

  // These are codec-specific source groups returned by Eporner's API.
  // Treat transport (HLS/DASH/MP4/WebM) independently from codec (H.265,
  // VP9, AV1), and retain only explicitly declared, usable URLs.
  const codecGroups = [
    ['h265', 'H.265'],
    ['vp9', 'VP9'],
    ['av1', 'AV1'],
  ];

  const codecResults = await Promise.all(
    codecGroups.map(async ([groupName, codecLabel]) => {
      const entries = this.collectSourceEntries(sources[groupName]);

      const entryResults = await Promise.all(entries.map(async ({ source, path }) => {
        const item = getSourceInfo(source, path);
        if (!item) return [];

        const pathname = item.parsed.pathname.toLowerCase();

        if (/\.m3u8$/i.test(pathname)) {
          try {
            const result = await this.getStreams({ videoPageUrl: item.url });
            const variants = result?.streams || [];

            if (variants.length) {
              return variants.map(stream => {
                const height = Number(stream.height) || item.height || null;
                const resolution = getResolutionLabel(stream) || item.resolution;
                return {
                  ...stream,
                  name: [resolution, 'HLS', codecLabel].filter(Boolean).join(' · '),
                  ...(height ? { height, resolution: height + 'p' } : {}),
                };
              });
            }
          } catch (error) {
            logger.warn(
              { url: item.url, error: error.message, codec: codecLabel },
              'Eporner codec HLS extraction failed'
            );
          }

          return [{
            url: item.url,
            type: Provider.TYPE,
            name: [item.resolution, 'HLS', codecLabel].filter(Boolean).join(' · '),
            ...(item.height ? { height: item.height, resolution: item.height + 'p' } : {}),
            behaviorHints: { notWebReady: true },
          }];
        }

        if (/\.mpd$/i.test(pathname)) {
          return [{
            url: item.url,
            type: Provider.TYPE,
            name: [item.resolution, 'DASH', codecLabel].filter(Boolean).join(' · '),
            ...(item.height ? { height: item.height, resolution: item.height + 'p' } : {}),
            behaviorHints: { notWebReady: true },
          }];
        }

        if (/\.(?:mp4|webm|m4v)$/i.test(pathname)) {
          const formatLabel = pathname.endsWith('.webm') ? 'WEBM' : 'MP4';
          return [{
            url: item.url,
            type: Provider.TYPE,
            name: [item.resolution, formatLabel, codecLabel].filter(Boolean).join(' · '),
            ...(item.height ? { height: item.height, resolution: item.height + 'p' } : {}),
            ...(formatLabel === 'WEBM'
              ? { behaviorHints: { notWebReady: true } }
              : {}),
          }];
        }

        return [];
      }));

      return entryResults.flat();
    })
  );
  streams.push(...codecResults.flat());

  return {
    streams: this.dedupeStreams(streams),
  };
}


}

module.exports = EpornerProvider.create;
