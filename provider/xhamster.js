const axios = require('axios');
const { load } = require('cheerio');

const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const SCRAPER_API_KEY =
  process.env.SCRAPER_API_KEY;

if (!SCRAPER_API_KEY) {
  throw new Error(
    'Missing SCRAPER_API_KEY environment variable'
  );
}

const metaCache = new Map();
const htmlCache = new Map();
const catalogCache = new Map();
const inFlight = new Map();

const META_TTL = 1000 * 60 * 10;
const HTML_TTL = 1000 * 60 * 5;
const CATALOG_TTL = 1000 * 60 * 3;

const delay = (ms) =>
  new Promise(resolve => setTimeout(resolve, ms));

function cleanupCache(cache, ttl) {

  const now = Date.now();

  for (const [key, value] of cache.entries()) {

    if (now - value.time > ttl) {
      cache.delete(key);
    }
  }
}

setInterval(() => {

  cleanupCache(metaCache, META_TTL);
  cleanupCache(htmlCache, HTML_TTL);
  cleanupCache(catalogCache, CATALOG_TTL);

}, 1000 * 60 * 10);

async function fetchWithRetry(fn, url, retries = 4) {

  let lastError;

  for (let i = 0; i < retries; i++) {

    try {

      return await fn(url);

    } catch (err) {

      lastError = err;

      logger.warn({
        url,
        retry: i + 1,
        retries,
        status: err?.response?.status,
        message: err?.message
      }, 'Fetch failed');

      const backoff =
        Math.min(15000, 2000 * (i + 1));

      await delay(backoff);
    }
  }

  throw lastError;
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
    super('https://xhamster.com', 'xhamster', 40);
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

  isCloudflareBlocked(html = '') {

    if (!html) return true;

    const checks = [
      'Just a moment',
      'cf-mitigated',
      'Enable JavaScript and cookies',
      'challenge-platform',
      'Attention Required',
      '/cdn-cgi/challenge-platform/',
      'Access denied',
      'captcha'
    ];

    return checks.some(x =>
      html.includes(x)
    );
  }

  async fetchViaScraperAPI(url) {

    logger.info({
      url
    }, 'Fetching via ScraperAPI');

    const response = await axios.get(
      'https://api.scraperapi.com/',
      {
        params: {
          api_key: SCRAPER_API_KEY,
          url,
          render: 'true',
          premium: 'true',
          country_code: 'us',
          keep_headers: 'true',
          device_type: 'desktop'
        },

        timeout: 120000,

        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',

          'Accept-Language':
            'en-US,en;q=0.9'
        },

        maxRedirects: 10,

        validateStatus: (s) => s < 500
      }
    );

    const html = response.data || '';

    logger.info({
      url,
      status: response.status,
      htmlLength: html.length,
      hasInitials: html.includes('window.initials'),
      blocked: this.isCloudflareBlocked(html)
    }, 'ScraperAPI response');

    if (this.isCloudflareBlocked(html)) {

      throw new Error(
        'Cloudflare challenge still detected'
      );
    }

    if (html.length < 5000) {

      throw new Error(
        'HTML too small — likely blocked'
      );
    }

    return html;
  }

  async fetchHtml(url) {

    if (inFlight.has(url)) {

      logger.debug({
        url
      }, 'Using in-flight request');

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

      const html = await fetchWithRetry(
        (u) => this.fetchViaScraperAPI(u),
        url
      );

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

    const mode = this.getMode(catalogId);

    return mode
      ? `${this.baseUrl}/${mode}`
      : this.baseUrl;
  }

  handleSearch({ extra: { search: keyword } }) {

    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  handleGenre({ id, extra: { genre } }) {

    const mode = this.getMode(id);

    if (!genre) {
      return this.getInitialUrl(id);
    }

    const slug = this.toSlug(genre);

    if (slug === '4k') {

      return mode
        ? `${this.baseUrl}/4k/${mode}`
        : `${this.baseUrl}/4k`;
    }

    if (pathMappings[genre]) {
      return this.baseUrl + pathMappings[genre];
    }

    if (!mode) {
      return `${this.baseUrl}/categories/${slug}`;
    }

    return `${this.baseUrl}/categories/${slug}/${mode}`;
  }

  handlePagination(url, { extra: { skip } }) {

    const page = this.page(skip);

    if (!page || page === '1') {
      return url.replace(/\/1\/?$/, '/');
    }

    const base = url
      .replace(/\/$/, '')
      .replace(/\/\d+$/, '');

    return `${base}/${page}/`;
  }

  async fetchCatalog(baseUrl, genreName) {

    logger.info({
      baseUrl,
      genreName
    }, 'Fetching catalog');

    const cacheKey =
      `${baseUrl}-${genreName}`;

    const cached = catalogCache.get(cacheKey);

    if (
      cached &&
      Date.now() - cached.time < CATALOG_TTL
    ) {

      return cached.data;
    }

    const globalSeen = new Set();

    let allVideos = [];

    const base = baseUrl.replace(/\/$/, '');

    const pages = [
      base,
      `${base}/2/`
    ];

    for (const pageUrl of pages) {

      try {

        const html = await this.fetchHtml(pageUrl);

        const vids = this.getCatalogMetas(
          html,
          globalSeen
        );

        allVideos.push(...vids);

        logger.info({
          pageUrl,
          parsed: vids.length,
          total: allVideos.length
        }, 'Catalog page parsed');

        if (allVideos.length >= this.limit) {
          break;
        }

      } catch (e) {

        logger.error({
          pageUrl,
          error: e.message
        }, 'Catalog page failed');
      }
    }

    if (
      allVideos.length < 20 &&
      genreName
    ) {

      try {

        const slug = this.toSlug(genreName);

        const apiUrl =
          `https://xhamster.com/api/v4/videos?category=${slug}&size=60`;

        logger.info({
          apiUrl
        }, 'Using API fallback');

        const res = await axios.get(apiUrl, {
          timeout: 30000,
          headers: {
            'User-Agent':
              'Mozilla/5.0'
          }
        });

        const json = res.data;

        for (const v of json?.videos || []) {

          const url =
            v.url || v.pageURL;

          if (!url) continue;
          if (!url.includes('/videos/')) continue;
          if (globalSeen.has(url)) continue;

          const titleLower =
            (v.title || '').toLowerCase();

          if (/\bvr\b/.test(titleLower)) continue;
          if (titleLower.includes('virtual reality')) continue;

          allVideos.push(
            new meta.MetaPreview(
              url,
              'movie',
              v.title,
              v.thumbURL || v.thumb,
              {
                posterShape: 'landscape'
              }
            )
          );

          globalSeen.add(url);

          if (allVideos.length >= this.limit) {
            break;
          }
        }

      } catch (e) {

        logger.error({
          error: e.message
        }, 'API fallback failed');
      }
    }

    const finalData =
      allVideos.slice(0, this.limit);

    catalogCache.set(cacheKey, {
      data: finalData,
      time: Date.now()
    });

    logger.info({
      finalCount: finalData.length
    }, 'Catalog complete');

    return finalData;
  }

  getCatalogMetas(html, seen = new Set()) {

    if (!html || html.length < 1000) {

      logger.warn({
        htmlLength: html?.length || 0
      }, 'Invalid HTML');

      return [];
    }

    const metadataList = [];

    try {

      const start =
        html.indexOf('window.initials=');

      if (start !== -1) {

        const end =
          html.indexOf('</script>', start);

        if (end !== -1) {

          const raw = html
            .slice(start, end)
            .replace('window.initials=', '')
            .trim();

          const json = JSON.parse(raw);

          const videos =
            json?.layoutPage
              ?.videoListProps
              ?.videoThumbProps || [];

          for (const v of videos) {

            if (!v.pageURL) continue;
            if (seen.has(v.pageURL)) continue;

            const title =
              (v.title || '').toLowerCase();

            if (v.isVR === true) continue;
            if (/\bvr\b/.test(title)) continue;
            if (title.includes('virtual reality')) continue;

            let poster =
              v.thumbURL || v.imageURL;

            if (
              poster &&
              !poster.startsWith('http')
            ) {
              poster = this.baseUrl + poster;
            }

            metadataList.push(
              new meta.MetaPreview(
                v.pageURL,
                'movie',
                v.title,
                poster,
                {
                  posterShape: 'landscape'
                }
              )
            );

            seen.add(v.pageURL);

            if (
              metadataList.length >= this.limit
            ) {
              break;
            }
          }
        }
      }

      if (metadataList.length) {
        return metadataList;
      }

    } catch (e) {

      logger.error({
        error: e.message
      }, 'JSON parser failed');
    }

    const $ = load(html);

    $('.thumb-list__item, .video-thumb').each((_, el) => {

      const $a =
        $(el).find('a').first();

      let url = $a.attr('href');

      if (!url) return;
      if (!url.includes('/videos/')) return;

      if (!url.startsWith('http')) {
        url = this.baseUrl + url;
      }

      if (seen.has(url)) return;

      seen.add(url);

      const $img =
        $a.find('img').first();

      let poster =
        $img.attr('data-src') ||
        $img.attr('src');

      if (
        poster &&
        !poster.startsWith('http')
      ) {
        poster = this.baseUrl + poster;
      }

      const titleRaw =
        $img.attr('alt') ||
        $a.attr('title') ||
        '';

      const titleLower =
        titleRaw.toLowerCase();

      if (!titleRaw) return;

      if (/\bvr\b/.test(titleLower)) return;
      if (titleLower.includes('virtual reality')) return;

      metadataList.push(
        new meta.MetaPreview(
          url,
          'movie',
          titleRaw,
          poster,
          {
            posterShape: 'landscape'
          }
        )
      );
    });

    logger.info({
      count: metadataList.length
    }, 'Fallback parser complete');

    return metadataList;
  }

  async getMetadata(args) {

    let { id } = args;

    if (!id.startsWith('http')) {
      id = this.baseUrl + id;
    }

    const cached = metaCache.get(id);

    if (
      cached &&
      Date.now() - cached.time < META_TTL
    ) {

      return cached.data;
    }

    const html = await this.fetchHtml(id);

    const data = this.parseVideoPage({
      id,
      html
    });

    metaCache.set(id, {
      data,
      time: Date.now()
    });

    return data;
  }

  parseVideoPage({ id, html }) {

    try {

      const start =
        html.indexOf('window.initials=');

      if (start === -1) {

        logger.warn({
          id
        }, 'window.initials missing');

        return {};
      }

      const end =
        html.indexOf('</script>', start);

      const raw = html
        .slice(start, end)
        .replace('window.initials=', '')
        .trim();

      const json = JSON.parse(raw);

      const title =
        json?.videoEntity?.title ||
        json?.videoModel?.title;

      const description =
        json?.videoModel?.description ||
        title;

      const poster =
        json?.videoModel?.thumbURL;

      let streamUrl =
        json?.xplayerSettings?.sources?.hls?.h264?.url ||
        json?.xplayerSettings?.sources?.mp4?.high?.url;

      if (
        streamUrl &&
        !streamUrl.startsWith('http')
      ) {
        streamUrl = null;
      }

      return new meta.MetaResponse(
        id,
        Provider.TYPE,
        title,
        {
          videoPageUrl: streamUrl,
          description,
          poster,
          background: poster,
          posterShape: 'landscape',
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

  transformStream(url, stream) {

    return {
      ...stream,
      url,
      headers: {
        Referer: 'https://xhamster.com/',
        Origin: 'https://xhamster.com',
        'User-Agent': 'Mozilla/5.0',
      },
    };
  }
}

module.exports = XhamsterProvider.create;