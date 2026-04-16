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
  const matches = html.match(/https?:\/\/[^"' ]+\.mp4[^"' ]*/g) || [];

  const unique = [...new Set(matches)];

  const result = { metaResponse };

  unique.forEach((url, i) => {
    result[`stream_${i}`] = url;
    result[`stream_${i}_text`] = `${i + 1}`;
  });

  return result;
}

  /* =========================
     EXTRACT FIELDS
  ========================= */

  const title =
    data.video_title ||
    data.title ||
    'Video';

  const categories =
    data.video_categories ||
    data.categories ||
    '';

  const preview =
    data.preview_url ||
    data.preview ||
    null;

  /* =========================
     META
  ========================= */

  const metaResponse = new meta.MetaResponse(
    id,
    Provider.TYPE,
    title,
    {
      genres: categories
        ? categories.split(',').map(g => g.trim())
        : [],
      background: preview ? 'https:' + preview : null,
      poster: preview ? 'https:' + preview : null,
      description: title
    }
  );

  /* =========================
     STREAMS (robust mapping)
  ========================= */

  const streamKeys = [
    'video_alt_url5',
    'video_alt_url4',
    'video_alt_url3',
    'video_alt_url2',
    'video_alt_url'
  ];

  const result = { metaResponse };

  streamKeys.forEach(key => {
    if (data[key]) {
      result[key] = data[key];
      result[key + '_text'] =
        data[key + '_text'] ||
        key.replace('video_alt_url', '') + 'p';
    }
  });

  return result;
}



  /* =========================
     UTILS
  ========================= */

  fixLooseJson(str) {
  let json = str.trim();

  // remove trailing semicolon
  json = json.replace(/;$/, '');

  // wrap keys ONLY if they are at object level (safe)
  json = json.replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":');

  // replace single quotes with double quotes
  json = json.replace(/:\s*'([^']*)'/g, ': "$1"');

  return json;
}
}
module.exports = PorntrexProvider.create;