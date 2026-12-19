const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');

const DEFAULT_POSTER =
  'https://thumb-cdn77.xnxx-cdn.com/default.jpg';

/* =========================
   HELPERS
========================= */
const cleanTitle = (title = '') =>
  title
    .replace(/^xnxx\s*/i, '')
    .trim();

const normalizeUrl = (url) => {
  if (!url || typeof url !== 'string') return undefined;

  if (!url.startsWith('http')) {
    return 'https:' + url;
  }

  return url;
};


const resolvePoster = (url) => {
  if (!url) return DEFAULT_POSTER;

  url = normalizeUrl(url);
  return url || DEFAULT_POSTER;
};

/* =========================
   THUMBNAIL HELPERS
========================= */

// Map thumbnail paths to the larger preview variant.
const upgradeThumbQuality = (url) => {
  if (!url) return url;

  return url
    .replace(/\/thumbs169xnxx\//g, '/thumbs169ll/')
    .replace(/\/thumbs169\//g, '/thumbs169ll/')
    .replace(/\/thumbs\//g, '/thumbs169ll/');
};

// Replace the thumbnail placeholder with a frame number.
const resolveThumbNum = (url) => {
  if (!url) return url;

  const frame = Math.floor(Math.random() * 30) + 1;

  return url
    .replace(/THUMBNUM/g, frame)
    .replace(/\.[0-9]+\.jpg/, `.${frame}.jpg`);
};

/* =========================
   BOUNDED CACHE
========================= */
const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;

const htmlCache = new BoundedCache({
  maxEntries: 30,
  ttlMs: HTML_TTL,
  maxBytes: 8 * 1024 * 1024,
});

const metaCache = new BoundedCache({
  maxEntries: 100,
  ttlMs: META_TTL,
  maxBytes: 2 * 1024 * 1024,
});

// In-flight requests are promises, not cached responses.
const inFlight = new Map();

/* =========================
   REGEX
========================= */
const REGEX = {
  videoHLS: /html5player\.setVideoHLS\(['"]([^'"]+)['"]\)/,
  videoHigh: /html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/,
  videoLow: /html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/,
  thumb169: /html5player\.setThumbUrl169\(['"]([^'"]+)['"]\)/
};

/* =========================
   PROVIDER
========================= */
class XnxxProvider extends Provider {

  constructor() {
    super('https://www.xnxx.com', 'xnxx', 48);
  }

  static create() {
    return new XnxxProvider();
  }

  /* =========================
     FETCH (CACHED + DEDUPE)
  ========================= */
  async fetchHtml(url) {
  const cached = htmlCache.get(url);

  if (cached !== undefined) {
    return cached;
  }

  if (inFlight.has(url)) {
    return inFlight.get(url);
  }

  const promise = (async () => {
    try {
      const html = await super.fetchHtml(url);

      // Never cache empty or failed responses.
      if (typeof html === 'string' && html.trim()) {
        htmlCache.set(url, html);
      }

      return html;
    } finally {
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, promise);

  return promise;
}

  /* =========================
     URL HANDLERS
  ========================= */

  getInitialUrl() {
    return `${this.baseUrl}/todays-selection`;
  }

  handleSearch({ extra: { search } }) {
    const formatted = encodeURIComponent(search).replace(/%20/g, '+');
    return `${this.baseUrl}/search/${formatted}/`;
  }

  handleGenre(args) {
    if (args.extra.genre === 'hits') {
      return `${this.baseUrl}/hits`;
    }

    return this.handleSearch({
      ...args,
      extra: { search: args.extra.genre }
    });
  }

  handlePagination(url, { extra: { skip, search } }) {

    const page = Math.floor(skip / 48);

    // SEARCH
    if (search) {
      const formatted = encodeURIComponent(search).replace(/%20/g, '+');
      return page === 0
        ? `${this.baseUrl}/search/${formatted}/`
        : `${this.baseUrl}/search/${formatted}/${page}`;
    }

    // HITS
    if (url.includes('hits')) {
      return page === 0
        ? `${this.baseUrl}/hits`
        : `${this.baseUrl}/hits/${page}`;
    }

    // DEFAULT
    return page === 0
      ? `${this.baseUrl}/todays-selection`
      : `${this.baseUrl}/todays-selection/${page}`;
  }

  /* =========================
     CATALOG
  ========================= */
  getCatalogMetas(html) {
    const $ = load(html);
    const metadatas = [];
    const seen = new Set();

    $('div.thumb-block a').each((_, el) => {

      const href = $(el).attr('href');
      if (!href || !href.startsWith('/video')) return;

      let id = new URL(href, this.baseUrl).href;


// Normalize the video URL before deduplication.
id = id
  .split('?')[0]
  .replace(/\/THUMBNUM.*/, '')
  .replace(/\/$/, '');

      if (seen.has(id)) return;
      seen.add(id);

      const parent = $(el).closest('.thumb-block');
const img = parent.find('img').first();

      let thumb =
  img.attr('data-src') ||
  img.attr('data-lazy-src') ||
  img.attr('data-original') ||
  img.attr('data-preview') ||
  img.attr('data-thumb') ||
  img.attr('src');

// Try the first srcset candidate when no direct thumbnail is available.
if (!thumb) {
  const srcset = img.attr('data-srcset') || img.attr('srcset');
  if (srcset) {
    thumb = srcset.split(',')[0].split(' ')[0];
  }
}

// Check lazy-load attributes on the card container.
if (!thumb) {
  thumb =
    parent.attr('data-src') ||
    parent.attr('data-lazy-src');
}

// Use a background image when the card has no image source.
if (!thumb) {
  const style = $(el).attr('style') || parent.attr('style');
  const match = style && style.match(/url\((.*?)\)/);
  if (match) thumb = match[1];
}

// Check the card HTML for a thumbnail URL.
if (!thumb) {
  const htmlBlock = parent.html();
  const match = htmlBlock && htmlBlock.match(/https?:\/\/[^"]+_t\.jpg/);
  if (match) thumb = match[0];
}

// Ignore placeholder images.
if (thumb && thumb.includes('lightbox-blank')) {
  thumb = null;
}

// Normalize the thumbnail URL.
thumb = normalizeUrl(thumb);


thumb = resolvePoster(thumb);

if (thumb.includes('THUMBNUM') || /\.\d+\.jpg/.test(thumb)) {
  thumb = resolveThumbNum(thumb);
}

thumb = upgradeThumbQuality(thumb);

// Use the default poster when no thumbnail is available.
thumb = thumb || DEFAULT_POSTER;


      const titleAnchor = parent.find('.thumb-under p > a').first();

let titleRaw =
  titleAnchor.text().trim() ||   // Prefer the visible title.
  titleAnchor.attr('title') ||   // Use the title attribute as a fallback.
  img.attr('alt') ||
  $(el).attr('title') ||
  'Video';
titleRaw = titleRaw.replace(/\s+/g, ' ').trim();

      metadatas.push(
  new meta.MetaPreview(
    id,
    Provider.TYPE,
    cleanTitle(titleRaw),
    thumb,
    {
      posterShape: 'landscape'
    }
  )
);
    });

    return metadatas;
  }

  /* =========================
     METADATA (CACHED)
  ========================= */
  async getMetadata(args) {
  const cached = metaCache.get(args.id);

  if (cached !== undefined) {
    return cached.metaResponse;
  }

  const html = await this.fetchHtml(args.id);
  const parsed = this.parseVideoPage({
    id: args.id,
    html,
  });

  // Do not retain invalid or unavailable metadata.
  if (
    html &&
    parsed?.metaResponse &&
    parsed.metaResponse.name !== 'Unavailable Video'
  ) {
    metaCache.set(args.id, parsed);
  }

  return parsed.metaResponse;
}

  /* =========================
     PARSER
  ========================= */
  parseVideoPage({ id, html }) {

    const $ = load(html);

    let jsonContentUrl = null;

    try {
      const json = JSON.parse(
        $('script[type="application/ld+json"]').first().text()
      );
      jsonContentUrl = json?.contentUrl || null;
    } catch {
  // JSON-LD is optional; continue with player URL extraction.
}

    const videoMatch =
      html.match(REGEX.videoHLS) ||
      html.match(REGEX.videoHigh) ||
      html.match(REGEX.videoLow);

    const videoPageUrl = videoMatch?.[1] || jsonContentUrl;

    const isBroken =
      !videoPageUrl &&
      !jsonContentUrl &&
      !html.includes('html5player');

    if (isBroken) {
      logger.warn('Invalid video page');

      return {
  metaResponse: new meta.MetaResponse(
    id,
    Provider.TYPE,
    'Unavailable Video',
    {
      links: [],
      description: '',
      background: null,
      poster: DEFAULT_POSTER,
      posterShape: 'landscape',
      genres: []
    }
  ),
  videoPageUrl: null
};
    }

    /* TAGS */
    const links = [];
    $('a[href*="/search/"]').each((_, e) => {
      const $tag = $(e);

      links.push(
        new meta.MetaLink(
          $tag.text(),
          'Genre',
          this.baseUrl + $tag.attr('href')
        )
      );
    });

    /* META */
    const title = $('meta[property="og:title"]').attr('content');
    const description = $('meta[name="description"]').attr('content');
    const ogImage = $('meta[property="og:image"]').attr('content');
    const keywords = $('meta[name="keywords"]').attr('content');

    const thumbMatch = html.match(REGEX.thumb169);

let background =
  thumbMatch?.[1] ||
  ogImage ||
  $('video').attr('poster') ||
  DEFAULT_POSTER;

background = resolvePoster(background);

    let poster = background;

    const genres = keywords
      ? keywords.split(',').map(g => g.trim())
      : [];

    const metaResponse = new meta.MetaResponse(
  id,
  Provider.TYPE,
  cleanTitle(title || 'Video'),
  {
    links,
    description,
    background,
    poster,
    posterShape: 'landscape',
    genres
  }
);

    return {
      metaResponse,
      videoPageUrl
    };
  }

  /* =========================
     STREAMS (OPTIMIZED)
  ========================= */
  async processStreams({ id }) {

    let metaData = metaCache.get(id);

if (metaData === undefined) {
  const html = await this.fetchHtml(id);

  metaData = this.parseVideoPage({
    id,
    html,
  });

  if (
    html &&
    metaData?.metaResponse &&
    metaData.metaResponse.name !== 'Unavailable Video'
  ) {
    metaCache.set(id, metaData);
  }
}

    let streamsResponse = await super.getStreams(metaData);

    if (streamsResponse?.streams?.length) {

      streamsResponse.streams = streamsResponse.streams.map(s => {

        const match = s.url?.match(/(\d{3,4})p/);
        const resolution =
          s.resolution ||
          (match ? match[1] + 'p' : null) ||
          'unknown';

        let finalUrl = s.url;

        if (!s.url.startsWith('http') && metaData.videoPageUrl) {
  const base = metaData.videoPageUrl.substring(
    0,
    metaData.videoPageUrl.lastIndexOf('/') + 1
  );

  finalUrl = base + s.url.replace(/^\/+/, '');
}

        return {
          ...s,
          url: finalUrl,
          name: `XNXX ${resolution}`,
          quality: resolution
        };
      });

      streamsResponse.streams.sort((a, b) => {
        const getNum = (r) => parseInt(r) || 0;
        return getNum(b.quality) - getNum(a.quality);
      });

      return streamsResponse;
    }

    return { streams: [] };
  }

  
}

module.exports = XnxxProvider.create;