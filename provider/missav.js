const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/* =========================
   🔥 AXIOS (ANTI-BOT FIX)
========================= */
const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');

const jar = new CookieJar();
const client = wrapper(axios.create({
  jar,
  timeout: 15000,
}));

/* =========================
   🔥 MIRRORS
========================= */
const MIRRORS = [
  'https://missav.ws',
  'https://missav.to',
  'https://missav123.com',
  'https://missav.live'
];

/* ========================= */
const CATEGORY_SLUGS = {
  'Uncensored leak': 'uncensored-leak',
  'Most viewed today': 'today-hot',
  'Weekly hot': 'weekly-hot',
  'Monthly hot': 'monthly-hot',
};

const STATIC_FALLBACK = {
  'uncensored-leak': '/dm628/en/uncensored-leak',
  'today-hot': '/dm291/en/today-hot',
  'weekly-hot': '/dm169/en/weekly-hot',
  'monthly-hot': '/dm263/en/monthly-hot',
};

const categoryCache = new Map();
const CATEGORY_TTL = 1000 * 60 * 30;

/* ========================= */

class MissavProvider extends Provider {

/* =========================
   🔥 BLOCK DETECTION
========================= */
isBlocked(html) {
  if (!html || html.length < 1500) return true;

  return (
    html.includes('Just a moment') ||
    html.includes('Checking your browser') ||
    html.includes('cf-browser-verification') ||
    html.includes('Cloudflare') ||
    html.includes('<title>Access denied') ||
    html.includes('captcha') ||
    html.includes('cf-chl') ||
html.includes('__cf_bm') ||
html.includes('challenge-platform')
  );
}

/* =========================
   🔥 RANDOM USER AGENT
========================= */
randomUA() {
  const agents = [
    // 🔥 mobile first (less protected)
    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Version/16 Mobile Safari/604.1',
    'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',

    // fallback desktop
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36'
  ];

  return agents[Math.floor(Math.random() * agents.length)];
}

  constructor() {
    super('', 'missav', 10);
    this.currentBase = MIRRORS[0];
  }

  static create() {
    return new MissavProvider();
  }

  /* =========================
     🔥 COOKIE WARMUP (CRITICAL)
  ========================= */
  async warmup(base) {
  try {
    await client.get(base, {
      headers: {
        'User-Agent': this.randomUA(),
        'Accept': 'text/html',
        'Accept-Language': 'en-US,en;q=0.9',
      }
    });
  } catch {}
}
/* =========================
   🔥 JSON FETCH (API)
========================= */
async fetchJSON(path) {
  for (const base of MIRRORS) {
    try {
      const res = await client.get(base + path, {
        headers: {
  'User-Agent': this.randomUA(),
  'Accept': 'application/json, text/plain, */*',
  'Referer': base + '/',
  'Origin': base,
  'X-Requested-With': 'XMLHttpRequest'
},
        validateStatus: () => true
      });

      if (res.status === 200 && res.data) {
        this.currentBase = base;
        return res.data;
      }

      logger.warn({ base }, 'MissAV API failed');

    } catch (err) {
      logger.warn({ base }, 'MissAV API error');
    }
  }

  throw new Error('All API mirrors failed');
}

  /* =========================
     🔥 AXIOS FETCH WITH FALLBACK (IMPROVED)
  ========================= */
  async fetchWithFallback(path = '') {
  for (const base of MIRRORS) {

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.warmup(base);
        await new Promise(r => setTimeout(r, 800 + Math.random() * 500));

        const url = path.startsWith('http') ? path : base + path;

        const res = await client.get(url, {
          headers: {
            'User-Agent': this.randomUA(),
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': base + '/',
            'Origin': base,
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
          },
          validateStatus: () => true
        });

        const html = res.data;

        // 🚫 BLOCKED / CLOUDFLARE
        if (res.status === 403 || this.isBlocked(html)) {
          logger.warn({ base, attempt }, 'MissAV blocked/challenge');
          continue;
        }

        // ✅ SIMPLE + RELIABLE VALIDATION
if (
  html &&
  html.length > 3000 &&
  (
    html.includes('<a href="/en/') ||
    html.includes('playlist.m3u8') ||
    html.includes('og:title')
  )
) {
  this.currentBase = base;
  return html;
}

        logger.warn({ base }, 'MissAV invalid structure');

      } catch (err) {
        logger.warn({ base, attempt }, 'MissAV mirror failed');
      }
    }
  }

  throw new Error('All MissAV mirrors failed');
}

  /* =========================
     URL HANDLING
  ========================= */
  async fetch(url) {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname + (parsed.search || '');
      return this.fetchWithFallback(path);
    } catch {
      return this.fetchWithFallback(url);
    }
  }

  /* ========================= */

  getInitialUrl() {
  return '/dm223/en';
}

  handleSearch({ extra: { search: keyword } }) {
    return `/search/${keyword}/`;
  }

  /* =========================
     CATEGORY RESOLVER
  ========================= */
  async resolveCategoryPath(slug) {

    const cached = categoryCache.get(slug);
    if (cached && (Date.now() - cached.time < CATEGORY_TTL)) {
      return cached.path;
    }

    try {
      const html = await this.fetchWithFallback('/');
      const $ = load(html);

      let foundPath = null;

      $('a').each((_, el) => {
        const href = $(el).attr('href');

        if (href && href.includes(slug)) {
          foundPath = href;
          return false;
        }
      });

      if (foundPath) {
        categoryCache.set(slug, {
          path: foundPath,
          time: Date.now()
        });

        return foundPath;
      }

    } catch (err) {
      logger.warn({ slug }, 'Category resolution failed');
    }

    return STATIC_FALLBACK[slug] || '/dm428/en/new?sort=published_at';
  }

  async handleGenre({ extra: { genre } }) {
    const slug = CATEGORY_SLUGS[genre];

    if (!slug) return this.getInitialUrl();

    return await this.resolveCategoryPath(slug);
  }

  handlePagination(url, { extra: { skip } }) {
    const prefix = url.includes('?') ? '&' : '?';
    return `${prefix}page=${this.page(skip)}`;
  }

  /* =========================
     🔥 CUSTOM CATALOG (WITH DEBUG)
  ========================= */
  /* =========================
   🔥 FINAL CATALOG (API BASED)
========================= */
async handleCatalog(args) {
  let path = '/api/videos';

  try {
    // 🔍 search
    if (args.extra?.search) {
      path = `/api/search/videos?keyword=${encodeURIComponent(args.extra.search)}`;
    }

    // 🎭 genre
    else if (args.extra?.genre) {
      const slug = CATEGORY_SLUGS[args.extra.genre];
      if (slug) {
        path = `/api/videos?filters=${slug}`;
      }
    }

    // 📄 pagination
    if (args.extra?.skip) {
      path += (path.includes('?') ? '&' : '?') + `page=${this.page(args.extra.skip)}`;
    }

    logger.info({ path }, 'MissAV API catalog');

    const data = await this.fetchJSON(path);

    if (data?.videos?.length) {
      const metas = data.videos.map(v =>
        new meta.MetaPreview(
          v.url || `/en/${v.slug || v.video_id}`,
          'movie',
          v.title,
          v.preview || v.cover
        )
      );

      logger.info({ count: metas.length }, 'Parsed metas (API)');
      return { metas };
    }

    throw new Error('API empty');

  } catch (err) {
    logger.warn('API failed → falling back to HTML');

    // 🔥 FALLBACK TO HTML
    try {
      let url;

      if (args.extra?.search) {
        url = this.handleSearch(args);
      } else if (args.extra?.genre) {
        url = await this.handleGenre(args);
      } else {
        url = this.getInitialUrl();
      }

      if (args.extra?.skip) {
        url += this.handlePagination(url, args);
      }

      const html = await this.fetch(url);

      if (this.isBlocked(html)) {
        throw new Error('Blocked HTML');
      }

      const metas = this.getCatalogMetas(html);

      logger.info({ count: metas.length }, 'Parsed metas (HTML fallback)');

      return { metas };

    } catch (htmlErr) {
      logger.error(htmlErr, 'MissAV fallback failed');
      return { metas: [] };
    }
  }
}


  /* ========================= */

  async getMetadata({ id }) {
    try {
      const html = await this.fetch(id);

if (this.isBlocked(html)) {
  logger.error('MissAV blocked HTML in metadata');
  return null;
}
      const { metaResponse } = this.parseVideoPage({ id, html });
      return metaResponse;
    } catch (err) {
      logger.error(err, 'MissAV metadata failed');
      return null;
    }
  }

  /* ========================= */

  parseVideoPage({ id, html }) {
    const $ = load(html);

    const metaMap = {};
    $('meta').each((_, e) => {
      const a = e.attribs;
      metaMap[a.name || a.property] = a.content;
    });

    let videoPageUrl = null;

    const match = html.match(/urls:\s*\[(.*?)\]/s);

    if (match && match[1]) {
      const urlsRaw = match[1];
      const urlMatches = urlsRaw.match(/https?:\/\/[^"']+/g);

      if (urlMatches) {
        for (const u of urlMatches) {
          const uuidMatch = u.match(/([a-f0-9\-]{30,})/);

          if (uuidMatch) {
            const uuid = uuidMatch[1];
            videoPageUrl = `https://surrit.com/${uuid}/playlist.m3u8`;
            break;
          }
        }
      }
    }

    if (!videoPageUrl) {
      const m3u8Match = html.match(/https?:\/\/[^'"]+\.m3u8/);
      if (m3u8Match) {
        videoPageUrl = m3u8Match[0];
 }
}

// 🔥 EXTRA FALLBACK (NEW)
if (!videoPageUrl) {
  const match = html.match(/player\.src\(["']([^"']+\.m3u8)["']\)/);
  if (match) {
    videoPageUrl = match[1];
  }
}

    const metaResponse = new meta.MetaResponse(
      id,
      Provider.TYPE,
      metaMap['og:title'] || 'MissAV',
      {
        background: metaMap['og:image'],
        description: metaMap['og:description'] || metaMap['og:title'],
        genres: metaMap['keywords'] ? metaMap['keywords'].split(',') : [],
      }
    );

    return {
      metaResponse,
      videoPageUrl,
    };
  }

  /* ========================= */

  transformStream(url, stream) {
    return {
      ...stream,
      url: url.includes('playlist.m3u8')
        ? url
        : url.replace('playlist.m3u8', '') + stream.url
    };
  }
}

module.exports = MissavProvider.create;