const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const metaCache = new Map();
const META_TTL = 1000 * 60 * 10;

const htmlCache = new Map();
const inFlight = new Map();
const HTML_TTL = 1000 * 60 * 5;

const catalogCache = new Map();
const CATALOG_TTL = 1000 * 60 * 3;

const delay = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(instance, url, retries = 3) {

  let lastErr;

  for (let i = 0; i < retries; i++) {

    try {

      return await instance(url);

    } catch (err) {

      lastErr = err;

      logger.warn({
        url,
        retry: i + 1,
        status: err?.response?.status,
        message: err?.message
      }, 'Fetch failed');

      const isRetryable =
        err?.response?.status === 429 ||
        err?.response?.status === 403 ||
        err?.message?.includes('Cloudflare') ||
        err?.message?.includes('timeout') ||
        err?.message?.includes('socket');

      if (!isRetryable) {
        throw err;
      }

      await delay(
        2500 +
        Math.random() * 4000 +
        (i * 2000)
      );
    }
  }

  throw lastErr || new Error('Max retries reached');
}

const pathMappings = {
  'Best (Daily)': '/best',
  'Best (Weekly)': '/best/weekly',
  'Best (Monthly)': '/best/monthly',
  'Best (2026)': '/best/year-2026',
  'Best (2025)': '/best/year-2025',
  'Best (2024)': '/best/year-2024',
  'Best (2023)': '/best/year-2023',
  'Best (2022)': '/best/year-2022',
};

class XhamsterProvider extends Provider {

  constructor() {

    super(
      'https://xhamster.com',
      'xhamster',
      40
    );

    this.lastRequestTime = 0;
  }

  static create() {
    return new XhamsterProvider();
  }

  toSlug(str) {

    return str
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/&/g, '')
      .replace(/[^a-z0-9-]/g, '');
  }

  getMode(catalogId = '') {

    const id = catalogId.toLowerCase();

    if (id.includes('best')) {
      return 'best';
    }

    return '';
  }

  async fetchHtml(url) {

    if (inFlight.has(url)) {

      logger.debug({ url }, 'Using in-flight request');

      return inFlight.get(url);
    }

    const promise = (async () => {

      const cached = htmlCache.get(url);

      if (
        cached &&
        Date.now() - cached.time < HTML_TTL
      ) {

        logger.debug({
          url,
          age: Date.now() - cached.time
        }, 'Using cached HTML');

        return cached.data;
      }

      const now = Date.now();

      const diff =
        now - this.lastRequestTime;

      if (diff < 2500) {

        await delay(
          2500 - diff +
          Math.random() * 1500
        );
      }

      this.lastRequestTime = Date.now();

      logger.info({ url }, 'Fetching HTML');

      const headers = {

        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',

        'Accept':
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',

        'Accept-Language':
          'en-US,en;q=0.9',

        'Accept-Encoding':
          'gzip, deflate, br',

        'Cache-Control':
          'max-age=0',

        'Pragma':
          'no-cache',

        'Upgrade-Insecure-Requests':
          '1',

        'sec-ch-ua':
          '"Chromium";v="137", "Google Chrome";v="137", "Not/A)Brand";v="24"',

        'sec-ch-ua-mobile':
          '?0',

        'sec-ch-ua-platform':
          '"Windows"',

        'Sec-Fetch-Dest':
          'document',

        'Sec-Fetch-Mode':
          'navigate',

        'Sec-Fetch-Site':
          'none',

        'Sec-Fetch-User':
          '?1',

        'Referer':
          'https://xhamster.com/',

        'Origin':
          'https://xhamster.com',

        'DNT':
          '1',

        'Priority':
          'u=0, i',

        'Cookie':
          [
            'x_content_preference_index=straight',
            'parental-control=yes',
            'xh_viewedTutorials=true'
          ].join('; ')
      };

      // warm session
      try {

        await super.fetchHtml(
          this.baseUrl,
          { headers }
        );

        await delay(
          1000 +
          Math.random() * 1500
        );

      } catch (e) {

        logger.debug({
          error: e.message
        }, 'Warm request failed');
      }

      const html = await fetchWithRetry(
        async (u) => {

          const result =
            await super.fetchHtml(
              u,
              { headers }
            );

          const blocked =
            !result ||
            result.length < 1000 ||
            result.includes('Just a moment') ||
            result.includes('cf-mitigated') ||
            result.includes('_cf_chl_opt') ||
            result.includes('challenge-platform') ||
            result.includes('Enable JavaScript and cookies') ||
            result.includes('cf-browser-verification') ||
            result.includes('/cdn-cgi/challenge-platform/');

          if (blocked) {

            logger.warn({
              url: u,
              htmlLength:
                result?.length || 0
            }, 'Cloudflare challenge detected');

            throw new Error(
              'Cloudflare blocked request'
            );
          }

          return result;
        },
        url,
        3
      );

      logger.info({
        url,
        htmlLength:
          html?.length || 0,
        hasInitials:
          html.includes(
            'window.initials'
          ),
        hasVideoThumbs:
          html.includes(
            'videoThumbProps'
          ),
        hasCloudflare:
          html.includes(
            'Just a moment'
          ),
        hasCaptcha:
          html.includes(
            'captcha'
          ),
        hasForbidden:
          html.includes(
            'Access denied'
          )
      }, 'HTML fetched');

      htmlCache.set(url, {
        data: html,
        time: Date.now()
      });

      return html;

    })();

    inFlight.set(url, promise);

    try {

      return await promise;

    } finally {

      inFlight.delete(url);
    }
  }

  getInitialUrl(catalogId) {

    const mode =
      this.getMode(catalogId);

    return mode
      ? `${this.baseUrl}/${mode}`
      : this.baseUrl;
  }

  handleSearch({
    extra: { search: keyword }
  }) {

    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  handleGenre({
    id,
    extra: { genre }
  }) {

    const mode =
      this.getMode(id);

    if (!genre) {
      return this.getInitialUrl(id);
    }

    const slug =
      this.toSlug(genre);

    if (slug === '4k') {

      return mode
        ? `${this.baseUrl}/4k/${mode}`
        : `${this.baseUrl}/4k`;
    }

    if (pathMappings[genre]) {
      return this.baseUrl +
        pathMappings[genre];
    }

    if (!mode) {

      return `${this.baseUrl}/categories/${slug}`;
    }

    return `${this.baseUrl}/categories/${slug}/${mode}`;
  }

  handlePagination(
    url,
    { extra: { skip } }
  ) {

    const page =
      this.page(skip);

    if (!page || page === '1') {

      return url.replace(
        /\/1\/?$/,
        '/'
      );
    }

    const base = url
      .replace(/\/$/, '')
      .replace(/\/\d+$/, '');

    return `${base}/${page}/`;
  }

  async fetchCatalog(
    baseUrl,
    genreName
  ) {

    logger.info({
      baseUrl,
      genreName
    }, 'Fetching catalog');

    const cacheKey =
      `${baseUrl}-${genreName}`;

    const cached =
      catalogCache.get(cacheKey);

    if (
      cached &&
      Date.now() - cached.time <
        CATALOG_TTL
    ) {

      logger.debug({
        cacheKey
      }, 'Using cached catalog');

      return cached.data;
    }

    const globalSeen =
      new Set();

    let allVideos = [];

    const base =
      baseUrl.replace(/\/$/, '');

    try {

      logger.info({
        url: base
      }, 'Fetching catalog page 1');

      const html =
        await this.fetchHtml(base);

      const vids =
        this.getCatalogMetas(
          html,
          globalSeen
        );

      logger.info({
        count: vids.length
      }, 'Page 1 parsed');

      allVideos.push(...vids);

    } catch (e) {

      logger.error({
        error: e.message
      }, 'Page 1 failed');
    }

    if (
      allVideos.length <
      this.limit
    ) {

      try {

        await delay(
          1500 +
          Math.random() * 2000
        );

        const page2 =
          `${base}/2/`;

        logger.info({
          url: page2
        }, 'Fetching catalog page 2');

        const html =
          await this.fetchHtml(page2);

        const vids =
          this.getCatalogMetas(
            html,
            globalSeen
          );

        logger.info({
          count: vids.length
        }, 'Page 2 parsed');

        allVideos.push(...vids);

      } catch (e) {

        logger.error({
          error: e.message
        }, 'Page 2 failed');
      }
    }

    // API backfill
    if (
      allVideos.length < 20 &&
      genreName
    ) {

      const slug =
        this.toSlug(genreName);

      try {

        const apiUrl =
          `https://xhamster.com/api/v4/videos?category=${slug}&size=60`;

        logger.info({
          apiUrl
        }, 'Using API backfill');

        const res = await fetch(apiUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
            'Referer':
              'https://xhamster.com/',
            'Origin':
              'https://xhamster.com'
          }
        });

        const json =
          await res.json();

        for (const v of json?.videos || []) {

          const url =
            v.url || v.pageURL;

          if (!url) continue;

          if (
            !url.includes('/videos/')
          ) continue;

          if (
            globalSeen.has(url)
          ) continue;

          const titleLower =
            (v.title || '')
              .toLowerCase();

          if (
            /\bvr\b/.test(
              titleLower
            )
          ) continue;

          if (
            titleLower.includes(
              'virtual reality'
            )
          ) continue;

          allVideos.push(
            new meta.MetaPreview(
              url,
              'movie',
              v.title,
              v.thumbURL ||
                v.thumb,
              {
                posterShape:
                  'landscape'
              }
            )
          );

          globalSeen.add(url);

          if (
            allVideos.length >=
            this.limit
          ) {
            break;
          }
        }

        logger.info({
          count:
            allVideos.length
        }, 'API backfill complete');

      } catch (e) {

        logger.error({
          error: e.message
        }, 'API backfill failed');
      }
    }

    const finalData =
      allVideos.slice(
        0,
        this.limit
      );

    logger.info({
      finalCount:
        finalData.length
    }, 'Catalog complete');

    catalogCache.set(
      cacheKey,
      {
        data: finalData,
        time: Date.now()
      }
    );

    return finalData;
  }

  getCatalogMetas(
    html,
    seen = new Set()
  ) {

    const blocked =
      !html ||
      html.length < 1000 ||
      html.includes(
        'Just a moment'
      ) ||
      html.includes(
        'cf-mitigated'
      ) ||
      html.includes(
        '_cf_chl_opt'
      ) ||
      html.includes(
        'Enable JavaScript and cookies'
      );

    if (blocked) {

      logger.warn({
        htmlLength:
          html?.length || 0
      }, 'Blocked HTML received');

      return [];
    }

    logger.info({
      htmlLength: html.length,
      hasInitials:
        html.includes(
          'window.initials'
        ),
      hasVideoThumbProps:
        html.includes(
          'videoThumbProps'
        )
    }, 'Parsing catalog HTML');

    const metadataList = [];

    try {

      const start =
        html.indexOf(
          'window.initials='
        );

      if (start === -1) {

        logger.warn(
          'window.initials not found'
        );

        return [];
      }

      const end =
        html.indexOf(
          '</script>',
          start
        );

      if (end === -1) {

        logger.warn(
          'initials script end not found'
        );

        return [];
      }

      const raw = html
        .slice(start, end)
        .replace(
          'window.initials=',
          ''
        )
        .trim();

      logger.info({
        rawLength:
          raw.length
      }, 'Extracted raw initials');

      const json =
        JSON.parse(raw);

      const videos =
        json?.layoutPage
          ?.videoListProps
          ?.videoThumbProps || [];

      logger.info({
        videosFound:
          videos.length
      }, 'Direct video extraction');

      for (const v of videos) {

        if (!v.pageURL) {
          continue;
        }

        if (
          seen.has(v.pageURL)
        ) {
          continue;
        }

        const title =
          (
            v.title || ''
          ).toLowerCase();

        if (
          v.isVR === true
        ) continue;

        if (
          /\bvr\b/.test(title)
        ) continue;

        if (
          title.includes(
            'virtual reality'
          )
        ) continue;

        let poster =
          v.thumbURL ||
          v.imageURL;

        if (
          poster &&
          !poster.startsWith(
            'http'
          )
        ) {

          poster =
            this.baseUrl +
            poster;
        }

        metadataList.push(
          new meta.MetaPreview(
            v.pageURL,
            'movie',
            v.title,
            poster,
            {
              posterShape:
                'landscape'
            }
          )
        );

        seen.add(v.pageURL);

        if (
          metadataList.length >=
          this.limit
        ) {
          break;
        }
      }

      logger.info({
        count:
          metadataList.length
      }, 'Catalog parse complete');

      if (
        metadataList.length
      ) {

        return metadataList;
      }

    } catch (e) {

      logger.error({
        error: e.message
      }, 'JSON parse failed');
    }

    logger.warn(
      'Falling back to Cheerio parser'
    );

    const $ = load(html);

    $('.thumb-list__item, .video-thumb')
      .each((_, el) => {

        const $a =
          $(el)
            .find('a')
            .first();

        let url =
          $a.attr('href');

        if (!url) return;

        if (
          !url.includes(
            '/videos/'
          )
        ) return;

        if (
          !url.startsWith(
            'http'
          )
        ) {

          url =
            this.baseUrl +
            url;
        }

        if (
          seen.has(url)
        ) return;

        seen.add(url);

        const $img =
          $a.find('img')
            .first();

        let poster =
          $img.attr(
            'data-src'
          ) ||
          $img.attr('src');

        if (
          poster &&
          !poster.startsWith(
            'http'
          )
        ) {

          poster =
            this.baseUrl +
            poster;
        }

        const titleRaw =
          $img.attr('alt') ||
          $a.attr('title') ||
          '';

        const titleLower =
          titleRaw.toLowerCase();

        if (!titleRaw) {
          return;
        }

        if (
          /\bvr\b/.test(
            titleLower
          )
        ) return;

        if (
          titleLower.includes(
            'virtual reality'
          )
        ) return;

        metadataList.push(
          new meta.MetaPreview(
            url,
            'movie',
            titleRaw,
            poster,
            {
              posterShape:
                'landscape'
            }
          )
        );
      });

    logger.info({
      count:
        metadataList.length
    }, 'Fallback parser complete');

    return metadataList;
  }

  async getMetadata(args) {

    let { id } = args;

    if (
      !id.startsWith('http')
    ) {

      id =
        this.baseUrl + id;
    }

    logger.info({
      id
    }, 'Fetching metadata');

    const cached =
      metaCache.get(id);

    if (
      cached &&
      Date.now() - cached.time <
        META_TTL
    ) {

      logger.debug({
        id
      }, 'Using cached metadata');

      return cached.data;
    }

    const html =
      await this.fetchHtml(id);

    const data =
      this.parseVideoPage({
        id,
        html
      });

    metaCache.set(id, {
      data,
      time: Date.now()
    });

    return data;
  }

  parseVideoPage({
    id,
    html
  }) {

    try {

      const blocked =
        !html ||
        html.includes(
          'Just a moment'
        ) ||
        html.includes(
          '_cf_chl_opt'
        );

      if (blocked) {

        logger.warn({
          id
        }, 'Blocked video page');

        return {};
      }

      const start =
        html.indexOf(
          'window.initials='
        );

      if (start === -1) {

        logger.warn({
          id
        }, 'window.initials missing');

        return {};
      }

      const end =
        html.indexOf(
          '</script>',
          start
        );

      if (end === -1) {

        logger.warn({
          id
        }, 'script end missing');

        return {};
      }

      const raw = html
        .slice(start, end)
        .replace(
          'window.initials=',
          ''
        )
        .trim();

      const json =
        JSON.parse(raw);

      const title =
        json?.videoEntity
          ?.title ||
        json?.videoModel
          ?.title;

      const description =
        json?.videoModel
          ?.description ||
        title;

      const poster =
        json?.videoModel
          ?.thumbURL;

      let streamUrl =
        json?.xplayerSettings
          ?.sources
          ?.hls
          ?.h264
          ?.url ||
        json?.xplayerSettings
          ?.sources
          ?.mp4
          ?.high
          ?.url;

      if (
        streamUrl &&
        !streamUrl.startsWith(
          'http'
        )
      ) {

        streamUrl = null;
      }

      logger.info({
        id,
        title,
        hasStream:
          !!streamUrl
      }, 'Metadata parsed');

      return new meta.MetaResponse(
        id,
        Provider.TYPE,
        title,
        {
          videoPageUrl:
            streamUrl,
          description,
          poster,
          background:
            poster,
          posterShape:
            'landscape',
          genres: []
        }
      );

    } catch (e) {

      logger.error({
        id,
        error: e.message
      }, 'Metadata parse failed');

      return {};
    }
  }

  transformStream(
    url,
    stream
  ) {

    return {
      ...stream,
      url,
      headers: {

        Referer:
          'https://xhamster.com/',

        Origin:
          'https://xhamster.com',

        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',

        'Accept':
          '*/*',

        'Accept-Language':
          'en-US,en;q=0.9',

        'Sec-Fetch-Dest':
          'video',

        'Sec-Fetch-Mode':
          'no-cors',

        'Sec-Fetch-Site':
          'cross-site',
      },
    };
  }
}

module.exports =
  XhamsterProvider.create;