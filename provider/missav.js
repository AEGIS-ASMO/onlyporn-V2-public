const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const pathMappings = {
  'Uncensored leak': '/dm628/en/uncensored-leak',
  'Most viewed today': '/dm291/en/today-hot',
  'Weekly hot': '/dm169/en/weekly-hot',
  'Monthly hot': '/dm263/en/monthly-hot',
};

class MissavProvider extends Provider {

  constructor() {
    super('https://missav.ws', 'missav', 40);
  }

  static create() {
    return new MissavProvider();
  }

  // ✅ DEFAULT CATALOG
  getInitialUrl() {
    return this.baseUrl + '/dm590/en/release';
  }

  // ✅ SEARCH
  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  // ✅ GENRES
  handleGenre({ extra: { genre } }) {
    if (!genre) return this.getInitialUrl();
    return this.baseUrl + (pathMappings[genre] || '/dm590/en/release');
  }

  // ✅ FIXED PAGINATION
  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);
    if (!page || page === '1') return url;

    const u = new URL(url);
    u.searchParams.set('page', page);
    return u.toString();
  }

  // ✅ CATALOG PARSER
  getCatalogMetas(html) {
  const metadatas = [];
  const $ = load(html);

  const seen = new Set();

  $('div.thumbnail.group').each((_, el) => {
    const $el = $(el);

    let link = $el.find('a').attr('href');
    if (!link) return;

    // ✅ REMOVE query params
    link = link.split('?')[0];

    // ✅ STRICT FILTER: ONLY /en/ videos
    if (!/^\/en\/[a-z0-9-]+$/i.test(link)) return;

    // ✅ DEDUPE
    if (seen.has(link)) return;
    seen.add(link);

    let poster =
      $el.find('img').attr('data-src') ||
      $el.find('img').attr('data-poster') ||
      $el.find('img').attr('src');

    const title = $el.find('a').last().text().trim();

    if (!title || !poster) return;

    const videoPageUrl = this.baseUrl + link;

    metadatas.push(
      new meta.MetaPreview(
        videoPageUrl,
        'movie',
        title,
        poster
      )
    );
  });

  return metadatas;
}

  // ✅ METADATA
  async getMetadata(args) {
    const { id } = args;

    const html = await this.fetchHtml(id);
    return this.parseVideoPage({ id, html });
  }

  // ✅ VIDEO PAGE PARSER
  parseVideoPage({ id, html }) {
    const $ = load(html);

    const title =
      $('meta[property="og:title"]').attr('content') ||
      $('title').text();

    let poster =
      $('meta[property="og:image"]').attr('content');

    // ✅ UPGRADE TO HD (cover-n.jpg)
    if (poster) {
      poster = poster.replace('cover-t.jpg', 'cover-n.jpg');
    }

    const description =
      $('meta[property="og:description"]').attr('content') || title;

    // ✅ EXTRACT MP4 STREAMS
    const matches = html.match(/https?:\/\/[^"' ]+\.mp4[^"' ]*/g) || [];

    const seen = new Set();
    const streams = [];

    for (const url of matches) {
      if (seen.has(url)) continue;
      seen.add(url);

      const qualityMatch = url.match(/_(\d{3,4})p_/);

      streams.push({
        name: qualityMatch ? `${qualityMatch[1]}p` : 'auto',
        url,
        type: Provider.TYPE,
      });
    }

    // ✅ SORT BEST FIRST
    streams.sort((a, b) => {
      const qa = parseInt(a.name) || 0;
      const qb = parseInt(b.name) || 0;
      return qb - qa;
    });

    if (!streams.length) {
      logger.warn('MissAV: No streams found');
      return {};
    }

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

  // ✅ BASIC FETCH
  async fetchHtml(url) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Referer': 'https://missav.ws/',
        },
      });

      return await res.text();
    } catch (err) {
      logger.error(err);
      return '';
    }
  }
}

module.exports = MissavProvider.create;