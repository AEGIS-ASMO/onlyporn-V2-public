require('dotenv').config();

const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/* =========================================================
   Eporner configuration
========================================================= */

const SORT_MAPPINGS = {
  'most recent': '',
  'weekly top': 'SORT-top-weekly',
  'monthly top': 'SORT-top-monthly',
  'most viewed': 'SORT-most-viewed',
  'top rated': 'SORT-top-rated',
  'longest': 'SORT-longest',
};

/*
 * These are the Eporner category slugs.

 * The two confirmed by the site structure are:
 *   4k porn  -> 4k-porn
 *   hd 1080p -> hd-sex
 *
 * The others follow the same Eporner /cat/{slug}/ pattern.
 */
const GENRE_MAPPINGS = {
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

/* =========================================================
   Cache
========================================================= */

const htmlCache = new Map();
const metaCache = new Map();
const streamCache = new Map();

const inFlightHtml = new Map();
const inFlightMeta = new Map();
const inFlightStreams = new Map();

const HTML_TTL = 1000 * 60 * 5;       // 5 minutes
const META_TTL = 1000 * 60 * 5;       // 5 minutes
const STREAM_TTL = 1000 * 60 * 2;     // 2 minutes

const MAX_CACHE_SIZE = 300;

/* =========================================================
   Helpers
========================================================= */

function cacheGet(cache, key, ttl) {
  const cached = cache.get(key);

  if (!cached) {
    return null;
  }

  if (Date.now() - cached.time >= ttl) {
    cache.delete(key);
    return null;
  }

  return cached.data;
}

function cacheSet(cache, key, data) {
  cache.set(key, {
    data,
    time: Date.now(),
  });

  if (cache.size > MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;

    if (firstKey !== undefined) {
      cache.delete(firstKey);
    }
  }
}

function absoluteUrl(url, baseUrl) {
  if (!url || typeof url !== 'string') {
    return null;
  }

  try {
    return new URL(url, baseUrl).href;
  } catch (e) {
    return url;
  }
}

function cleanText(value = '') {
  return String(value)
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitle(title = '') {
  return cleanText(title)
    .replace(/^eporner\s*[-:]?\s*/i, '')
    .trim() || 'Video';
}

/*
 * Extract a JS assignment such as:

 * EP.video.player.hash = 'abcdef...';
 *
 * or:

 * EP.video.player.vid = '123456';
 */
function extractJsValue(html, pattern) {
  const match = html.match(pattern);

  return match && match[1]
    ? match[1].trim()
    : null;
}

/*
 * Parse Eporner metadata.
 */
function extractMetaMap($) {
  const map = {};

  $('meta').each((_, element) => {
    const attribs = element.attribs || {};

    const key =
      attribs.name ||
      attribs.property ||
      attribs.itemprop;

    const value = attribs.content;

    if (key && value) {
      map[key] = value;
    }
  });

  return map;
}

/* =========================================================
   Provider
========================================================= */

class EpornerProvider extends Provider {

  constructor() {
    super(
      'https://www.eporner.com',
      'eporner',
      60
    );
  }

  static create() {
    return new EpornerProvider();
  }

  /* =======================================================
     HTTP
  ======================================================= */

  async fetchHtml(url) {

    const cached = cacheGet(
      htmlCache,
      url,
      HTML_TTL
    );

    if (cached !== null) {
      logger.debug(
        { url },
        'Eporner HTML cache hit'
      );

      return cached;
    }

    if (inFlightHtml.has(url)) {
      logger.debug(
        { url },
        'Eporner HTML request already in flight'
      );

      return inFlightHtml.get(url);
    }

    const promise = (async () => {

      try {

        logger.info(
          { url },
          'Eporner fetching URL'
        );

        const response = await fetch(url, {
          redirect: 'follow',
          headers: {
            'accept':
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',

            'accept-language':
              'en-US,en;q=0.9',

            'cache-control':
              'no-cache',

            'pragma':
              'no-cache',

            'upgrade-insecure-requests':
              '1',

            'referer':
              'https://www.eporner.com/',

            'user-agent':
              'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
          },
        });

        const html = await response.text();

        logger.info(
          {
            url,
            status: response.status,
            ok: response.ok,
            finalUrl: response.url,
            htmlLength: html.length,
          },
          'Eporner HTML response'
        );

        if (
          html.includes('cf-chl') ||
          html.includes('Just a moment') ||
          html.includes('challenge-platform') ||
          html.includes('Attention Required')
        ) {
          logger.warn(
            { url },
            'Possible Eporner/Cloudflare challenge detected'
          );
        }

        if (!response.ok) {
          logger.warn(
            {
              url,
              status: response.status,
            },
            'Eporner HTTP request failed'
          );

          return '';
        }

        cacheSet(
          htmlCache,
          url,
          html
        );

        return html;

      } catch (error) {

        logger.error(
          {
            error,
            url,
          },
          'Eporner fetchHtml failed'
        );

        return '';

      } finally {

        inFlightHtml.delete(url);

      }

    })();

    inFlightHtml.set(url, promise);

    return promise;
  }

  /* =======================================================
     Catalog
  ======================================================= */

  getInitialUrl() {
    /*
     * Avoid the main Eporner homepage.
     *
     * Default catalog:
     * https://www.eporner.com/top-rated/
     */
    return `${this.baseUrl}/top-rated/`;
  }

  handleSearch({ extra: { search: keyword } }) {

    return `${this.baseUrl}/search/${encodeURIComponent(
      keyword
    )}/`;
  }

  /*
   * Converts:

   * 4k Porn (Most Recent)
   *
   * into:
   *
   * https://www.eporner.com/cat/4k-porn/
   *
   * and:
   *
   * 4k Porn (Top Rated)
   *
   * into:
   *
   * https://www.eporner.com/cat/4k-porn/SORT-top-rated/
   */
  handleGenre({ extra }) {

    const selected = cleanText(
      extra?.genre || ''
    );

    if (!selected) {
      return this.getInitialUrl();
    }

    const match = selected.match(
      /^(.+?)\s*\(([^)]+)\)$/
    );

    const genreName = (
      match
        ? match[1]
        : selected
    )
      .trim()
      .toLowerCase();

    const sortName = (
      match
        ? match[2]
        : 'Most Recent'
    )
      .trim()
      .toLowerCase();

    const genreSlug =
      GENRE_MAPPINGS[genreName];

    if (!genreSlug) {

      logger.warn(
        {
          selected,
          genreName,
        },
        'Unknown Eporner genre'
      );

      return this.getInitialUrl();
    }

    const sortSlug =
      SORT_MAPPINGS[sortName];

    if (sortSlug === undefined) {

      logger.warn(
        {
          selected,
          sortName,
        },
        'Unknown Eporner sort'
      );

      return `${this.baseUrl}/cat/${genreSlug}/`;
    }

    const finalUrl = sortSlug
      ? `${this.baseUrl}/cat/${genreSlug}/${sortSlug}/`
      : `${this.baseUrl}/cat/${genreSlug}/`;

    logger.info(
      {
        selected,
        finalUrl,
      },
      'Eporner genre URL'
    );

    return finalUrl;
  }

  /*
   * Preserve the current category/search/sort URL
   * when moving through pages.
   */
  handlePagination(url, { extra: { skip } }) {

    const page = this.page(skip);

    if (!page) {
      return url;
    }

    try {

      const u = new URL(url);

      let pathname =
        u.pathname.replace(/\/+$/, '');

      /*
       * Remove an existing numeric page suffix.
       *
       * Example:
       *
       * /cat/4k-porn/2/
       *
       * becomes:
       *
       * /cat/4k-porn/
       */
      pathname = pathname.replace(
        /\/\d+$/,
        ''
      );

      /*
       * Eporner category pages use:
       *
       * /cat/4k-porn/
       * /cat/4k-porn/SORT-top-rated/
       *
       * and pagination is appended afterward.
       */
      pathname += `/${page}/`;

      u.pathname = pathname;

      const finalUrl = u.toString();

      logger.debug(
        {
          originalUrl: url,
          page,
          finalUrl,
        },
        'Eporner pagination'
      );

      return finalUrl;

    } catch (error) {

      logger.warn(
        {
          error,
          url,
          page,
        },
        'Eporner pagination URL error'
      );

      return url;
    }
  }

  /* =======================================================
     Catalog metadata
  ======================================================= */

  getCatalogMetas(html, currentUrl) {

    const metadataList = [];
    const seen = new Set();

    if (!html) {
      logger.warn(
        { currentUrl },
        'Eporner catalog HTML is empty'
      );

      return metadataList;
    }

    const $ = load(html);

    /*
     * Primary Eporner selector.
     *
     * Keep the old structure but also use fallbacks
     * because the site markup can change.
     */
    const candidates = $(
      'div.mb, .mb, a[href*="/video-"], a[href*="/video/"]'
    );

    candidates.each((_, element) => {

      const $container = $(element);

      let $a = $container.find(
        'a[href*="/video-"], a[href*="/video/"]'
      ).first();

      if (!$a.length && $container.is('a')) {
        $a = $container;
      }

      if (!$a.length) {
        return;
      }

      const href =
        $a.attr('href');

      if (!href) {
        return;
      }

      /*
       * Only accept actual Eporner video URLs.
       */
      if (
        !href.includes('/video-') &&
        !href.includes('/video/')
      ) {
        return;
      }

      const videoPageUrl =
        absoluteUrl(
          href,
          this.baseUrl
        );

      if (!videoPageUrl) {
        return;
      }

      /*
       * Normalize ID so duplicate thumbnail links
       * don't create duplicate Stremio metas.
       */
      const uniqueId =
        videoPageUrl
          .split('?')[0]
          .replace(/\/+$/, '');

      if (seen.has(uniqueId)) {
        return;
      }

      seen.add(uniqueId);

      /*
       * Find the thumbnail.
       */
      let $img =
        $a.find('img').first();

      if (!$img.length) {
        $img =
          $container.find('img').first();
      }

      if (!$img.length) {
        return;
      }

      let poster =
        $img.attr('data-src') ||
        $img.attr('data-original') ||
        $img.attr('data-lazy-src') ||
        $img.attr('data-thumb') ||
        $img.attr('src');

      poster = absoluteUrl(
        poster,
        this.baseUrl
      );

      /*
       * Eporner thumbnails are served from URLs such as:

       * https://static-eu-cdn.eporner.com/
       * thumbs/static4/.../3_240.jpg

       * Do NOT replace this CDN.
       */

      let title =
        $img.attr('alt') ||
        $a.attr('title') ||
        $container.find('.n').first().text() ||
        $container.find(
          '.mbtit, .mbtitle, .title'
        ).first().text() ||
        $a.text();

      title = normalizeTitle(title);

      if (!poster || !title) {
        return;
      }

      metadataList.push(
        new meta.MetaPreview(
          uniqueId,
          Provider.TYPE,
          title,
          poster,
          {
            videoPageUrl,
            posterShape: 'landscape',
          }
        )
      );
    });

    logger.info(
      {
        currentUrl,
        metasSize: metadataList.length,
      },
      'Eporner catalog parsed'
    );

    return metadataList;
  }

  /* =======================================================
     Metadata
  ======================================================= */

  async getMetadata(args) {

    logger.debug(
      { args },
      'Eporner getMetadata'
    );

    const { id } = args;

    const cached =
      cacheGet(
        metaCache,
        id,
        META_TTL
      );

    if (cached) {
      return cached.metaResponse;
    }

    if (inFlightMeta.has(id)) {
      const result =
        await inFlightMeta.get(id);

      return result.metaResponse;
    }

    const promise = (async () => {

      const html =
        await this.fetchHtml(id);

      const parsed =
        this.parseVideoPage({
          id,
          html,
        });

      cacheSet(
        metaCache,
        id,
        parsed
      );

      return parsed;

    })();

    inFlightMeta.set(
      id,
      promise
    );

    try {

      const result =
        await promise;

      return result.metaResponse;

    } finally {

      inFlightMeta.delete(id);

    }
  }

  /* =======================================================
     Video page parsing
  ======================================================= */

  parseVideoPage({ id, html }) {

    if (!html) {

      logger.warn(
        { id },
        'Eporner video page returned empty HTML'
      );

      return {
        metaResponse:
          new meta.MetaResponse(
            id,
            Provider.TYPE,
            'Unavailable Video',
            {
              description: '',
              poster: null,
              background: null,
              posterShape: 'landscape',
              genres: [],
              links: [],
              extra: {
                hash: null,
                videoId: null,
              },
            }
          ),

        hash: null,
        videoId: null,
      };
    }

    const $ = load(html);

    const metaMap =
      extractMetaMap($);

    /*
     * Eporner JS variables.
     */
    const hash =
      extractJsValue(
        html,
        /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/
      );

    const videoId =
      extractJsValue(
        html,
        /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/
      );

    /*
     * Fallback video ID extraction.
     */
    let resolvedVideoId =
      videoId;

    if (!resolvedVideoId) {

      const idMatch =
        id.match(
          /video-(\d+)/i
        );

      if (idMatch) {
        resolvedVideoId =
          idMatch[1];
      }
    }

    /*
     * Thumbnail.
     */
    const poster =
      absoluteUrl(
        metaMap['og:image'],
        this.baseUrl
      );

    const description =
      metaMap['og:description'] ||
      metaMap['description'] ||
      metaMap['og:title'] ||
      '';

    const title =
      normalizeTitle(
        metaMap['og:title'] ||
        metaMap['twitter:title'] ||
        'Video'
      );

    /*
     * JSON-LD can sometimes contain additional information.
     */
    let jsonLd = null;

    try {

      const jsonText =
        $('script[type="application/ld+json"]')
          .first()
          .text();

      if (jsonText) {
        jsonLd =
          JSON.parse(jsonText);
      }

    } catch (error) {

      logger.debug(
        { error, id },
        'Eporner JSON-LD parse failed'
      );
    }

    const jsonLdPoster =
      absoluteUrl(
        jsonLd?.thumbnailUrl ||
        jsonLd?.image ||
        jsonLd?.contentUrl,
        this.baseUrl
      );

    const finalPoster =
      poster ||
      jsonLdPoster ||
      null;

    /*
     * Keywords -> genres.
     */
    const genres =
      metaMap['keywords']
        ? metaMap['keywords']
            .split(',')
            .map(cleanText)
            .filter(Boolean)
        : [];

    /*
     * Extract tags/links when available.
     */
    const links = [];

    $('a[href*="/cat/"]').each(
      (_, element) => {

        const $tag =
          $(element);

        const text =
          cleanText(
            $tag.text()
          );

        const href =
          $tag.attr('href');

        if (!text || !href) {
          return;
        }

        links.push(
          new meta.MetaLink(
            text,
            'Genre',
            absoluteUrl(
              href,
              this.baseUrl
            )
          )
        );
      }
    );

    /*
     * Avoid duplicate links.
     */
    const uniqueLinks =
      links.filter(
        (link, index, array) =>
          index ===
          array.findIndex(
            item =>
              item.name === link.name &&
              item.url === link.url
          )
      );

    const metaResponse =
      new meta.MetaResponse(
        id,
        Provider.TYPE,
        title,
        {
          description,
          poster: finalPoster,
          background: finalPoster,
          posterShape: 'landscape',
          genres,
          links: uniqueLinks,

          extra: {
            hash,
            videoId: resolvedVideoId,
          },
        }
      );

    logger.debug(
      {
        id,
        title,
        videoId: resolvedVideoId,
        hasHash: !!hash,
        poster: finalPoster,
      },
      'Eporner metadata extracted'
    );

    return {
      metaResponse,
      hash,
      videoId: resolvedVideoId,
    };
  }

  /* =======================================================
     Eporner hash
  ======================================================= */

  hash(value) {

    if (!value || value.length < 32) {
      return '';
    }

    try {

      return (
        parseInt(
          value.substring(0, 8),
          16
        ).toString(36) +

        parseInt(
          value.substring(8, 16),
          16
        ).toString(36) +

        parseInt(
          value.substring(16, 24),
          16
        ).toString(36) +

        parseInt(
          value.substring(24, 32),
          16
        ).toString(36)
      );

    } catch (error) {

      logger.warn(
        { error },
        'Eporner hash conversion failed'
      );

      return '';
    }
  }

  /* =======================================================
     Stream processing
  ======================================================= */

  async processStreams({ id }) {

    const cached =
      cacheGet(
        streamCache,
        id,
        STREAM_TTL
      );

    if (cached) {
      logger.debug(
        { id },
        'Eporner stream cache hit'
      );

      return cached;
    }

    if (inFlightStreams.has(id)) {
      return inFlightStreams.get(id);
    }

    const promise = (async () => {

      try {

        let parsed =
          cacheGet(
            metaCache,
            id,
            META_TTL
          );

        if (!parsed) {

          const html =
            await this.fetchHtml(id);

          parsed =
            this.parseVideoPage({
              id,
              html,
            });

          cacheSet(
            metaCache,
            id,
            parsed
          );
        }

        const result =
          await this.getStreams(parsed);

        cacheSet(
          streamCache,
          id,
          result
        );

        return result;

      } catch (error) {

        logger.error(
          {
            error,
            id,
          },
          'Eporner processStreams failed'
        );

        return {
          streams: [],
        };

      } finally {

        inFlightStreams.delete(id);

      }

    })();

    inFlightStreams.set(
      id,
      promise
    );

    return promise;
  }

  /* =======================================================
     Eporner XHR source request
  ======================================================= */

  async getStreams(videoMeta) {

    const {
      hash,
      videoId,
    } = videoMeta;

    if (!hash || !videoId) {

      logger.warn(
        {
          videoId,
          hasHash: !!hash,
        },
        'Eporner missing videoId/hash'
      );

      return {
        streams: [],
      };
    }

    const convertedHash =
      this.hash(hash);

    if (!convertedHash) {
      return {
        streams: [],
      };
    }

    const xhrUrl =
      `https://www.eporner.com/xhr/video/${videoId}` +
      `?hash=${encodeURIComponent(convertedHash)}` +
      `&domain=www.eporner.com` +
      `&pixelRatio=2` +
      `&playerWidth=0` +
      `&playerHeight=0` +
      `&fallback=false` +
      `&embed=false` +
      `&supportedFormats=hls,dash,h265,vp9,av1,mp4`;

    logger.debug(
      {
        videoId,
        xhrUrl,
      },
      'Eporner source API request'
    );

    const response =
      await this.fetchEpornerJson(
        xhrUrl
      );

    if (!response) {

      logger.warn(
        { videoId },
        'Eporner source API returned no data'
      );

      return {
        streams: [],
      };
    }

    return this.selectSources(
      response.sources || {}
    );
  }

  /* =======================================================
     JSON request
  ======================================================= */

  async fetchEpornerJson(url) {

    try {

      const response =
        await fetch(url, {
          redirect: 'follow',

          headers: {
            'accept':
              'application/json,text/plain,*/*',

            'accept-language':
              'en-US,en;q=0.9',

            'referer':
              'https://www.eporner.com/',

            'origin':
              'https://www.eporner.com',

            'user-agent':
              'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
          },
        });

      const text =
        await response.text();

      logger.debug(
        {
          url,
          status: response.status,
          responseLength: text.length,
        },
        'Eporner source API response'
      );

      if (!response.ok) {
        return null;
      }

      try {

        return JSON.parse(text);

      } catch (error) {

        logger.warn(
          {
            error,
            url,
          },
          'Eporner source API JSON parse failed'
        );

        return null;
      }

    } catch (error) {

      logger.error(
        {
          error,
          url,
        },
        'Eporner JSON request failed'
      );

      return null;
    }
  }

  /* =======================================================
     Source selection
  ======================================================= */

  async selectSources(sources) {

    /*
     * Prefer HLS because Eporner's HLS master can expose:
     *
     * 240p
     * 360p
     * 480p
     * 720p
     * 1080p
     * 1440p
     * 2160p
     */

    const hlsUrl =
      this.findHlsUrl(
        sources
      );

    if (hlsUrl) {

      logger.info(
        {
          hlsUrl,
        },
        'Eporner HLS master found'
      );

      const streams =
        await this.parseHlsMaster(
          hlsUrl
        );

      if (streams.length) {

        return {
          streams,
        };
      }

      /*
       * If the master cannot be parsed,
       * still expose the master itself.
       */
      return {
        streams: [
          {
            url: hlsUrl,
            name: 'Auto',
            type: Provider.TYPE,
            headers: this.getStreamHeaders(),
          },
        ],
      };
    }

    /*
     * Fallback to MP4 sources.
     */
    if (sources.mp4) {

      const streams =
        Object.values(
          sources.mp4
        )
          .filter(
            mp4 =>
              mp4 &&
              mp4.src
          )
          .map(
            mp4 => ({
              url: mp4.src,
              name:
                mp4.labelShort ||
                mp4.label ||
                'MP4',
              type: Provider.TYPE,
            })
          );

      streams.sort(
        (a, b) =>
          this.qualityNumber(b.name) -
          this.qualityNumber(a.name)
      );

      return {
        streams,
      };
    }

    return {
      streams: [],
    };
  }

  /* =======================================================
     Find HLS master
  ======================================================= */

  findHlsUrl(sources) {

    /*
     * Common structure:
     *
     * sources.hls.auto.src
     */

    const candidates = [
      sources?.hls?.auto?.src,
      sources?.hls?.src,
      sources?.hls?.url,
    ];

    for (const candidate of candidates) {

      if (
        typeof candidate === 'string' &&
        /\.m3u8/i.test(candidate)
      ) {
        return candidate;
      }
    }

    /*
     * Recursively search the source object.
     *
     * This protects us if Eporner changes:
     *
     * sources.hls.auto.src
     *
     * to another nested structure.
     */

    const recursiveFind = value => {

      if (!value) {
        return null;
      }

      if (typeof value === 'string') {

        if (
          /\.m3u8(?:\?|$)/i.test(value)
        ) {
          return value;
        }

        return null;
      }

      if (
        typeof value !== 'object'
      ) {
        return null;
      }

      for (
        const child of Object.values(value)
      ) {

        const found =
          recursiveFind(child);

        if (found) {
          return found;
        }
      }

      return null;
    };

    return recursiveFind(
      sources?.hls
    );
  }

  /* =======================================================
     HLS
  ======================================================= */

  getStreamHeaders() {

    return {
      Referer:
        'https://www.eporner.com/',

      Origin:
        'https://www.eporner.com',

      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',
    };
  }

  async parseHlsMaster(masterUrl) {

    try {

      const response =
        await fetch(
          masterUrl,
          {
            redirect: 'follow',

            headers: {
              ...this.getStreamHeaders(),

              'Accept':
                '*/*',

              'Accept-Language':
                'en-US,en;q=0.9',
            },
          }
        );

      const text =
        await response.text();

      logger.debug(
        {
          masterUrl,
          status: response.status,
          length: text.length,
        },
        'Eporner HLS master response'
      );

      if (!response.ok) {

        logger.warn(
          {
            masterUrl,
            status: response.status,
          },
          'Eporner HLS master request failed'
        );

        return [];
      }

      /*
       * Not a master playlist.
       */
      if (
        !text.includes(
          '#EXT-X-STREAM-INF'
        )
      ) {

        logger.warn(
          { masterUrl },
          'Eporner URL is not a multivariant HLS playlist'
        );

        return [];
      }

      const lines =
        text
          .split(/\r?\n/)
          .map(
            line => line.trim()
          );

      const variants = [];

      for (
        let i = 0;
        i < lines.length;
        i++
      ) {

        const line =
          lines[i];

        if (
          !line.startsWith(
            '#EXT-X-STREAM-INF'
          )
        ) {
          continue;
        }

        const resolutionMatch =
          line.match(
            /RESOLUTION=(\d+)x(\d+)/i
          );

        const bandwidthMatch =
          line.match(
            /(?:AVERAGE-BANDWIDTH|BANDWIDTH)=(\d+)/i
          );

        const codecsMatch =
          line.match(
            /CODECS="([^"]+)"/i
          );

        const width =
          resolutionMatch
            ? parseInt(
                resolutionMatch[1],
                10
              )
            : 0;

        const height =
          resolutionMatch
            ? parseInt(
                resolutionMatch[2],
                10
              )
            : 0;

        const bandwidth =
          bandwidthMatch
            ? parseInt(
                bandwidthMatch[1],
                10
              )
            : 0;

        const codecs =
          codecsMatch
            ? codecsMatch[1]
            : '';

        /*
         * URI is normally the line immediately
         * following EXT-X-STREAM-INF.
         */
        let variantUrl = null;

        for (
          let j = i + 1;
          j < lines.length;
          j++
        ) {

          if (!lines[j]) {
            continue;
          }

          if (
            lines[j].startsWith('#')
          ) {
            continue;
          }

          variantUrl =
            absoluteUrl(
              lines[j],
              masterUrl
            );

          break;
        }

        if (!variantUrl) {
          continue;
        }

        variants.push({
          url: variantUrl,
          height,
          width,
          bandwidth,
          codecs,
        });
      }

      /*
       * Deduplicate URLs.
       */
      const unique =
        variants.filter(
          (item, index, array) =>
            index ===
            array.findIndex(
              x =>
                x.url === item.url
            )
        );

      /*
       * Sort highest quality first.
       */
      unique.sort(
        (a, b) =>
          b.height - a.height ||
          b.bandwidth - a.bandwidth
      );

      /*
       * Convert to Stremio streams.
       */
      const streams =
        unique.map(
          variant => {

            const quality =
              variant.height
                ? `${variant.height}p`
                : 'Auto';

            const codec =
              variant.codecs
                ? this.getCodecName(
                    variant.codecs
                  )
                : '';

            return {
              url: variant.url,

              name:
                codec
                  ? `${quality} ${codec}`
                  : quality,

              type: Provider.TYPE,

              quality,

              resolution:
                quality,

              headers:
                this.getStreamHeaders(),
            };
          }
        );

      logger.info(
        {
          masterUrl,
          count: streams.length,
          qualities:
            streams.map(
              stream => stream.name
            ),
        },
        'Eporner HLS variants parsed'
      );

      return streams;

    } catch (error) {

      logger.error(
        {
          error,
          masterUrl,
        },
        'Eporner HLS parsing failed'
      );

      return [];
    }
  }

  /* =======================================================
     Codec helpers
  ======================================================= */

  getCodecName(codecs = '') {

    const lower =
      codecs.toLowerCase();

    if (
      lower.includes('av01') ||
      lower.includes('av1')
    ) {
      return 'AV1';
    }

    if (
      lower.includes('hev1') ||
      lower.includes('hvc1')
    ) {
      return 'HEVC';
    }

    if (
      lower.includes('avc1') ||
      lower.includes('avc3')
    ) {
      return 'H264';
    }

    if (
      lower.includes('vp09') ||
      lower.includes('vp9')
    ) {
      return 'VP9';
    }

    return '';
  }

  qualityNumber(value = '') {

    const match =
      String(value).match(
        /(\d{3,4})p/i
      );

    return match
      ? parseInt(
          match[1],
          10
        )
      : 0;
  }
}

module.exports =
  EpornerProvider.create;