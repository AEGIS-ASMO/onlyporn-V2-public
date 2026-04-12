const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

/* =========================
   🔥 ADDED CACHE
========================= */
const htmlCache = new Map();

const inFlight = new Map(); // ✅ FIX (missing before)
const HTML_TTL = 1000 * 60 * 5; // 5 min

class XvideosProvider extends Provider {

  constructor() {
    super('https://www.xvideos.com', 'xvideos', 50);
  }

  static create() {
    return new XvideosProvider();
  }

  async fetchHtml(url) {

    const cached = htmlCache.get(url);
    if (cached && (Date.now() - cached.time < HTML_TTL)) {
      return cached.data;
    }

    if (inFlight.has(url)) {
      return inFlight.get(url);
    }
console.info('fetching url', url);

    const promise = (async () => {
  try {
    

    const html = await super.fetchHtml(url);

    htmlCache.set(url, { data: html, time: Date.now() });
if (htmlCache.size > 100) {
  const firstKey = htmlCache.keys().next().value;
  htmlCache.delete(firstKey);
}
    return html;
  } finally {
    inFlight.delete(url);
  }
})();

    inFlight.set(url, promise);

    return promise;
  }

  getInitialUrl() {
    return this.baseUrl;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/?k=${encodeURIComponent(keyword)}`;
  }

  handleGenre(args) {
    return this.handleSearch({ ...args, extra: { search: args.extra.genre } });
  }

  handlePagination(url, { extra: { skip, search } }) {

    const prefix = url.includes('?') ? '&' : '?';

    if (search) {
      return `${url}${prefix}p=${Math.floor(skip / 25)}`;
    }

    return `${url}${prefix}p=${this.page(skip)}`;
  }

   getCatalogMetas(html) {
    const metadatas = [];
    const $ = load(html);

    const seen = new Set();

$('div.thumb-block').each((index, element) => {
  const $div = $(element);

  const link = $div.find('a').first();
  const img = $div.find('img').first();

  const href = link.attr('href');

if (!href || !href.startsWith('/video')) return;

let id = new URL(href, this.baseUrl).href.split('?')[0];
  const title = link.attr('title') || 'XVideos Video';

  const thumb =
    img.attr('data-thumb_url') ||
    img.attr('data-thumb') ||
    img.attr('data-src') ||
    img.attr('data-original') ||
    img.attr('src');

  // 🔥 STRONG NORMALIZATION
  id = id
  .split('?')[0]              // 🔥 IMPORTANT
  .replace(/\/THUMBNUM.*/, '')
  .replace(/\/+$/, '');

  // 🔥 DEDUPE
  if (seen.has(id)) return;
  seen.add(id);

let fixedThumb = thumb;

if (fixedThumb && fixedThumb.startsWith('//')) {
  fixedThumb = 'https:' + fixedThumb;
}

let safeThumb =
  fixedThumb && !fixedThumb.includes('lightbox-blank')
    ? fixedThumb
    : null;

// 🔥 light fallback from inline html (cheap, keep this)
if (!safeThumb) {
  const htmlBlock = $div.html();
  const match = htmlBlock.match(/thumb_url":"(https:[^"]+)"/);

  if (match) {
    safeThumb = match[1].replace(/\\\//g, '/');
  }
}

// ❌ NO placeholder here anymore

if (!safeThumb) {
  logger.debug({ href }, 'No usable thumbnail');
}

  metadatas.push(
    new meta.MetaPreview(
      id,
      Provider.TYPE,
      title,
      safeThumb
    )
  );
});



    return metadatas;
  }

  async getMetadata(args) {
    const html = await this.fetchHtml(args.id);
    return this.parseVideoPage({ id: args.id, html }).metaResponse;
  }

  parseVideoPage({ id, html }) {

    const $ = load(html);

    const links = [];
    $('div.video-tags > a').each((i, e) => {
      const $tag = $(e);

      links.push(
        new meta.MetaLink(
          $tag.text(),
          'Genre',
          this.baseUrl + $tag.attr('href')
        )
      );
    });

    const regexVideoHLS = /html5player\.setVideoHLS\(['"]([^'"]+)['"]\)/;
    const regexVideoHigh = /html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/;
    const regexVideoLow = /html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/;
    const regexThumbnail = /html5player\.setThumbUrl169\(['"]([^'"]+)['"]\)/;

    const extract = (regex) => {
      const m = regex.exec(html);
      return m ? m[1].replace(/\\\//g, '/') : '';
    };

    let videoPageUrl =
      extract(regexVideoHLS) ||
      extract(regexVideoHigh) ||
      extract(regexVideoLow);

   // ✅ FIRST build metaMap
const metaMap = {};
$('meta').each((i, e) => {
  const attribs = e.attribs;
  metaMap[attribs.name || attribs.property] = attribs.content;
});

let background = extract(regexThumbnail);

// ✅ fallback 1: og:image
if (!background) {
  background = metaMap['og:image'];
}

// 🔥 NEW: extract from JSON / inline player config
if (!background) {
  const match = html.match(/setThumbUrl\(['"]([^'"]+)['"]\)/);
  if (match) {
    background = match[1].replace(/\\\//g, '/');
  }
}

// 🔥 FINAL fallback (THIS fixes your exact issue)
if (!background) {
  const match = html.match(/https:\/\/thumb-cdn77[^"]+\.avif/);
  if (match) {
    background = match[0];
  }
}

// ✅ poster logic
let poster = null;

// 1. existing best guess
const extractPoster = extract(regexThumbnail);

// 2. scan FULL html for avif poster pattern
const avifMatch = html.match(
  /https:\/\/thumb-cdn77\.xvideos-cdn\.com\/[^"']+_p\.avif/g
);

if (avifMatch && avifMatch.length) {
  poster = avifMatch[0]; // BEST QUALITY
}

// 3. fallback chain
if (!poster) {
  poster = extractPoster ||
           metaMap['og:image'] ||
           null;
}

const background = poster;

    const genres =
      metaMap['keywords'] ?
      metaMap['keywords'].split(',').map(g => g.trim()) :
      [];

    const metaResponse = new meta.MetaResponse(
  id,
  Provider.TYPE,
  metaMap['og:title'] || 'XVideos Video',
  {
    links,
    description: metaMap['description'],
    background,
    poster, // 🔥 ADD THIS LINE
    genres
  }
);

    logger.debug({ videoPageUrl }, 'XVideos extracted video URL');

    return {
      metaResponse,
      videoPageUrl
    };
  }

  async processStreams({ id }) {

    const html = await this.fetchHtml(id);

    const metaData = this.parseVideoPage({ id, html });

    logger.debug({ videoPageUrl: metaData.videoPageUrl }, 'XVideos stream source');

    let streamsResponse = await super.getStreams(metaData);

    /* =========================
       🔥 FIX LOW QUALITY ISSUE
    ========================= */
    if (streamsResponse?.streams?.length) {

  streamsResponse.streams = streamsResponse.streams.map(s => {

    // ✅ SAFE RESOLUTION FALLBACK
    const match = s.url?.match(/(\d{3,4})p/);
const resolution =
  s.resolution ||
  (match ? match[1] + 'p' : null) ||
  'unknown';

    // ✅ SAFE URL BUILD (DO NOT BREAK PATH)
    let finalUrl = s.url;

if (!s.url.startsWith('http') && metaData.videoPageUrl) {
  const base = metaData.videoPageUrl.substring(
    0,
    metaData.videoPageUrl.lastIndexOf('/') + 1
  );
  finalUrl = base + s.url;
}

    return {
      ...s,
      url: finalUrl,
      name: `XVideos ${resolution}`,
      quality: resolution
    };
  });

  // ✅ SORT PROPERLY
  streamsResponse.streams.sort((a, b) => {
    const getNum = (r) => parseInt(r) || 0;
    return getNum(b.quality) - getNum(a.quality);
  });

  return streamsResponse;
}

    const $ = load(html);
    let streams = [];

    try {
      const json = JSON.parse(
        $('script[type="application/ld+json"]').first().text()
      );

      if (json && json.contentUrl) {
        streams.push({
          type: 'movie',
          url: json.contentUrl,
          name: 'Onlyporn'
        });
      }

    } catch (e) {
      logger.warn('ld+json parse failed');
    }

    return { streams };
  }

  transformStream(url, stream) {
    return {
      ...stream,
      url: url.includes('hls.m3u8')
        ? url.replace('hls.m3u8', '') + stream.url // ✅ ALWAYS build full URL
        : url + stream.url
    };
  }
}

module.exports = XvideosProvider.create;