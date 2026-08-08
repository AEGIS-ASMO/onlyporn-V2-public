require('dotenv').config();

const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/* =========================================================
   CONFIG
========================================================= */

const BASE_URL = 'https://www.eporner.com';

// Use the cleaner catalog instead of the noisy homepage.
const DEFAULT_CATALOG = `${BASE_URL}/top-rated/`;

const PAGE_SIZE = 20;

const HTML_TTL = 1000 * 60 * 5;       // 5 minutes
const META_TTL = 1000 * 60 * 5;       // 5 minutes
const STREAM_TTL = 1000 * 60 * 2;     // 2 minutes

const MAX_CACHE_SIZE = 300;

/* =========================================================
   CACHE
========================================================= */

const htmlCache = new Map();
const htmlInFlight = new Map();

const metaCache = new Map();
const streamCache = new Map();

function cacheGet(cache, key, ttl) {
  const item = cache.get(key);

  if (!item) {
    return null;
  }

  if (Date.now() - item.time > ttl) {
    cache.delete(key);
    return null;
  }

  return item.data;
}

function cacheSet(cache, key, data) {
  cache.set(key, {
    data,
    time: Date.now(),
  });

  // Prevent unlimited memory growth.
  if (cache.size > MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;

    if (firstKey !== undefined) {
      cache.delete(firstKey);
    }
  }
}

/* =========================================================
   HELPERS
========================================================= */

const normalizeUrl = (url, base = BASE_URL) => {
  if (!url || typeof url !== 'string') {
    return null;
  }

  url = url.trim();

  if (!url) {
    return null;
  }

  // Protocol-relative URL.
  if (url.startsWith('//')) {
    return `https:${url}`;
  }

  // Absolute URL.
  if (/^https?:\/\//i.test(url)) {
    return url;
  }

  // Relative URL.
  try {
    return new URL(url, base).toString();
  } catch (e) {
    return null;
  }
};

const cleanTitle = (title = '') => {
  return title
    .replace(/\s+/g, ' ')
    .trim();
};

const getMetaContent = ($, selector) => {
  return $(selector).first().attr('content') || null;
};

const isCloudflarePage = (html = '') => {
  const lower = html.toLowerCase();

  return (
    lower.includes('cf-chl') ||
    lower.includes('challenge-platform') ||
    lower.includes('just a moment') ||
    lower.includes('checking your browser')
  );
};

/* =========================================================
   Eponer's HLS headers
========================================================= */

const getMediaHeaders = () => ({
  accept: '*/*',
  'accept-language': 'en-US,en;q=0.9',
  referer: `${BASE_URL}/`,
  origin: BASE_URL,
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
});

/* =========================================================
   PROVIDER
========================================================= */

class EpornerProvider extends Provider {

  constructor() {
    super(BASE_URL, 'eporner', 60);
  }

  static create() {
    return new EpornerProvider();
  }

  /* =======================================================
     INITIAL CATALOG
  ======================================================= */

  getInitialUrl() {
    return DEFAULT_CATALOG;
  }

  /* =======================================================
     SEARCH
  ======================================================= */

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  /* =======================================================
     GENRE
     
     Eporner does not need a separate genre implementation
     here. Keep genre searches compatible with the existing
     addon.
  ======================================================= */

  handleGenre({ extra }) {
    const genre = extra?.genre;

    if (!genre) {
      return DEFAULT_CATALOG;
    }

    return `${this.baseUrl}/search/${encodeURIComponent(genre)}/`;
  }

  /* =======================================================
     PAGINATION
  ======================================================= */

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);

    if (!page) {
      return url;
    }

    try {
      const u = new URL(url);

      /*
       * Eporner category pages use:
       *
       * /top-rated/
       * /top-rated/2/
       * /top-rated/3/
       *
       * Search pages use:
       *
       * /search/foo/
       * /search/foo/2/
       */

      let pathname = u.pathname.replace(/\/+$/, '');

      // Root should never become "//".
      if (!pathname) {
        pathname = '';
      }

      const finalPath =
        page > 0
          ? `${pathname}/${page}/`
          : `${pathname}/`;

      u.pathname = finalPath;

      return u.toString();

    } catch (error) {
      logger.warn(
        { error, url, skip },
        'Eporner pagination URL generation failed'
      );

      return url;
    }
  }

  /* =======================================================
     HTML FETCH
  ======================================================= */

  async fetchHtml(url) {

    const cached = cacheGet(
      htmlCache,
      url,
      HTML_TTL
    );

    if (cached) {
      logger.debug({ url }, 'Eporner HTML cache hit');
      return cached;
    }

    if (htmlInFlight.has(url)) {
      logger.debug({ url }, 'Eporner HTML request already in flight');
      return htmlInFlight.get(url);
    }

    const promise = (async () => {

      try {

        logger.info({ url }, 'Eporner fetching URL');

        const response = await fetch(url, {
          headers: {
            accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
            'cache-control': 'no-cache',
            pragma: 'no-cache',
            'upgrade-insecure-requests': '1',
            referer: `${BASE_URL}/`,
            origin: BASE_URL,
            'user-agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
          },
        });

        if (!response.ok) {

          logger.warn(
            {
              url,
              status: response.status,
              statusText: response.statusText,
            },
            'Eporner HTTP error'
          );

          return '';
        }

        const html = await response.text();

        if (isCloudflarePage(html)) {
          logger.warn(
            { url },
            'Eporner returned a challenge / Cloudflare page'
          );
        }

        cacheSet(
          htmlCache,
          url,
          html
        );

        return html;

      } catch (error) {

        logger.error(
          { error, url },
          'Eporner HTML fetch failed'
        );

        return '';

      } finally {

        htmlInFlight.delete(url);

      }

    })();

    htmlInFlight.set(url, promise);

    return promise;
  }

  /* =======================================================
     CATALOG METADATA
  ======================================================= */

  getCatalogMetas(html, currentUrl) {

    const metadataList = [];
    const seen = new Set();

    if (!html) {
      logger.warn(
        { currentUrl },
        'Eporner catalog returned empty HTML'
      );

      return metadataList;
    }

    const $ = load(html);

    /*
     * Current Eporner pages have used .mb / .mbimg /
     * .mbcontent structures, but we intentionally support
     * several selectors so a small HTML change doesn't
     * immediately break the provider.
     */

    const items = $(
      'div.mb, ' +
      'div.mbimg, ' +
      '.mbcontent, ' +
      'a[href*="/video-"]'
    );

    items.each((_, element) => {

      let $container = $(element);

      /*
       * If this selector matched an inner element, move up
       * to the actual video card where possible.
       */
      if (!$container.is('div.mb')) {
        const parent = $container.closest('div.mb');

        if (parent.length) {
          $container = parent;
        }
      }

      let $link = $container
        .find('a[href*="/video-"]')
        .first();

      /*
       * Fallback for direct anchor matches.
       */
      if (!$link.length && $container.is('a')) {
        $link = $container;
      }

      if (!$link.length) {
        return;
      }

      let href = $link.attr('href');

      if (!href) {
        return;
      }

      const videoPageUrl = normalizeUrl(
        href,
        this.baseUrl
      );

      if (!videoPageUrl) {
        return;
      }

      /*
       * Remove query / fragment from the ID so the same
       * video doesn't appear multiple times.
       */
      const cleanId = videoPageUrl
        .split('?')[0]
        .split('#')[0]
        .replace(/\/+$/, '');

      if (seen.has(cleanId)) {
        return;
      }

      seen.add(cleanId);

      /*
       * Find thumbnail.
       */
      const $img = $container
        .find('img')
        .first();

      let poster =
        $img.attr('data-src') ||
        $img.attr('data-original') ||
        $img.attr('data-lazy-src') ||
        $img.attr('data-thumb') ||
        $img.attr('src');

      poster = normalizeUrl(
        poster,
        this.baseUrl
      );

      /*
       * Eporner's actual thumbnails look like:
       *
       * https://static-eu-cdn.eporner.com/thumbs/static4/1/17/173/17349076/3_240.jpg
       *
       * Keep those URLs exactly as supplied. Do NOT try
       * to convert them to another CDN.
       */

      const title =
        $img.attr('alt') ||
        $link.attr('title') ||
        $container.find('.mbname').first().text() ||
        $container.find('.mbtitle').first().text() ||
        $container.find('.title').first().text() ||
        $link.text();

      const clean = cleanTitle(title);

      if (!clean) {
        return;
      }

      metadataList.push(
        new meta.MetaPreview(
          cleanId,
          Provider.TYPE,
          clean,
          poster,
          {
            videoPageUrl: cleanId,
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
      'Eporner catalog'
    );

    return metadataList;
  }

  /* =======================================================
     METADATA
  ======================================================= */

  async getMetadata(args) {

    logger.debug(
      { args },
      'Eporner getMetadata'
    );

    const { id } = args;

    const cached = cacheGet(
      metaCache,
      id,
      META_TTL
    );

    if (cached) {
      return cached;
    }

    const html = await this.fetchHtml(id);

    if (!html) {
      logger.warn(
        { id },
        'Eporner metadata page is empty'
      );

      return {};
    }

    const parsed = this.parseVideoPage({
      id,
      html,
    });

    if (parsed) {
      cacheSet(
        metaCache,
        id,
        parsed
      );
    }

    return parsed;
  }

  /* =======================================================
     VIDEO PAGE PARSER
  ======================================================= */

  parseVideoPage({ id, html }) {

    if (!html) {
      return {};
    }

    const $ = load(html);

    /*
     * Extract player hash.
     *
     * Support both single and double quoted values.
     */

    let hash = null;

    const hashMatch =
      html.match(
        /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/
      );

    if (hashMatch) {
      hash = hashMatch[1];
    }

    /*
     * Extract Eporner video ID.
     */

    let videoId = null;

    const videoIdMatch =
      html.match(
        /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/
      );

    if (videoIdMatch) {
      videoId = videoIdMatch[1];
    }

    /*
     * Fallback: extract video ID from URL.
     *
     * Example:
     * /video-7078676/foo/
     */

    if (!videoId) {

      const fallback =
        id.match(/\/video-([^/]+)(?:\/|$)/i);

      if (fallback) {
        videoId = fallback[1];
      }
    }

    /*
     * Metadata.
     */

    const title =
      getMetaContent(
        $,
        'meta[property="og:title"]'
      ) ||
      $('title').first().text() ||
      'Eporner Video';

    const description =
      getMetaContent(
        $,
        'meta[property="og:description"]'
      ) ||
      getMetaContent(
        $,
        'meta[name="description"]'
      ) ||
      '';

    const poster =
      getMetaContent(
        $,
        'meta[property="og:image"]'
      ) ||
      getMetaContent(
        $,
        'meta[name="twitter:image"]'
      );

    /*
     * Keywords.
     */

    const keywords =
      getMetaContent(
        $,
        'meta[name="keywords"]'
      );

    const genres = keywords
      ? keywords
          .split(',')
          .map(v => v.trim())
          .filter(Boolean)
      : [];

    /*
     * Tags.
     */

    const links = [];

    $('a[href*="/categories/"], a[href*="/tag/"]')
      .each((_, element) => {

        const href = $(element).attr('href');
        const text = cleanTitle(
          $(element).text()
        );

        if (!href || !text) {
          return;
        }

        links.push(
          new meta.MetaLink(
            text,
            'Genre',
            normalizeUrl(
              href,
              this.baseUrl
            )
          )
        );
      });

    /*
     * Save everything needed for the XHR stream request.
     */

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      cleanTitle(title),
      {
        description,
        poster,
        background: poster,
        posterShape: 'landscape',
        genres,
        links,
        extra: {
          hash,
          videoId,
        },
      }
    );
  }

  /* =======================================================
     HASH
  ======================================================= */

  hash(value) {

    if (!value || typeof value !== 'string') {
      return '';
    }

    /*
     * Eporner's player hash is normally 32 hex characters.
     *
     * Keep this defensive because a missing/changed hash
     * should not crash the provider.
     */

    if (value.length < 32) {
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
     PROCESS STREAMS
  ======================================================= */

  async processStreams({ id }) {

    const cached = cacheGet(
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

    let videoMeta;

    const metaCached = cacheGet(
      metaCache,
      id,
      META_TTL
    );

    if (metaCached) {
      videoMeta = metaCached;
    } else {

      const html = await this.fetchHtml(id);

      if (!html) {
        return {
          streams: [],
        };
      }

      videoMeta = this.parseVideoPage({
        id,
        html,
      });

      if (videoMeta) {
        cacheSet(
          metaCache,
          id,
          videoMeta
        );
      }
    }

    if (!videoMeta?.extra) {

      logger.warn(
        { id },
        'Eporner video metadata missing'
      );

      return {
        streams: [],
      };
    }

    const result = await this.getStreams(
      videoMeta
    );

    cacheSet(
      streamCache,
      id,
      result
    );

    return result;
  }

  /* =======================================================
     GET STREAM SOURCES
  ======================================================= */

  async getStreams(videoMeta) {

    const {
      hash,
      videoId,
    } = videoMeta.extra || {};

    if (!videoId) {

      logger.warn(
        { id: videoMeta.id },
        'Eporner video ID missing'
      );

      return {
        streams: [],
      };
    }

    if (!hash) {

      logger.warn(
        { id: videoMeta.id, videoId },
        'Eporner player hash missing'
      );

      return {
        streams: [],
      };
    }

    const hashed = this.hash(hash);

    if (!hashed) {
      return {
        streams: [],
      };
    }

    /*
     * This is the same XHR endpoint used by the website.
     *
     * It can return HLS, DASH, MP4, AV1 etc.
     */

    const xhrUrl =
      `${this.baseUrl}/xhr/video/${encodeURIComponent(videoId)}` +
      `?hash=${encodeURIComponent(hashed)}` +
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
      'Eporner requesting stream sources'
    );

    try {

      const response = await fetch(
        xhrUrl,
        {
          headers: {
            accept:
              'application/json,text/plain,*/*',
            'accept-language':
              'en-US,en;q=0.9',
            referer:
              videoMeta.id || `${this.baseUrl}/`,
            origin:
              this.baseUrl,
            'user-agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
          },
        }
      );

      if (!response.ok) {

        logger.warn(
          {
            status: response.status,
            videoId,
          },
          'Eporner stream XHR failed'
        );

        return {
          streams: [],
        };
      }

      const text = await response.text();

      let data;

      try {
        data = JSON.parse(text);
      } catch (error) {

        logger.warn(
          {
            videoId,
            preview: text.substring(0, 300),
          },
          'Eporner stream response was not JSON'
        );

        return {
          streams: [],
        };
      }

      if (!data?.sources) {

        logger.warn(
          { videoId },
          'Eporner returned no sources'
        );

        return {
          streams: [],
        };
      }

      return this.selectSources(
        data.sources
      );

    } catch (error) {

      logger.error(
        {
          error,
          videoId,
        },
        'Eporner getStreams failed'
      );

      return {
        streams: [],
      };
    }
  }

  /* =======================================================
     SELECT SOURCES
  ======================================================= */

  async selectSources(sources) {

    if (!sources) {
      return {
        streams: [],
      };
    }

    /*
     * -------------------------------------------------------
     * CASE 1: HLS
     * -------------------------------------------------------
     *
     * The current website can return a master playlist such
     * as:
     *
     * https://dash-...eporner.com/hls/v1/7078676-,240p-av1,
     * 360p-av1,...,2160p-av1,.mp4.urlset/master.m3u8?... 
     *
     * Do NOT return only this URL blindly.
     *
     * We parse the master playlist so Stremio receives the
     * actual quality variants.
     */

    const hlsUrl =
      sources?.hls?.auto?.src ||
      sources?.hls?.src ||
      sources?.hls?.url ||
      null;

    if (hlsUrl) {

      logger.info(
        { hlsUrl },
        'Eporner HLS source found'
      );

      return this.parseHlsMaster(
        hlsUrl
      );
    }

    /*
     * Some responses can contain HLS in another nested
     * structure. Search recursively as a fallback.
     */

    const nestedHls = this.findHlsUrl(
      sources
    );

    if (nestedHls) {

      logger.info(
        { hlsUrl: nestedHls },
        'Eporner nested HLS source found'
      );

      return this.parseHlsMaster(
        nestedHls
      );
    }

    /*
     * -------------------------------------------------------
     * CASE 2: MP4
     * -------------------------------------------------------
     */

    if (sources.mp4) {

      const streams = Object.values(
        sources.mp4
      )
        .filter(mp4 => mp4?.src)
        .map(mp4 => ({
          url: normalizeUrl(mp4.src),
          name:
            mp4.labelShort ||
            mp4.label ||
            'MP4',
          type: Provider.TYPE,
        }));

      return {
        streams,
      };
    }

    /*
     * -------------------------------------------------------
     * CASE 3: Direct source values
     * -------------------------------------------------------
     */

    const directStreams =
      this.extractDirectStreams(
        sources
      );

    if (directStreams.length) {
      return {
        streams: directStreams,
      };
    }

    logger.warn(
      'Eporner source response contained no usable streams'
    );

    return {
      streams: [],
    };
  }

  /* =======================================================
     RECURSIVE HLS SEARCH
  ======================================================= */

  findHlsUrl(value) {

    if (!value) {
      return null;
    }

    if (typeof value === 'string') {

      if (
        /^https?:\/\//i.test(value) &&
        /\.m3u8(?:\?|$)/i.test(value)
      ) {
        return value;
      }

      return null;
    }

    if (Array.isArray(value)) {

      for (const item of value) {

        const result =
          this.findHlsUrl(item);

        if (result) {
          return result;
        }
      }

      return null;
    }

    if (typeof value === 'object') {

      for (const item of Object.values(value)) {

        const result =
          this.findHlsUrl(item);

        if (result) {
          return result;
        }
      }
    }

    return null;
  }

  /* =======================================================
     PARSE HLS MASTER
  ======================================================= */

  async parseHlsMaster(masterUrl) {

    masterUrl = normalizeUrl(
      masterUrl
    );

    if (!masterUrl) {
      return {
        streams: [],
      };
    }

    logger.info(
      { masterUrl },
      'Eporner fetching HLS master playlist'
    );

    try {

      const response = await fetch(
        masterUrl,
        {
          headers: getMediaHeaders(),
        }
      );

      if (!response.ok) {

        logger.warn(
          {
            masterUrl,
            status: response.status,
          },
          'Eporner HLS master request failed'
        );

        /*
         * The master URL itself may still be playable by
         * Stremio even if our server-side fetch fails.
         */
        return {
          streams: [
            {
              url: masterUrl,
              name: 'HLS',
              type: Provider.TYPE,
              headers: getMediaHeaders(),
            },
          ],
        };
      }

      const text = await response.text();

      if (!text.includes('#EXTM3U')) {

        logger.warn(
          { masterUrl },
          'Eporner response is not an HLS playlist'
        );

        return {
          streams: [
            {
              url: masterUrl,
              name: 'HLS',
              type: Provider.TYPE,
              headers: getMediaHeaders(),
            },
          ],
        };
      }

      const lines = text
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean);

      const variants = [];

      for (
        let i = 0;
        i < lines.length;
        i++
      ) {

        const line = lines[i];

        if (
          !line.startsWith(
            '#EXT-X-STREAM-INF'
          )
        ) {
          continue;
        }

        /*
         * The URI normally follows immediately after
         * #EXT-X-STREAM-INF.
         */

        const nextLine =
          lines[i + 1];

        if (
          !nextLine ||
          nextLine.startsWith('#')
        ) {
          continue;
        }

        const resolutionMatch =
          line.match(
            /RESOLUTION=(\d+)x(\d+)/i
          );

        const bandwidthMatch =
          line.match(
            /BANDWIDTH=(\d+)/i
          );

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

        const streamUrl =
          normalizeUrl(
            nextLine,
            masterUrl
          );

        if (!streamUrl) {
          continue;
        }

        /*
         * Some Eporner manifests expose the resolution
         * in the URL/path rather than RESOLUTION.
         */

        const urlResolution =
          streamUrl.match(
            /(?:^|[,_/-])(\d{3,4})p(?:[-_,./]|$)/i
          );

        const urlHeight =
          urlResolution
            ? parseInt(
                urlResolution[1],
                10
              )
            : 0;

        const realHeight =
          height ||
          urlHeight ||
          this.extractQualityFromText(
            line
          );

        const quality =
          this.qualityName(
            realHeight,
            streamUrl
          );

        variants.push({
          url: streamUrl,
          name: quality,
          type: Provider.TYPE,
          quality,
          height: realHeight,
          bandwidth,
          headers: getMediaHeaders(),
        });
      }

      /*
       * Remove duplicates.
       */

      const unique = [];
      const seen = new Set();

      for (const stream of variants) {

        if (seen.has(stream.url)) {
          continue;
        }

        seen.add(stream.url);
        unique.push(stream);
      }

      /*
       * Highest resolution first.
       */

      unique.sort(
        (a, b) =>
          (b.height || 0) -
            (a.height || 0) ||
          (b.bandwidth || 0) -
            (a.bandwidth || 0)
      );

      /*
       * Remove internal fields before returning to Stremio.
       */

      const streams =
        unique.map(
          ({
            height,
            bandwidth,
            ...stream
          }) => stream
        );

      /*
       * If we couldn't extract variants, return the master
       * playlist itself. This is important because Eporner
       * can change its HLS manifest format.
       */

      if (!streams.length) {

        logger.warn(
          { masterUrl },
          'No HLS variants found; returning master'
        );

        return {
          streams: [
            {
              url: masterUrl,
              name: 'HLS Auto',
              type: Provider.TYPE,
              quality: 'auto',
              headers: getMediaHeaders(),
            },
          ],
        };
      }

      logger.info(
        {
          masterUrl,
          count: streams.length,
          qualities: streams.map(
            stream => stream.name
          ),
        },
        'Eporner HLS variants extracted'
      );

      return {
        streams,
      };

    } catch (error) {

      logger.error(
        {
          error,
          masterUrl,
        },
        'Eporner HLS parsing failed'
      );

      /*
       * Last-resort fallback: give Stremio the master
       * playlist rather than returning nothing.
       */

      return {
        streams: [
          {
            url: masterUrl,
            name: 'HLS Auto',
            type: Provider.TYPE,
            quality: 'auto',
            headers: getMediaHeaders(),
          },
        ],
      };
    }
  }

  /* =======================================================
     QUALITY HELPERS
  ======================================================= */

  extractQualityFromText(text = '') {

    const match =
      text.match(
        /(?:^|[^\d])(2160|1440|1080|720|576|540|480|360|240)p?(?:[^\d]|$)/i
      );

    return match
      ? parseInt(match[1], 10)
      : 0;
  }

  qualityName(height, url = '') {

    if (
      height >= 2160 ||
      /2160p|2160/i.test(url)
    ) {
      return '2160p';
    }

    if (
      height >= 1440 ||
      /1440p|1440/i.test(url)
    ) {
      return '1440p';
    }

    if (
      height >= 1080 ||
      /1080p|1080/i.test(url)
    ) {
      return '1080p';
    }

    if (
      height >= 720 ||
      /720p|720/i.test(url)
    ) {
      return '720p';
    }

    if (
      height >= 576 ||
      /576p|576/i.test(url)
    ) {
      return '576p';
    }

    if (
      height >= 540 ||
      /540p|540/i.test(url)
    ) {
      return '540p';
    }

    if (
      height >= 480 ||
      /480p|480/i.test(url)
    ) {
      return '480p';
    }

    if (
      height >= 360 ||
      /360p|360/i.test(url)
    ) {
      return '360p';
    }

    if (
      height >= 240 ||
      /240p|240/i.test(url)
    ) {
      return '240p';
    }

    return height
      ? `${height}p`
      : 'HLS';
  }

  /* =======================================================
     DIRECT SOURCE FALLBACK
  ======================================================= */

  extractDirectStreams(sources) {

    const streams = [];
    const seen = new Set();

    const walk = value => {

      if (!value) {
        return;
      }

      if (Array.isArray(value)) {

        for (const item of value) {
          walk(item);
        }

        return;
      }

      if (
        typeof value !== 'object'
      ) {
        return;
      }

      /*
       * Look for common source structures:
       *
       * { src, label }
       * { url, quality }
       */

      const sourceUrl =
        value.src ||
        value.url;

      if (
        typeof sourceUrl === 'string' &&
        /^https?:\/\//i.test(sourceUrl)
      ) {

        if (
          /\.(mp4|m3u8)(?:\?|$)/i.test(
            sourceUrl
          )
        ) {

          if (!seen.has(sourceUrl)) {

            seen.add(sourceUrl);

            const label =
              value.labelShort ||
              value.label ||
              value.quality ||
              this.qualityName(
                0,
                sourceUrl
              );

            streams.push({
              url: sourceUrl,
              name: label,
              type: Provider.TYPE,
              headers: getMediaHeaders(),
            });
          }
        }
      }

      for (
        const child of Object.values(value)
      ) {
        if (
          child &&
          typeof child === 'object'
        ) {
          walk(child);
        }
      }
    };

    walk(sources);

    return streams;
  }
}

/* =========================================================
   EXPORT
========================================================= */

module.exports = EpornerProvider.create;