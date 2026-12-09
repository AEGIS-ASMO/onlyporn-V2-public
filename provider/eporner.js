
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

    if (/\/\d+$/.test(clean)) {
      return `${clean.replace(/\/\d+$/, '')}/${page}/`;
    }

    return `${clean}/${page}/`;
  }

  /*
   * CATALOG METADATA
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
   * PAGE-LEVEL HLS FALLBACK
   */

  async getPageHlsFallback(pageHlsUrl) {
    if (!pageHlsUrl) {
      return { streams: [] };
    }

    try {
      return await this.getStreams({
        videoPageUrl: pageHlsUrl,
      });
    } catch (error) {
      logger.warn(
        { message: error.message },
        'Eporner page HLS fallback failed'
      );

      return { streams: [] };
    }
  }

  /*
   * STREAMS
   */

  async processStreams({ id }) {
    const html = await this.fetchHtml(id);

    if (!html) {
      return { streams: [] };
    }

    /*
     * Save any directly exposed page-level HLS URL.
     * Do not return it yet: the API may provide DASH or MP4 alternatives.
     */

    const hlsMatch = html.match(
      /https?:\/\/[^"'\\\s<>]+\.m3u8(?:\?[^"'\\\s<>]*)?/i
    );

    const pageHlsUrl = hlsMatch?.[0]
      ? cleanUrl(hlsMatch[0], this.baseUrl)
      : null;

    /*
     * Extract Eporner video ID and hash.
     */

    const parsed = this.parseVideoPage({ id, html });
    const { videoId, hash } = parsed?.extra || {};

    if (!videoId || !hash) {
      logger.warn(
        { id },
        'Eporner stream information missing'
      );

      return this.getPageHlsFallback(pageHlsUrl);
    }

    const convertedHash = this.hash(hash);

    if (!convertedHash) {
      logger.warn(
        { id },
        'Eporner hash conversion failed'
      );

      return this.getPageHlsFallback(pageHlsUrl);
    }

    /*
     * Request Eporner's XHR source API.
     */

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

    let data;

    try {
      data = await this.fetchJson(xhrUrl, {
        headers: {
          Referer: id,
        },
      });
    } catch (error) {
      logger.warn(
        { id, message: error.message },
        'Eporner stream API request failed'
      );

      return this.getPageHlsFallback(pageHlsUrl);
    }

    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        logger.warn(
          { id },
          'Eporner stream API returned invalid JSON'
        );

        return this.getPageHlsFallback(pageHlsUrl);
      }
    }

    if (!data || typeof data !== 'object') {
      logger.warn(
        { id },
        'Eporner stream API returned no usable data'
      );

      return this.getPageHlsFallback(pageHlsUrl);
    }

    return this.selectSources(data.sources, pageHlsUrl);
  }

  /*
   * SOURCE SELECTION
   *
   * Priority:
   * 1. API HLS
   * 2. API DASH
   * 3. API MP4
   * 4. Page-level HLS fallback
   */

  async selectSources(sources, pageHlsUrl = null) {
    const getSourceUrls = (value) => {
      if (!value) return [];

      if (typeof value === 'string') {
        return [value];
      }

      if (Array.isArray(value)) {
        return value.flatMap(getSourceUrls);
      }

      if (typeof value === 'object') {
        if (typeof value.src === 'string') {
          return [value.src];
        }

        return Object.values(value).flatMap(getSourceUrls);
      }

      return [];
    };

    const hlsUrl = cleanUrl(
      getSourceUrls(sources?.hls)[0],
      this.baseUrl
    );

    const dashUrl = cleanUrl(
      getSourceUrls(sources?.dash)[0],
      this.baseUrl
    );

    const mp4Urls = [
      ...new Set(
        getSourceUrls(sources?.mp4)
          .map(url => cleanUrl(url, this.baseUrl))
          .filter(Boolean)
      ),
    ];

    let hlsFallback = null;

    const trySource = async (url, format) => {
      if (!url) return null;

      try {
        const result = await this.getStreams({
          videoPageUrl: url,
        });

        const streams = result?.streams || [];

        if (!streams.length) {
          return null;
        }

        /*
         * The shared Provider marks its direct HLS fallback
         * with notWebReady. Keep it as a last resort while
         * checking Eporner's alternative formats.
         */

        if (
          format === 'hls' &&
          streams.some(stream => stream.behaviorHints?.notWebReady)
        ) {
          hlsFallback ||= result;
          return null;
        }

        return result;
      } catch (error) {
        logger.warn(
          { format, message: error.message },
          'Eporner source failed'
        );

        return null;
      }
    };

    /*
     * 1. API HLS
     */

    let result = await trySource(hlsUrl, 'hls');

    if (result) {
      return result;
    }

    /*
     * 2. API DASH
     */

    result = await trySource(dashUrl, 'dash');

    if (result) {
      return result;
    }

    /*
     * 3. API MP4 qualities
     */

    for (const mp4Url of mp4Urls) {
      result = await trySource(mp4Url, 'mp4');

      if (result) {
        return result;
      }
    }

    /*
     * 4. Page-level HLS, if it is a different URL.
     */

    if (pageHlsUrl && pageHlsUrl !== hlsUrl) {
      result = await trySource(pageHlsUrl, 'hls');

      if (result) {
        return result;
      }
    }

    /*
     * Use the saved direct HLS fallback only when
     * no alternative source could be selected.
     */

    return hlsFallback || { streams: [] };
  }
}

module.exports = EpornerProvider.create;
