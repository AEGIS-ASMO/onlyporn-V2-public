require('dotenv').config();
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const sortByMappings = {
  'Most Recent': '',
  'Weekly Top': 'SORT-top-weekly',
  'Monthly Top': 'SORT-top-monthly',
  'Most Viewed': 'SORT-most-viewed',
  'Top Rated': 'SORT-top-rated',
};

/*
 * =========================
 * EPORNER GENRE PATH MAPPING
 * =========================
 *
 * Explicit mappings are used where the catalog name does not
 * necessarily correspond directly to the Eporner URL slug.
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

class EpornerProvider extends Provider {
  constructor() {
    super('https://www.eporner.com', 'eporner', 60);
  }

  static create() {
    return new EpornerProvider();
  }

  /*
   * =========================
   * CATALOG URL
   * =========================
   *
   * Default catalog:
   * https://www.eporner.com/cat/all/
   */
  getInitialUrl(catalogId) {
    return `${this.baseUrl}/cat/all/`;
  }

  /*
   * =========================
   * SEARCH
   * =========================
   */
  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  /*
   * =========================
   * GENRE URL
   * =========================
   *
   * Examples:
   *
   * 4k Porn
   *   -> /cat/4k-porn/
   *
   * HD 1080p
   *   -> /cat/hd-sex/
   *
   * Asian Porn
   *   -> /cat/asian/
   *
   * Unknown genre:
   *   -> automatically converted to a slug
   */
  handleGenre({ extra: { genre } }) {
    if (!genre) {
      return `${this.baseUrl}/cat/all/`;
    }

    /*
     * Normalize the incoming genre name.
     *
     * This also handles:
     * "4k Porn (Most Recent)"
     * "4K Porn"
     * "4k-porn"
     */
    const normalizedGenre = genre
      .toString()
      .trim()
      .toLowerCase()
      .replace(/\s*\(.*?\)\s*/g, '')
      .trim();

    /*
     * First try the explicit mapping.
     */
    let slug = genrePathMappings[normalizedGenre];

    /*
     * If there is no explicit mapping, fall back to the
     * existing automatic slug generation.
     */
    if (!slug) {
      slug = normalizedGenre
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    }

    /*
     * Empty/invalid slug -> default catalog.
     */
    if (!slug) {
      return `${this.baseUrl}/cat/all/`;
    }

    return `${this.baseUrl}/cat/${slug}/`;
  }

  /*
   * =========================
   * PAGINATION
   * =========================
   *
   * Examples:
   *
   * /cat/all/
   * /cat/all/2/
   *
   * /cat/4k-porn/
   * /cat/4k-porn/2/
   */
  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);

    /*
     * No pagination for the first page.
     */
    if (!page || page === '1') {
      return '';
    }

    /*
     * Keep the existing catalog/genre URL and append
     * the page number.
     */
    const cleanUrl = url.replace(/\/+$/, '');

    return `${cleanUrl}/${page}/`;
  }

  /*
   * =========================
   * CATALOG METADATA
   * =========================
   */
  getCatalogMetas(html) {
  const metadataList = [];
  const $ = load(html);

  logger.info({
    htmlLength: html.length,
    title: $('title').text(),
    hasAgeVerification:
      /age verification/i.test(html),
    hasMb:
      $('div.mb').length,
    first500:
      html.substring(0, 500)
  }, 'Eporner catalog response');

  $('div.mb').each((_, element) => {
    const $e = $(element)
      .children('.mbimg')
      .first();

    const $a = $e
      .children('.mbcontent')
      .children()
      .first();

    const $img = $a
      .children('img')
      .first();

    const poster =
      $img.attr('data-src') ||
      $img.attr('src');

    const title = $img.attr('alt');
    const videoPageUrl = $a.attr('href');

    if (videoPageUrl) {
      metadataList.push(
        new meta.MetaPreview(
          this.baseUrl + videoPageUrl,
          'movie',
          title,
          poster,
          {
            videoPageUrl,
            posterShape: 'landscape'
          }
        )
      );
    }
  });

  logger.info({
    metasSize: metadataList.length
  }, 'Eporner catalog parsed');

  return metadataList;
}

  /*
   * =========================
   * VIDEO METADATA
   * =========================
   */
  async getMetadata(args) {
    logger.debug({ args }, 'getMetadata');

    const { id } = args;

    return this.fetchHtml(id)
      .then((html) =>
        this.parseVideoPage({
          id,
          html
        })
      );
  }

  parseVideoPage({ id, html }) {
    let regex =
      /EP.video.player.hash = '(.*)';/;

    let hash = html.match(regex);

    if (hash && hash[1]) {
      hash = hash[1];
    }

    const $ = load(html);

    const $metas = $('meta');

    let metaMap = {};

    $metas.each((i, e) => {
      const attribs = e.attribs;

      metaMap[
        attribs.name || attribs.property
      ] = attribs.content;
    });

    regex =
      /EP.video.player.vid = '(.*)';/;

    let videoId = html.match(regex);

    if (videoId && videoId[1]) {
      videoId = videoId[1];
    }

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      metaMap['og:title'],
      {
        description:
          metaMap['og:description'],

        poster:
          metaMap['og:image'],

        background:
          metaMap['og:image'],

        posterShape:
          'landscape',

        genres: [],
        links: [],

        extra: {
          hash,
          videoId
        }
      }
    );
  }

  /*
   * =========================
   * HASH
   * =========================
   */
  hash(a) {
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
  }

  /*
   * =========================
   * STREAMS
   * =========================
   */
  async processStreams({ id }) {
    return this.fetchHtml(id)
      .then((html) =>
        this.parseVideoPage({
          id,
          html
        })
      )
      .then((meta) =>
        this.getStreams(meta)
      );
  }

  getStreams(meta) {
    const {
      hash,
      videoId
    } = meta.extra;

    const getVideoId = (id) => {
      const i =
        id.indexOf('video-') + 6;

      const j =
        id.indexOf('/', i);

      return id.substring(i, j);
    };

    const resolvedVideoId =
      videoId ||
      getVideoId(meta.id);

    const url =
      `https://www.eporner.com/xhr/video/${resolvedVideoId}` +
      `?hash=${this.hash(hash)}` +
      `&domain=www.eporner.com` +
      `&pixelRatio=2` +
      `&playerWidth=0` +
      `&playerHeight=0` +
      `&fallback=false` +
      `&embed=false` +
      `&supportedFormats=hls,dash,h265,vp9,av1,mp4`;

    return this.fetchHtml(url)
      .then((res) => {
        const data =
          typeof res === 'string'
            ? JSON.parse(res)
            : res;

        return this.selectSources(
          data.sources
        );
      });
  }

  /*
   * =========================
   * SELECT SOURCES
   * =========================
   */
  selectSources(sources) {
    if (!sources) {
      return {
        streams: []
      };
    }

    /*
     * Prefer Eporner's generated HLS master.
     */
    if (sources.hls) {
      return super.getStreams({
        videoPageUrl:
          sources.hls.auto.src
      });
    }

    /*
     * Fallback to MP4 sources.
     */
    if (sources.mp4) {
      const streams =
        Object.values(sources.mp4)
          .map((mp4) => ({
            url: mp4.src,
            name: mp4.labelShort,
            type: Provider.TYPE
          }));

      return {
        streams
      };
    }

    return {
      streams: []
    };
  }
}

module.exports = EpornerProvider.create;