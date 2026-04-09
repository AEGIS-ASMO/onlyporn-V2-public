const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/* =========================
   🔥 MIRRORS (UPDATED)
========================= */
const MIRRORS = [
  'https://missav.ws',
  'https://missav.to',
  'https://missav123.com',
  'https://missav.live'
];

/* =========================
   CATEGORY SLUGS
========================= */
const CATEGORY_SLUGS = {
  'Uncensored leak': 'uncensored-leak',
  'Most viewed today': 'today-hot',
  'Weekly hot': 'weekly-hot',
  'Monthly hot': 'monthly-hot',
};

/* =========================
   STATIC FALLBACK
========================= */
const STATIC_FALLBACK = {
  'uncensored-leak': '/dm628/en/uncensored-leak',
  'today-hot': '/dm291/en/today-hot',
  'weekly-hot': '/dm169/en/weekly-hot',
  'monthly-hot': '/dm263/en/monthly-hot',
};

/* =========================
   CACHE
========================= */
const categoryCache = new Map();
const CATEGORY_TTL = 1000 * 60 * 30;

/* ========================= */

class MissavProvider extends Provider {

  constructor() {
    super('', 'missav', 10);
    this.currentBase = MIRRORS[0];
  }

  static create() {
    return new MissavProvider();
  }

  /* =========================
     🔥 FETCH WITH FALLBACK
  ========================= */
  async fetchWithFallback(path = '') {
    for (const base of MIRRORS) {
      try {
        const url = base + path;

        const res = await fetch(url, {
          headers: {
            'user-agent': 'Mozilla/5.0',
            'referer': base
          }
        });

        if (!res.ok) continue;

        const html = await res.text();

        if (html && html.length > 1000) {
          this.currentBase = base;
          return html;
        }

      } catch (err) {
        logger.warn({ base }, 'MissAV mirror failed');
      }
    }

    throw new Error('All MissAV mirrors failed');
  }

  /* =========================
     🔥 CRITICAL FIX (URL HANDLING)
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
    return this.currentBase + '/dm428/en/new?sort=published_at';
  }

  handleSearch({ extra: { search: keyword } }) {
    return this.currentBase + `/search/${keyword}/`;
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

    if (STATIC_FALLBACK[slug]) {
      return STATIC_FALLBACK[slug];
    }

    return '/dm428/en/new?sort=published_at';
  }

  async handleGenre({ extra: { genre } }) {
    const slug = CATEGORY_SLUGS[genre];

    if (!slug) return this.getInitialUrl();

    const path = await this.resolveCategoryPath(slug);

    return this.currentBase + path;
  }

  handlePagination(url, { extra: { skip } }) {
    const prefix = url.indexOf('?') !== -1 ? '&' : '?';
    return `${prefix}page=${this.page(skip)}`;
  }

  /* =========================
     CATALOG
  ========================= */
  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];

    $('div.thumbnail.group')
      .filter((_, e) => {
        return $(e).children('div').first().children().length !== 0;
      })
      .each((_, element) => {

        const $children = $(element).children();
        const $first = $children.first();
        const $last = $children.last();

        const poster = $first.find('img').attr('data-src') || $first.find('img').attr('src');
        const title = $last.text().trim();
        const videoPageUrl = $last.find('a').attr('href');

        if (videoPageUrl) {
          metas.push(new meta.MetaPreview(
            videoPageUrl,
            'movie',
            title,
            poster
          ));
        }
      });

    return metas;
  }

  async getMetadata(args) {
    return super.getMetadata(args)
      .then(meta => meta.metaResponse);
  }

  /* =========================
     VIDEO PARSER
  ========================= */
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

  /* =========================
     STREAM TRANSFORM
  ========================= */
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