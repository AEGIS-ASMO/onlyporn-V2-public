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
    return super.getMetadata(args)
      .then(meta => meta.metaResponse);
  }

  /* =========================
     PARSER
  ========================= */

  parseVideoPage({ id, html }) {

    const regex = /var\s+flashvars\s*=\s*(\{[\s\S]*?\});/;
    const match = html.match(regex);

    if (!match || !match[1]) {
      logger.warn('Porntrex: flashvars not found');
      return {};
    }

    let data;

    try {
      data = JSON.parse(this.fixLooseJson(match[1]));
    } catch (e) {
      logger.warn('Porntrex: JSON parse failed');
      return {};
    }

    const {
      video_title,
      video_categories,
      preview_url,
      video_alt_url5,
      video_alt_url4,
      video_alt_url3,
      video_alt_url2,
      video_alt_url,
      video_alt_url5_text,
      video_alt_url4_text,
      video_alt_url3_text,
      video_alt_url2_text,
      video_alt_url_text,
    } = data;

    const image = preview_url
      ? (preview_url.startsWith('//') ? 'https:' + preview_url : preview_url)
      : null;

    const metaResponse = new meta.MetaResponse(
      id,
      Provider.TYPE,
      video_title || 'Video',
      {
        genres: video_categories
          ? video_categories.split(',').map(g => g.trim())
          : [],
        background: image,
        poster: image,
        description: video_title || ''
      }
    );

    return {
      metaResponse,
      video_alt_url5,
      video_alt_url4,
      video_alt_url3,
      video_alt_url2,
      video_alt_url,
      video_alt_url5_text,
      video_alt_url4_text,
      video_alt_url3_text,
      video_alt_url2_text,
      video_alt_url_text,
    };
  }

  /* =========================
     STREAMS
  ========================= */

  async getStreams(meta) {
    if (!meta) return { streams: [] };

    const qualities = [
      'video_alt_url5',
      'video_alt_url4',
      'video_alt_url3',
      'video_alt_url2',
      'video_alt_url',
    ];

    const streams = qualities
      .filter(key => meta[key])
      .map(key => ({
        url: meta[key].startsWith('http')
          ? meta[key]
          : 'https://' + meta[key],
        name: meta[key + '_text'] || key,
        type: Provider.TYPE,
      }));

    logger.debug({ streams }, 'streams %d', streams.length);

    return { streams };
  }

  /* =========================
     UTILS
  ========================= */

  fixLooseJson(str) {
    let json = str.trim();

    json = json.replace(/^"(.*)"$/, '$1');
    json = json.replace(/'/g, '"');
    json = json.replace(/(\w+)\s*:/g, '"$1":');
    json = json.replace(/:\s*'([^']*)'/g, ': "$1"');

    return json;
  }
}

module.exports = PorntrexProvider.create;