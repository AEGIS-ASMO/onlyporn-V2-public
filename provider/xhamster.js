const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { chromium } = require('playwright');

const metaCache = new Map();
const META_TTL = 1000 * 60 * 10;

const htmlCache = new Map();
const inFlight = new Map();
const HTML_TTL = 1000 * 60 * 5;

const catalogCache = new Map();
const CATALOG_TTL = 1000 * 60 * 3;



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

  this.browser = null;
  this.context = null;
  this.browserPage = null;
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

  if (id.includes('best')) return 'best';

  return ''; // trending = homepage
}

async initBrowser() {
  if (this.browserPage) return;

  this.browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox'
    ]
  });

  this.context = await this.browser.newContext({
    userAgent:
      'Mozilla/5.0 (Linux; Android 16; 2412DPC0AI) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36',

    viewport: {
      width: 412,
      height: 915
    },

    locale: 'en-US',

    extraHTTPHeaders: {
      'Accept-Language': 'en-US,en;q=0.9'
    }
  });

  this.browserPage = await this.context.newPage();

  // 🔥 IMPORTANT
  await this.browserPage.goto(this.baseUrl, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });

  // allow CF challenge to settle
  await this.browserPage.waitForTimeout(8000);

  logger.info('XHamster browser initialized');
}

  async fetchHtml(url) {
  if (inFlight.has(url)) {
    return inFlight.get(url);
  }

  const promise = (async () => {

    const cached = htmlCache.get(url);

    if (
      cached &&
      Date.now() - cached.time < HTML_TTL
    ) {
      return cached.data;
    }

    await this.initBrowser();

    try {

      await this.browserPage.goto(url, {
  waitUntil: 'domcontentloaded',
  timeout: 60000
});

// 🔥 VERY IMPORTANT
await this.browserPage.waitForTimeout(10000);

const retryHtml = await this.browserPage.content();

      // detect CF block
      if (
        html.includes('Just a moment') ||
        html.includes('cf-mitigated')
      ) {

        logger.warn('Cloudflare challenge detected');

        await this.page.waitForTimeout(10000);

        const retryHtml = await this.page.content();

        htmlCache.set(url, {
          data: retryHtml,
          time: Date.now()
        });

        return retryHtml;
      }

      htmlCache.set(url, {
        data: html,
        time: Date.now()
      });

      return html;

    } catch (err) {

      logger.error(err);

      return '';
    }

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

  if (!genre) return this.getInitialUrl(id);

  const slug = this.toSlug(genre);

  // 🔥 SPECIAL CASES
  if (slug === '4k') {
    return mode
      ? `${this.baseUrl}/4k/${mode}`
      : `${this.baseUrl}/4k`;
  }

  if (pathMappings[genre]) {
    return this.baseUrl + pathMappings[genre];
  }

  // ✅ Trending
  if (!mode) {
    return `${this.baseUrl}/categories/${slug}`;
  }

  // ✅ Best
  return `${this.baseUrl}/categories/${slug}/${mode}`;
}

  handlePagination(url, { extra: { skip } }) {
  const pageNum = super.page(skip);

  if (!pageNum || pageNum === '1') {
    return url.replace(/\/1\/?$/, '/');
  }

  const base = url.replace(/\/$/, '').replace(/\/\d+$/, '');

  return `${base}/${pageNum}/`;
}

  async fetchCatalog(baseUrl, genreName) {

    const cacheKey = `${baseUrl}-${genreName}`;
    const cached = catalogCache.get(cacheKey);

    if (cached && Date.now() - cached.time < CATALOG_TTL) {
      return cached.data;
    }

    const globalSeen = new Set();
    let allVideos = [];

    const base = baseUrl.replace(/\/$/, '');

    // 🔥 PAGE 1
    try {
      const html = await this.fetchHtml(base);
      const vids = this.getCatalogMetas(html, globalSeen);
      allVideos.push(...vids);
    } catch (e) {
      logger.debug('HTML fetch failed');
    }

    // 🔥 PAGE 2 ONLY (max)
    if (allVideos.length < this.limit) {
      try {
        const html = await this.fetchHtml(`${base}/2/`);
        const vids = this.getCatalogMetas(html, globalSeen);
        allVideos.push(...vids);
      } catch {}
    }

    // ⚡ OPTIONAL API BACKFILL (only if very low results)
    if (allVideos.length < 20 && genreName) {
      const slug = this.toSlug(genreName);

      try {
        const apiUrl = `https://xhamster.com/api/v4/videos?category=${slug}&size=60`;
        const res = await fetch(apiUrl);
        const json = await res.json();

        for (const v of json?.videos || []) {
  const url = v.url || v.pageURL;
  if (!url || !url.includes('/videos/')) continue;
  if (globalSeen.has(url)) continue;

  const titleLower = (v.title || '').toLowerCase();

  // 🚫 FILTER VR HERE TOO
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

  if (allVideos.length >= this.limit) break;
}
      } catch {}
    }

    const finalData = allVideos.slice(0, this.limit);

    catalogCache.set(cacheKey, {
      data: finalData,
      time: Date.now()
    });

    return finalData;
  }

  getCatalogMetas(html, seen = new Set()) {
    if (!html || html.length < 1000) return [];

    const metadataList = [];

    const match = html.match(/window\.initials\s*=\s*(\{.*?\});/s);

    if (match) {
      try {
        const json = JSON.parse(match[1]);
        const videos = [];
        const visited = new WeakSet();

        const extract = (obj, depth = 0) => {
          if (!obj || typeof obj !== 'object') return;
          if (depth > 6) return;
          if (visited.has(obj)) return;
          visited.add(obj);

          if (Array.isArray(obj)) {
            for (const i of obj) extract(i, depth + 1);
            return;
          }

          if (
  obj.pageURL &&
  obj.title &&
  (obj.imageURL || obj.thumbURL)
) {
  if (!obj.pageURL.includes('/videos/')) return;

  // 🚫 FILTER OUT VR
  const title = obj.title.toLowerCase();

// 🚫 safer VR detection
if (obj.isVR === true) return;
if (/\bvr\b/.test(title)) return;
if (title.includes('virtual reality')) return;

  // 🚫 OPTIONAL: filter vertical / weird formats
  if (obj.isVertical === true) return;

  videos.push(obj);
            if (videos.length >= this.limit * 2) return;
          }

          for (const k in obj) extract(obj[k], depth + 1);
        };

        extract(json);

        for (const v of videos) {
          if (seen.has(v.pageURL)) continue;

          let poster = v.thumbURL || v.imageURL;
          if (poster && !poster.startsWith('http')) {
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
        }

        // ✅ STOP if JSON worked
        if (metadataList.length) return metadataList;

      } catch {}
    }

    // 🔻 FALLBACK (only if JSON failed)
    const $ = load(html);

    $('.thumb-list__item, .video-thumb').each((_, el) => {
      const $a = $(el).find('a').first();

      let url = $a.attr('href');
      if (!url) return;
      if (!url.includes('/videos/')) return;

      if (!url.startsWith('http')) url = this.baseUrl + url;
      if (seen.has(url)) return;

      seen.add(url);

      const $img = $a.find('img').first();

      let poster =
        $img.attr('data-src') ||
        $img.attr('src');

      if (poster && !poster.startsWith('http')) {
        poster = this.baseUrl + poster;
      }

      const titleRaw = $img.attr('alt') || $a.attr('title') || '';
const titleLower = titleRaw.toLowerCase();

if (!titleRaw) return;

// filter using lowercase
if (/\bvr\b/.test(titleLower) || titleLower.includes('virtual reality')) return;

// ✅ keep original title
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

    return metadataList;
  }

  async getMetadata(args) {
    let { id } = args;
    if (!id.startsWith('http')) id = this.baseUrl + id;

    const cached = metaCache.get(id);
    if (cached && Date.now() - cached.time < META_TTL) return cached.data;

    const html = await this.fetchHtml(id);
    const data = this.parseVideoPage({ id, html });

    metaCache.set(id, { data, time: Date.now() });
    return data;
  }

  parseVideoPage({ id, html }) {
    const match =
      html.match(/window\.initials\s*=\s*(\{.*?\});/) ||
      html.match(/window\.initials\s*=\s*JSON\.parse\("(.+?)"\)/);

    if (!match) return {};

    let json;
    try {
      if (match[1].startsWith('{')) {
        json = JSON.parse(match[1]);
      } else {
        const decoded = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        json = JSON.parse(decoded);
      }
    } catch {
      return {};
    }

    const title = json?.videoEntity?.title || json?.videoModel?.title;
    const description = json?.videoModel?.description || title;
    const poster = json?.videoModel?.thumbURL;

    let streamUrl =
      json?.xplayerSettings?.sources?.hls?.h264?.url ||
      json?.xplayerSettings?.sources?.mp4?.high?.url;

    if (streamUrl && !streamUrl.startsWith('http')) streamUrl = null;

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

  async destroy() {
    try {
      await this.browser?.close();
    } catch {}
  }
}

module.exports = XhamsterProvider.create;