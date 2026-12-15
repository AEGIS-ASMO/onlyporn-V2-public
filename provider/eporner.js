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

      return result?.streams || [];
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

  // Run the API request concurrently with page HLS extraction.
  const [pageStreams, apiData] = await Promise.all([
    pageHlsPromise,
    this.fetchJson(xhrUrl, {
  headers: {
    Referer: id,
  },
}).catch(error => {
  logger.warn(
    { id, error: error.message },
    'Eporner API request failed'
  );

  return null;
}),
  ]);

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
        streams: this.dedupeStreams(pageStreams),
      };
    }
  }

  if (!data || typeof data !== 'object') {
    logger.warn(
      { id },
      'Eporner stream API returned no usable data'
    );

    return {
      streams: this.dedupeStreams(pageStreams),
    };
  }

  // Extract API-provided HLS, DASH and MP4 alternatives.
  try {
    const apiResult = await this.selectSources(data.sources);

const combinedStreams = this.dedupeStreams([
  ...pageStreams,
  ...(apiResult?.streams || []),
]);

const describeStreams = streams =>
  streams.map(stream => {
    let parsedUrl;

    try {
      parsedUrl = new URL(stream.url);
    } catch {
      parsedUrl = null;
    }

    return {
      name: stream.name,
      resolution: stream.resolution,
      height: stream.height,
      codecs: stream.codecs,
      bandwidth: stream.bandwidth,
      averageBandwidth: stream.averageBandwidth,
      frameRate: stream.frameRate,
      host: parsedUrl?.hostname,
      path: parsedUrl?.pathname,
    };
  });

logger.info({
  pageHls: describeStreams(pageStreams),
  apiStreams: describeStreams(apiResult?.streams || []),
  combined: describeStreams(combinedStreams),
}, 'Eporner stream comparison');

return { streams: combinedStreams };
  } catch (error) {
    logger.warn(
      { id, error: error.message },
      'Eporner API source extraction failed'
    );

    return {
      streams: this.dedupeStreams(pageStreams),
    };
  }
}


dedupeStreams(streams) {
  const seen = new Set();

  return streams.filter(stream => {
    if (!stream?.url || seen.has(stream.url)) {
      return false;
    }

    seen.add(stream.url);
    return true;
  });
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
logger.info({
  sourceTypes: Object.keys(sources),
  sourceDetails: Object.fromEntries(
    Object.entries(sources).map(([type, value]) => [
      type,
      value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value).map(([quality, source]) => [
              quality,
              source && typeof source === 'object'
                ? {
                    keys: Object.keys(source),
                    label: source.label,
                    labelShort: source.labelShort,
                    format: source.format,
                    codec: source.codec,
                    codecs: source.codecs,
                    width: source.width,
                    height: source.height,
                    resolution: source.resolution,
                    bandwidth: source.bandwidth,
                    hasSrc: Boolean(source.src),
                  }
                : typeof source,
            ])
          )
        : typeof value,
    ])
  ),
}, 'Eporner API source structure');
  // 1. HLS: retain the existing automatic quality selection.
  if (sources.hls) {
    const hls =
      sources.hls.auto?.src ||
      Object.values(sources.hls).find(
        source =>
          source?.src &&
          /\.m3u8(?:[?#]|$)/i.test(source.src)
      )?.src;

    if (hls) {
      const url = cleanUrl(hls, this.baseUrl);

      if (url) {
        try {
  const result = await this.getStreams({
    videoPageUrl: url,
  });

  streams.push(...(result?.streams || []));
} catch (error) {
  logger.warn(
    { url, error: error.message },
    'Eporner API HLS extraction failed'
  );
}
      }
    }
  }

  // 2. DASH: retain as an alternative.
  if (sources.dash) {
    const dash =
      sources.dash.auto?.src ||
      Object.values(sources.dash).find(
        source =>
          source?.src &&
          /\.mpd(?:[?#]|$)/i.test(source.src)
      )?.src;

    if (dash) {
      const url = cleanUrl(dash, this.baseUrl);

      if (url) {
        streams.push({
          url,
          type: Provider.TYPE,
          name: 'DASH',
          behaviorHints: {
            notWebReady: true,
          },
        });
      }
    }
  }

  // 3. MP4: retain all available alternatives.
  if (sources.mp4) {
    const mp4Streams = Object.values(sources.mp4)
      .filter(source => source?.src)
      .map(source => ({
        url: cleanUrl(source.src, this.baseUrl),
        name:
          source.labelShort ||
          source.label ||
          'MP4',
        type: Provider.TYPE,
      }))
      .filter(stream => stream.url);

    streams.push(...mp4Streams);
  }

  return {
    streams: this.dedupeStreams(streams),
  };
}


}

module.exports = EpornerProvider.create;
