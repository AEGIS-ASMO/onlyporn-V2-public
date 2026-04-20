const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class RedtubeProvider extends Provider {

  constructor() {
    super('https://www.redtube.com', 'redtube', 60);
  }

  static create() {
    return new RedtubeProvider();
  }

  /* =========================
     URL HANDLING
  ========================= */

  getInitialUrl() {
    return this.baseUrl;
  }

  handleSearch({ extra: { search } }) {
    return `${this.baseUrl}/?search=${encodeURIComponent(search)}`;
  }

  handleGenre(args) {
  return this.handleSearch({
    ...args,
    extra: { search: args.extra.genre }
  });
}

  handlePagination(url, { extra: { skip } }) {
    const page = Math.floor(skip / this.perPage) + 1;
    if (page <= 1) return url;

    const u = new URL(url);
    u.searchParams.set('page', page);
    return u.toString();
  }

  /* =========================
     CATALOG
  ========================= */

  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];
    const seen = new Set();

    $('a').each((_, el) => {
      const href = $(el).attr('href');

      // ✅ only video pages
      if (!href || !/^\/\d+/.test(href)) return;

      const id = new URL(href, this.baseUrl).href;
      if (seen.has(id)) return;
      seen.add(id);

      const container = $(el).closest('li, .video-card, .thumb');

      const img = container.find('img').first();

      let poster =
        img.attr('data-src') ||
        img.attr('data-poster') ||
        img.attr('src');

      // ❌ skip fake mp4 thumbnails
      if (poster && poster.includes('.mp4')) return;

      if (poster && poster.startsWith('//')) {
        poster = 'https:' + poster;
      }

      const title =
        img.attr('alt') ||
        $(el).attr('title') ||
        'Video';

      metas.push(
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title.trim(),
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
    const html = await this.fetchHtml(args.id);
    return this.parseVideoPage({ id: args.id, html });
  }

  async parseVideoPage({ id, html }) {
  const $ = load(html);

  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('title').text() ||
    'Video';

  const description =
    $('meta[name="description"]').attr('content') ||
    title;

  let poster =
    $('meta[property="og:image"]').attr('content');

  if (poster && poster.startsWith('//')) {
    poster = 'https:' + poster;
  }

  /* =========================
   🔥 STREAM EXTRACTION (FINAL FIX)
========================= */

// try BOTH html + embed (some pages only expose in one)
let source = html;

const videoId = id.split('/').pop();

try {
  const res = await fetch(`https://embed.redtube.com/?id=${videoId}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      'Referer': 'https://www.redtube.com/',
    }
  });

  const embedHtml = await res.text();

  // prefer embed if it has streams
  if (embedHtml.includes('master.m3u8')) {
    source = embedHtml;
  }
} catch (e) {
  logger.warn('Embed fetch failed, fallback to main HTML');
}

/* =========================
   FIND MASTER PLAYLIST
========================= */

const match = source.match(/https?:\/\/[^"' ]+master\.m3u8[^"' ]*/);

if (!match) {
  logger.warn('No master.m3u8 found');
  return new meta.MetaResponse(id, Provider.TYPE, title, {
    poster,
    background: poster,
    description
  });
}

const baseUrl = match[0];

/* =========================
   BUILD ALL QUALITIES
========================= */

const qualities = [
  { q: '1080', br: '4000K' },
  { q: '720', br: '4000K' },
  { q: '480', br: '2000K' },
  { q: '240', br: '1000K' }
];

const streams = qualities.map(({ q, br }) => ({
  name: `${q}p`,
  quality: `${q}p`,
  url: baseUrl.replace(/\d{3,4}P_\d+K/, `${q}P_${br}`),
  type: Provider.TYPE
}));

/* =========================
   SORT (just in case)
========================= */

streams.sort((a, b) => {
  const qa = parseInt(a.quality) || 0;
  const qb = parseInt(b.quality) || 0;
  return qb - qa;
});

/* =========================
   RETURN
========================= */

return new meta.MetaResponse(
  id,
  Provider.TYPE,
  title,
  {
    streams,
    poster,
    background: poster,
    description,
  }
);

}

  /* =========================
     FETCH (IMPORTANT HEADERS)
  ========================= */

  async fetchHtml(url) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Referer': 'https://www.redtube.com/',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });

      return await res.text();
    } catch (err) {
      logger.error(err);
      return '';
    }
  }

}

module.exports = RedtubeProvider.create;