const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class PorntrexProvider extends Provider {

  constructor() {
    super('https://www.porntrex.com/', 'porntrex', 85);
  }

  static create() {
    return new PorntrexProvider();
  }

  /* =========================
     URL HANDLERS
  ========================= */

  getInitialUrl(catalogId) {
    if (!catalogId) {
      return `${this.baseUrl}latest-updates/`;
    }

    if (catalogId.includes('top-rated')) {
      return `${this.baseUrl}top-rated/`;
    }

    if (catalogId.includes('most-popular')) {
      return `${this.baseUrl}most-popular/`;
    }

    // fallback
    return `${this.baseUrl}latest-updates/`;
  }

  handleSearch({ extra: { search } }) {
    if (!search) {
      return `${this.baseUrl}latest-updates/`;
    }

    const slug = search
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-');

    return `${this.baseUrl}categories/${slug}/`;
  }

  handleGenre(args) {
    return this.handleSearch({
      ...args,
      extra: { search: args.extra.genre }
    });
  }

  handlePagination(url, { extra: { skip } }) {
    const page = Math.floor(skip / this.perPage) + 1;

    // page 1 = base URL
    if (page <= 1) return url;

    // ensure trailing slash
    if (!url.endsWith('/')) url += '/';

    return `${url}${page}/`;
  }

  /* =========================
     CATALOG
  ========================= */

  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];
    const seen = new Set();

    $('div.video-item').each((_, el) => {
      const $el = $(el);
      const $a = $el.find('a').first();

      const href = $a.attr('href');
      if (!href) return;

      const id = new URL(href, this.baseUrl).href;
      if (seen.has(id)) return;
      seen.add(id);

      const $img = $a.find('img');

      let poster =
        $img.attr('data-src') ||
        $img.attr('data-srcset')?.split(',')[0]?.split(' ')[0] ||
        $img.attr('src');

      if (poster && poster.startsWith('//')) {
        poster = 'https:' + poster;
      }

      const title =
        ($img.attr('alt') || 'Video')
          .replace(/\s+/g, ' ')
          .trim();

      metas.push(
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title,
          poster
        )
      );
    });

    return metas;
  }

  /* =========================
     METADATA
  ========================= */

  async getMetadata(args) {
  return super.getMetadata(args);
}

  /* =========================
     PARSER
  ========================= */

  parseVideoPage({ id, html }) {
  const $ = load(html);

  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('title').text().trim() ||
    'Video';

  const description =
    $('meta[name="description"]').attr('content') || title;

  const poster =
    $('meta[property="og:image"]').attr('content');

  const metaResponse = new meta.MetaResponse(
    id,
    Provider.TYPE,
    title,
    {
      description,
      poster,
      background: poster
    }
  );

  // 🔥 extract streams directly
  // 🔥 extract streams from kt_player config (REAL SOURCE)

const playerMatch = html.match(
  /kt_player\s*\(\s*['"][^'"]+['"]\s*,\s*(\{[\s\S]*?\})\s*\)/
);

if (!playerMatch) {
  logger.warn('Porntrex: no kt_player config found');
  return { metaResponse };
}

const raw = playerMatch[1];

// extract only stream URLs (no JSON parsing)
const streamRegex = /video_alt_url(\d*)\s*:\s*'([^']+)'/g;

const qualityMap = {
  '': '480p',
  '2': '720p',
  '3': '1080p',
  '4': '1440p',
  '5': '2160p'
};

let match;
const streams = [];

while ((match = streamRegex.exec(raw)) !== null) {
  const key = match[1];
  let url = match[2];

  if (url.startsWith('//')) {
    url = 'https:' + url;
  }

  streams.push({
    url,
    quality: qualityMap[key] || '480p'
  });
}

if (!streams.length) {
  logger.warn('Porntrex: no streams found');
  return { metaResponse };
}

streams.sort((a, b) => {
  const qa = parseInt(a.quality) || 0;
  const qb = parseInt(b.quality) || 0;
  return qb - qa;
});

return {
  metaResponse,
  streams: streams.map(s => ({
    type: 'movie',
    url: s.url,
    name: s.quality,
    behaviorHints: {
      notWebReady: false
    }
  }))
};
} 
}
module.exports = PorntrexProvider.create;