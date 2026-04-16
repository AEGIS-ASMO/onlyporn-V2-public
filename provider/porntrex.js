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

logger.debug(html.slice(0, 2000), 'HTML SAMPLE');

  let data = null;

  /* =========================
     TRY 1: flashvars (old)
  ========================= */
  let match = html.match(/var\s+flashvars\s*=\s*(\{[\s\S]*?\});/);

  /* =========================
     TRY 2: window.flashvars
  ========================= */
  if (!match) {
    match = html.match(/window\.flashvars\s*=\s*(\{[\s\S]*?\});/);
  }

  /* =========================
     TRY 3: kt_player config
  ========================= */
  if (!match) {
    match = html.match(/kt_player\s*\(\s*['"][^'"]+['"]\s*,\s*(\{[\s\S]*?\})\s*\)/);
  }

  if (!match || !match[1]) {
    logger.warn('Porntrex: no player data found');
    return {};
  }

  let raw = match[1];

logger.debug(raw.slice(0, 500), 'RAW PLAYER DATA');

let jsonStr = this.fixLooseJson(raw);

logger.debug(jsonStr.slice(0, 500), 'FIXED JSON');

try {
  data = JSON.parse(jsonStr);
} catch (e) {
  logger.warn({ error: e.message }, 'Porntrex: JSON parse failed');

  // 🔥 LAST RESORT: eval (safe-ish because it's site data)
  try {
    data = Function('"use strict";return (' + raw + ')')();
    logger.debug('Porntrex: parsed via eval fallback');
  } catch (e2) {
    logger.warn('Porntrex: eval parse also failed');
    return {};
  }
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