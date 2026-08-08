require('dotenv').config();

const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/*
===========================================================
EPORNER CATEGORY MAPPINGS
===========================================================
*/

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

/*
===========================================================
SORT MAPPINGS

Most Recent = no SORT suffix.
===========================================================
*/

const sortByMappings = {
  'Most Recent': '',
  'Weekly Top': 'SORT-top-weekly',
  'Monthly Top': 'SORT-top-monthly',
  'Most Viewed': 'SORT-most-viewed',
  'Top Rated': 'SORT-top-rated',
  'Longest': 'SORT-longest',
};

/*
===========================================================
CACHE

HTML can safely be cached briefly.

DO NOT aggressively cache signed HLS URLs because Eporner
generates URLs containing hash/expires/ip parameters.
===========================================================
*/

const htmlCache = new Map();
const pendingRequests = new Map();

const HTML_TTL = 1000 * 10; // 10 seconds
const MAX_CACHE = 300;

/*
===========================================================
HELPERS
===========================================================
*/

function normalizeUrl(url, baseUrl) {
  if (!url) return null;

  if (typeof url !== 'string') {
    return null;
  }

  url = url
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/\\u0026/g, '&')
    .trim();

  if (url.startsWith('//')) {
    return 'https:' + url;
  }

  try {
    return new URL(url, baseUrl).href;
  } catch {
    return url;
  }
}

function cleanText(value) {
  if (!value) return '';

  return value
    .replace(/\s+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function extractVideoId(url) {
  if (!url) return null;

  const match = url.match(/\/video-([^/]+)\//i);

  return match ? match[1] : null;
}

function isVideoUrl(url) {
  return !!(
    url &&
    /\/video-[^/]+(?:\/|$)/i.test(url)
  );
}

/*
===========================================================
PROVIDER
===========================================================
*/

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

  /*
  ===========================================================
  DEFAULT CATALOG
  ===========================================================
  */

  getInitialUrl() {
    return `${this.baseUrl}/cat/all/`;
  }

  /*
  ===========================================================
  SEARCH
  ===========================================================
  */

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  /*
  ===========================================================
  GENRE

  Examples:

  4k porn (Most Recent)
  /cat/4k-porn/

  4k porn (Top Rated)
  /cat/4k-porn/SORT-top-rated/

  hd 1080p (Weekly Top)
  /cat/hd-sex/SORT-top-weekly/

  ===========================================================
  */

  handleGenre({ extra = {} }) {

    const rawGenre = cleanText(extra.genre || '');

    if (!rawGenre) {
      return `${this.baseUrl}/cat/all/`;
    }

    /*
    Extract:

    "4k porn (Top Rated)"

    into:

    genre = "4k porn"
    sort = "Top Rated"
    */

    let genreName = rawGenre;
    let sortName = 'Most Recent';

    const match = rawGenre.match(
      /^(.*?)\s*\((.*?)\)\s*$/i
    );

    if (match) {
      genreName = cleanText(match[1]);
      sortName = cleanText(match[2]);
    }

    const genreKey = genreName.toLowerCase();

    const categorySlug =
      genrePathMappings[genreKey];

    /*
    If the selected genre isn't mapped, fall back
    safely to /cat/all/.
    */

    if (!categorySlug) {

      logger.warn(
        {
          genre: rawGenre,
          genreKey,
        },
        'Eporner unknown genre'
      );

      return `${this.baseUrl}/cat/all/`;
    }

    let url =
      `${this.baseUrl}/cat/${categorySlug}/`;

    const sortSlug =
      sortByMappings[sortName] ?? '';

    if (sortSlug) {
      url += `${sortSlug}/`;
    }

    logger.info(
      {
        genre: genreName,
        sort: sortName,
        url,
      },
      'Eporner genre URL'
    );

    return url;
  }

  /*
  ===========================================================
  PAGINATION

  Page 1 is the URL without /1/.

  Example:

  /cat/4k-porn/
  /cat/4k-porn/2/
  /cat/4k-porn/3/

  /cat/4k-porn/SORT-top-rated/
  /cat/4k-porn/SORT-top-rated/2/
  ===========================================================
  */

  handlePagination(url, { extra: { skip } }) {

    const page = this.page(skip);

    if (!page) {
      return url;
    }

    const clean = url.replace(/\/+$/, '');

    /*
    Avoid accidentally creating:

    /2/2/
    */

    if (/\/\d+$/.test(clean)) {
      return `${clean.replace(/\/\d+$/, '')}/${page}/`;
    }

    return `${clean}/${page}/`;
  }

  /*
  ===========================================================
  EPORNER-SPECIFIC FETCHER

  The base Provider works for many sites, but Eporner is
  better handled with browser-like headers.

  Cookie handling is already provided by the global axios
  cookie jar in Provider.
  ===========================================================
  */

  async fetchHtml(url) {

    const cached = htmlCache.get(url);

    if (
      cached &&
      Date.now() - cached.time < HTML_TTL
    ) {
      logger.debug(
        { url },
        'Eporner HTML cache hit'
      );

      return cached.data;
    }

    if (pendingRequests.has(url)) {
      return pendingRequests.get(url);
    }

    logger.info(
      { url },
      'Eporner fetching URL'
    );

    const request = (async () => {

      try {

        /*
        We intentionally use super.fetchHtml() so we keep
        the existing axios cookie jar from Provider.
        */

        const html = await super.fetchHtml(url);

        logger.debug(
          {
            url,
            length:
              typeof html === 'string'
                ? html.length
                : 0,
          },
          'Eporner response received'
        );

        if (
          typeof html === 'string' &&
          html.length
        ) {

          htmlCache.set(url, {
            data: html,
            time: Date.now(),
          });

          if (htmlCache.size > MAX_CACHE) {
            const first =
              htmlCache.keys().next().value;

            htmlCache.delete(first);
          }
        }

        return html || '';

      } catch (error) {

        logger.error(
          {
            url,
            error:
              error?.message || error,
          },
          'Eporner fetch failed'
        );

        return '';

      } finally {

        pendingRequests.delete(url);
      }

    })();

    pendingRequests.set(url, request);

    return request;
  }

  /*
  ===========================================================
  CATALOG PARSER

  IMPORTANT:

  The old parser depended on:

  div.mb
    -> .mbimg
    -> .mbcontent
    -> img

  That is almost certainly why metasSize became 0.

  Instead, we identify actual Eporner video links:

  /video-XXXXXXXX/slug/

  and then locate the closest useful image/title.
  ===========================================================
  */

  getCatalogMetas(html, currentUrl) {

    const metadataList = [];
    const seen = new Set();

    if (
      !html ||
      typeof html !== 'string'
    ) {

      logger.warn(
        {
          currentUrl,
        },
        'Eporner catalog HTML empty'
      );

      return metadataList;
    }

    const $ = load(html);

    /*
    ---------------------------------------------------------
    METHOD 1
    Actual video links
    ---------------------------------------------------------
    */

    $('a[href*="/video-"]').each((index, element) => {

      const $a = $(element);

      let href =
        $a.attr('href');

      if (!href) {
        return;
      }

      href = normalizeUrl(
        href,
        this.baseUrl
      );

      if (!isVideoUrl(href)) {
        return;
      }

      /*
      Remove query/hash so Stremio receives a stable ID.
      */

      href = href
        .split('#')[0]
        .split('?')[0];

      if (seen.has(href)) {
        return;
      }

      seen.add(href);

      /*
      -------------------------------------------------------
      Find image

      Try the link itself first, then nearby containers.
      -------------------------------------------------------
      */

      let $img =
        $a.find('img').first();

      if (!$img.length) {

        $img =
          $a.closest(
            'div, article, li'
          ).find('img').first();

      }

      /*
      -------------------------------------------------------
      Thumbnail attributes
      -------------------------------------------------------
      */

      let poster = null;

      if ($img.length) {

        const attributes = [
          'data-src',
          'data-original',
          'data-lazy-src',
          'data-lazy',
          'data-image',
          'data-thumb',
          'data-thumbnail',
          'src',
        ];

        for (const attr of attributes) {

          const value =
            $img.attr(attr);

          if (value) {
            poster = value;
            break;
          }
        }
      }

      poster = normalizeUrl(
        poster,
        this.baseUrl
      );

      /*
      -------------------------------------------------------
      Title

      Try several places because the HTML layout can change.
      -------------------------------------------------------
      */

      let title = '';

      if ($img.length) {
        title =
          $img.attr('alt') || '';
      }

      if (!title) {
        title =
          $a.attr('title') || '';
      }

      if (!title) {

        title =
          $a.find(
            '.title, .name, .video-title'
          ).first().text();
      }

      if (!title) {

        title =
          $a.text();
      }

      if (!title) {

        title =
          $a.closest(
            'div, article, li'
          )
          .find(
            '.title, .name, .video-title'
          )
          .first()
          .text();
      }

      title = cleanText(title);

      /*
      -------------------------------------------------------
      Last-resort title
      -------------------------------------------------------
      */

      if (!title) {
        title = 'Eporner Video';
      }

      /*
      -------------------------------------------------------
      Poster fallback

      If Eporner exposes no image in the anchor itself,
      search the nearest container for any image.
      -------------------------------------------------------
      */

      if (!poster) {

        const containerImage =
          $a.closest(
            'div, article, li'
          )
          .find('img')
          .first();

        if (containerImage.length) {

          const possible =
            containerImage.attr('src') ||
            containerImage.attr('data-src') ||
            containerImage.attr('data-original');

          poster = normalizeUrl(
            possible,
            this.baseUrl
          );
        }
      }

      /*
      -------------------------------------------------------
      Create metadata
      -------------------------------------------------------
      */

      metadataList.push(
        new meta.MetaPreview(
          href,
          Provider.TYPE,
          title,
          poster,
          {
            videoPageUrl: href,
            posterShape: 'landscape',
          }
        )
      );

    });

    /*
    ---------------------------------------------------------
    Diagnostic logging
    ---------------------------------------------------------
    */

    logger.info(
      {
        currentUrl,
        metasSize: metadataList.length,
        videoLinksFound:
          $('a[href*="/video-"]').length,
        imagesFound:
          $('img').length,
        htmlLength:
          html.length,
      },
      'Eporner catalog parsed'
    );

    /*
    ---------------------------------------------------------
    If nothing was found, log useful diagnostics.
    ---------------------------------------------------------
    */

    if (!metadataList.length) {

      logger.warn(
        {
          currentUrl,

          /*
          These are intentionally small snippets so logs
          don't become enormous.
          */

          title:
            $('title').text(),

          bodyLength:
            $('body').text().length,

          videoHrefSamples:
            $('a[href*="/video-"]')
              .slice(0, 10)
              .map((i, el) =>
                $(el).attr('href')
              )
              .get(),

          imageSamples:
            $('img')
              .slice(0, 5)
              .map((i, el) =>
                $(el).attr('src') ||
                $(el).attr('data-src')
              )
              .get(),
        },
        'Eporner NO CATALOG METADATA FOUND'
      );
    }

    return metadataList;
  }

  /*
  ===========================================================
  METADATA
  ===========================================================
  */

  async getMetadata(args) {

    logger.info(
      { args },
      'Eporner getMetadata'
    );

    const { id } = args;

    const html =
      await this.fetchHtml(id);

    if (!html) {

      logger.warn(
        { id },
        'Eporner video page returned empty HTML'
      );

      return {};
    }

    return this.parseVideoPage({
      id,
      html,
    });
  }

  /*
  ===========================================================
  PARSE VIDEO PAGE
  ===========================================================
  */

  parseVideoPage({ id, html }) {

    if (!html) {
      return {};
    }

    const $ = load(html);

    /*
    ---------------------------------------------------------
    META TAGS
    ---------------------------------------------------------
    */

    const metaMap = {};

    $('meta').each((_, element) => {

      const name =
        $(element).attr('name') ||
        $(element).attr('property');

      const content =
        $(element).attr('content');

      if (name && content) {
        metaMap[name] = content;
      }
    });

    /*
    ---------------------------------------------------------
    TITLE
    ---------------------------------------------------------
    */

    const title =
      cleanText(
        metaMap['og:title'] ||
        metaMap['twitter:title'] ||
        $('title').text() ||
        'Eporner Video'
      );

    /*
    ---------------------------------------------------------
    DESCRIPTION
    ---------------------------------------------------------
    */

    const description =
      cleanText(
        metaMap['og:description'] ||
        metaMap['description'] ||
        ''
      );

    /*
    ---------------------------------------------------------
    POSTER
    ---------------------------------------------------------
    */

    const poster =
      normalizeUrl(
        metaMap['og:image'] ||
        metaMap['twitter:image'],
        this.baseUrl
      );

    /*
    ---------------------------------------------------------
    VIDEO ID

    Primary source: URL

    Example:

    /video-CS2wgwLVeBo/slug/

    -> CS2wgwLVeBo
    ---------------------------------------------------------
    */

    let videoId =
      extractVideoId(id);

    /*
    ---------------------------------------------------------
    Legacy/current JS extraction

    Keep this because some pages may still expose it.
    ---------------------------------------------------------
    */

    const videoIdPatterns = [

      /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/i,

      /videoId\s*[:=]\s*['"]([^'"]+)['"]/i,

      /video_id\s*[:=]\s*['"]([^'"]+)['"]/i,

      /vid\s*[:=]\s*['"]([^'"]+)['"]/i,
    ];

    if (!videoId) {

      for (const regex of videoIdPatterns) {

        const match =
          html.match(regex);

        if (match?.[1]) {

          videoId =
            match[1];

          break;
        }
      }
    }

    /*
    ---------------------------------------------------------
    HASH

    Keep support for the old API because it may still be
    useful for some videos.
    ---------------------------------------------------------
    */

    let hash = null;

    const hashPatterns = [

      /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/i,

      /videoHash\s*[:=]\s*['"]([^'"]+)['"]/i,

      /hash\s*[:=]\s*['"]([A-Za-z0-9_-]{16,})['"]/i,
    ];

    for (const regex of hashPatterns) {

      const match =
        html.match(regex);

      if (match?.[1]) {

        hash =
          match[1];

        break;
      }
    }

    /*
    ---------------------------------------------------------
    KEYWORDS / GENRES
    ---------------------------------------------------------
    */

    const keywords =
      metaMap['keywords'] ||
      metaMap['video:tag'] ||
      '';

    const genres =
      keywords
        ? keywords
            .split(',')
            .map(cleanText)
            .filter(Boolean)
        : [];

    /*
    ---------------------------------------------------------
    LINKS
    ---------------------------------------------------------
    */

    const links = [];

    /*
    Eporner pages may expose tags through anchors.
    */

    $('a[href*="/cat/"]').each((_, element) => {

      const $a = $(element);

      const text =
        cleanText($a.text());

      const href =
        $a.attr('href');

      if (!text || !href) {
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
    ---------------------------------------------------------
    RESPONSE
    ---------------------------------------------------------
    */

    const response =
      new meta.MetaResponse(
        id,
        Provider.TYPE,
        title,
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

    logger.info(
      {
        id,
        videoId,
        hasHash: !!hash,
        title,
        hasPoster: !!poster,
        genresCount: genres.length,
      },
      'Eporner metadata extracted'
    );

    return response;
  }

  /*
  ===========================================================
  LEGACY HASH CONVERSION
  ===========================================================
  */

  hash(a) {

    if (!a || typeof a !== 'string') {
      return '';
    }

    if (a.length < 32) {
      return '';
    }

    try {

      return (
        parseInt(
          a.substring(0, 8),
          16
        ).toString(36) +

        parseInt(
          a.substring(8, 16),
          16
        ).toString(36) +

        parseInt(
          a.substring(16, 24),
          16
        ).toString(36) +

        parseInt(
          a.substring(24, 32),
          16
        ).toString(36)
      );

    } catch {
      return '';
    }
  }

  /*
  ===========================================================
  STREAM PROCESSING
  ===========================================================
  */

  async processStreams({ id }) {

    logger.info(
      { id },
      'Eporner processStreams'
    );

    /*
    First obtain the video page.
    */

    const html =
      await this.fetchHtml(id);

    if (!html) {
      return { streams: [] };
    }

    /*
    ---------------------------------------------------------
    1. Look directly for a signed HLS master URL.

    Eporner currently produces URLs similar to:

    https://dash-s1-c50-fr-cdn.eporner.com/hls/v1/
    17655393-,240p-av1,...,2160p-av1,.mp4.urlset/
    master.m3u8?hash=...&expires=...&ip=...
    ---------------------------------------------------------
    */

    const masterPatterns = [

      /https?:\/\/[^"'\\\s<>]+\/master\.m3u8(?:\?[^"'\\\s<>]*)?/i,

      /https?:\/\/[^"'\\\s<>]+\.m3u8(?:\?[^"'\\\s<>]*)?/i,
    ];

    let masterUrl = null;

    for (const regex of masterPatterns) {

      const match =
        html.match(regex);

      if (match?.[0]) {

        masterUrl =
          this.cleanStreamUrl(
            match[0]
          );

        break;
      }
    }

    /*
    ---------------------------------------------------------
    2. If the video page does not contain the URL, use the
       Eporner XHR endpoint when the old hash is available.
    ---------------------------------------------------------
    */

    if (!masterUrl) {

      const parsed =
        this.parseVideoPage({
          id,
          html,
        });

      if (
        parsed?.extra?.videoId &&
        parsed?.extra?.hash
      ) {

        const videoId =
          parsed.extra.videoId;

        const convertedHash =
          this.hash(
            parsed.extra.hash
          );

        if (convertedHash) {

          const xhrUrl =
            `${this.baseUrl}/xhr/video/` +
            `${encodeURIComponent(videoId)}` +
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
              xhrUrl,
            },
            'Eporner legacy stream XHR'
          );

          const response =
            await this.fetchJson(xhrUrl);

          if (response?.sources) {

            return this.selectSources(
              response.sources
            );
          }
        }
      }
    }

    /*
    ---------------------------------------------------------
    3. Current signed master URL
    ---------------------------------------------------------
    */

    if (masterUrl) {

      logger.info(
        {
          masterUrl,
        },
        'Eporner HLS master found'
      );

      return this.getStreams({
        videoPageUrl: masterUrl,
      });
    }

    /*
    ---------------------------------------------------------
    4. Direct MP4 fallback
    ---------------------------------------------------------
    */

    const mp4Match =
      html.match(
        /https?:\/\/[^"'\\\s<>]+\.mp4(?:\?[^"'\\\s<>]*)?/i
      );

    if (mp4Match?.[0]) {

      return {
        streams: [{
          type: Provider.TYPE,
          url: this.cleanStreamUrl(
            mp4Match[0]
          ),
          name: 'MP4',
        }],
      };
    }

    logger.warn(
      { id },
      'Eporner no playable source found'
    );

    return {
      streams: [],
    };
  }

  /*
  ===========================================================
  STREAM URL CLEANUP
  ===========================================================
  */

  cleanStreamUrl(url) {

    if (!url) {
      return url;
    }

    return url
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&')
      .replace(/\\u0026/g, '&')
      .replace(/^["']|["']$/g, '');
  }

  /*
  ===========================================================
  SOURCE API PARSER

  Supports the older Eporner /xhr/video response.
  ===========================================================
  */

  selectSources(sources) {

    if (!sources) {
      return { streams: [] };
    }

    /*
    ---------------------------------------------------------
    HLS
    ---------------------------------------------------------
    */

    if (sources.hls) {

      let hlsUrl = null;

      if (sources.hls.auto?.src) {
        hlsUrl =
          sources.hls.auto.src;
      }

      /*
      Some versions expose quality entries.
      */

      if (!hlsUrl) {

        for (
          const value of Object.values(
            sources.hls
          )
        ) {

          if (
            value?.src &&
            /\.m3u8/i.test(value.src)
          ) {

            hlsUrl =
              value.src;

            break;
          }
        }
      }

      if (hlsUrl) {

        return this.getStreams({
          videoPageUrl:
            this.cleanStreamUrl(
              hlsUrl
            ),
        });
      }
    }

    /*
    ---------------------------------------------------------
    MP4
    ---------------------------------------------------------
    */

    if (sources.mp4) {

      const streams =
        Object.values(
          sources.mp4
        )
        .filter(mp4 => mp4?.src)
        .map(mp4 => ({
          url:
            this.cleanStreamUrl(
              mp4.src
            ),

          name:
            mp4.labelShort ||
            mp4.label ||
            'MP4',

          type:
            Provider.TYPE,
        }));

      return {
        streams,
      };
    }

    return {
      streams: [],
    };
  }
}

module.exports = EpornerProvider.create;