const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');
const { orderStreams } = require('../utils/stream-order');

const DEFAULT_POSTER =
  'https://thumb-cdn77.xvideos-cdn.com/default.jpg';

const cleanTitle = (title = '') =>
  title
    .replace(/^xvideos\s*video\s*/i, '')
    .replace(/^xvideos\s*/i, '')
    .trim();

const normalizeUrl = (url) => {
  if (!url || typeof url !== 'string') return undefined;

  if (!url.includes('xvideos-cdn.com')) return url;

if (url.includes('thumb-cdn77')) return url;

  return url
    .replace(/^\/\//, 'https://')
    .replace(/thumbs?-cdn\d+\.xvideos-cdn\.com/, 'thumb-cdn77.xvideos-cdn.com')
    .replace(/thumbs\d*\.xvideos-cdn\.com/, 'thumb-cdn77.xvideos-cdn.com');
};

const resolvePoster = (url) => {
  if (!url) return DEFAULT_POSTER;

  url = normalizeUrl(url);
  if (!url) return DEFAULT_POSTER;



  return url;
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

const inFlight = new Map();

const REGEX = {
  videoHLS: /html5player\.setVideoHLS\(['"]([^'"]+)['"]\)/,
  videoHigh: /html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/,
  videoLow: /html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/,
  thumb169: /html5player\.setThumbUrl169\(['"]([^'"]+)['"]\)/,
  thumb: /html5player\.setThumbUrl\(['"]([^'"]+)['"]\)/,
  thumbCdn: /(https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.avif)/,
  thumbSlide: /(https:\/\/thumb(?:-cdn\d+)?\.xvideos-cdn\.com\/[^'"]+xv_\d+_t\.jpg)/
};

function collectPlayerVideoSources(html, pageUrl, jsonContentUrl = null) {
  const candidates = [
    ['HLS', REGEX.videoHLS],
    ['High', REGEX.videoHigh],
    ['Low', REGEX.videoLow],
  ];
  const results = [];
  const seen = new Set();

  const add = (rawUrl, label) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;

    try {
      const url = new URL(rawUrl.replace(/&amp;/gi, '&'), pageUrl);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      ) return;

      const pathname = url.pathname.toLowerCase();
      const format =
        pathname.endsWith('.m3u8') ? 'hls' :
        pathname.endsWith('.mpd') ? 'dash' :
        pathname.endsWith('.mp4') || pathname.endsWith('.m4v') ? 'mp4' :
        pathname.endsWith('.webm') ? 'webm' :
        null;

      if (!format || seen.has(url.href)) return;

      const qualityMatch = (pathname + ' ' + label).match(
        /(?:^|[^0-9])(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?(?:$|[^a-z0-9])/i
      );
      const height = qualityMatch ? Number(qualityMatch[1]) : null;

      results.push({
        url: url.href,
        format,
        label,
        ...(height ? { height, resolution: height + 'p' } : {}),
      });
      seen.add(url.href);
    } catch {
      // Ignore malformed player URLs.
    }
  };

  const sourceHtml = String(html || '');
  for (const [label, expression] of candidates) {
    const match = sourceHtml.match(expression);
    if (match?.[1]) add(match[1], label);
  }

  if (jsonContentUrl) add(jsonContentUrl, 'JSON-LD');
  return results;
}

function streamFormatLabel(format) {
  return ({
    hls: 'HLS',
    dash: 'DASH',
    mp4: 'MP4',
    webm: 'WEBM',
  })[format] || 'STREAM';
}


class XvideosProvider extends Provider {

  constructor() {
    super('https://www.xvideos.com', 'xvideos', 48);
  }

  static create() {
    return new XvideosProvider();
  }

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

      // Cache only usable HTML responses.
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

  getInitialUrl() {
    return this.baseUrl;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/?k=${encodeURIComponent(keyword)}`;
  }

  handleGenre(args) {
    return this.handleSearch({ ...args, extra: { search: args.extra.genre } });
  }


handlePagination(url, { extra: { skip } }) {
  const page = Math.floor((Number(skip) || 0) / this.limit);

  const u = new URL(url);

  // Search and genre pagination.
  if (u.searchParams.has('k')) {
    u.searchParams.set('p', page);
    return u.toString();
  }

  // Homepage pagination.
  if (url === this.baseUrl || url === `${this.baseUrl}/`) {
    return page === 0
      ? this.baseUrl
      : `${this.baseUrl}/new/${page}`;
  }

  return `${this.baseUrl}/new/${page}`;
}


   getCatalogMetas(html) {
  const $ = load(html);
  const metadatas = [];
  const seen = new Set();

  $('div.thumb-block a').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || !href.startsWith('/video')) return;

    let id = new URL(href, this.baseUrl).href;

id = id
  .split('?')[0]
  .replace(/\/THUMBNUM.*/, '')
  .replace(/\/$/, '');

    if (seen.has(id)) return;
    seen.add(id);

const parent = $(el).closest('div.thumb-block');
const img = parent.find('img').first();
const titleAnchor = parent.find('.thumb-under p > a');


    let thumb =
  img.attr('data-thumb_url169') ||
  img.attr('data-thumb_url') ||
  img.attr('data-thumb') ||
  img.attr('data-src') ||
  img.attr('src');



thumb = normalizeUrl(thumb);

if (!thumb) {
  thumb = DEFAULT_POSTER;
} else if (thumb.includes('THUMBNUM')) {

  // Try to extract frame count from any available attribute
  const candidates = [
    img.attr('data-thumb'),
    img.attr('data-src'),
    img.attr('src')
  ].filter(Boolean);

  let resolved = null;

  for (const c of candidates) {
    const match = c.match(/xv_(\d+)_t\.jpg/);
    if (match) {
      resolved = thumb.replace('THUMBNUM', match[1]);
      break;
    }
  }

  // Use a valid frame number when the page does not specify one.
  if (!resolved) {
    // Use a middle frame as the representative thumbnail.
    resolved = thumb.replace('THUMBNUM', '15');
  }

  thumb = normalizeUrl(resolved);

  if (!thumb) {
    thumb = DEFAULT_POSTER;
  }
}




let titleRaw =
  $(el).attr('title') ||
  img.attr('alt') ||
  titleAnchor.attr('title') ||
  titleAnchor.text() ||
  'Video';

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

  // Avoid caching unavailable pages and temporary failures.
  if (
    html &&
    parsed?.metaResponse &&
    parsed.metaResponse.name !== 'Unavailable Video'
  ) {
    metaCache.set(args.id, parsed);
  }

  return parsed.metaResponse;
}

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

const videoSources = collectPlayerVideoSources(html, id, jsonContentUrl);
const videoPageUrl = videoSources[0]?.url || null;

const isBroken =
  !videoSources.length &&
  !html.includes('html5player');

if (isBroken) {
  logger.warn('Invalid video page (real failure)');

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
  videoPageUrl: null,
  videoSources: []
};
}

  /* =========================
     TAGS / LINKS
  ========================= */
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





  /* =========================
     META TAGS
  ========================= */
  const title = $('meta[property="og:title"]').attr('content');
const description = $('meta[name="description"]').attr('content');
const ogImage = $('meta[property="og:image"]').attr('content');
const keywords = $('meta[name="keywords"]').attr('content');

  const thumbMatch =
  html.match(REGEX.thumb169) ||
  html.match(REGEX.thumbCdn) ||
  html.match(REGEX.thumb);

let background = resolvePoster(
  thumbMatch?.[1] || ogImage
);


  let poster = background;


  /* =========================
     GENRES
  ========================= */
  const genres = keywords
  ? keywords.split(',').map(g => g.trim())
  : [];


  /* =========================
     META RESPONSE
  ========================= */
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

  logger.debug({ videoPageUrl, poster }, 'XVideos FINAL extraction');

  return {
    metaResponse,
    videoPageUrl,
    videoSources
  };
}

  async processStreams({ id }) {
    let metaData = metaCache.get(id);

    if (metaData === undefined) {
      const html = await this.fetchHtml(id);
      metaData = this.parseVideoPage({ id, html });

      if (
        html &&
        metaData?.metaResponse &&
        metaData.metaResponse.name !== 'Unavailable Video'
      ) {
        metaCache.set(id, metaData);
      }
    }

    const sources = Array.isArray(metaData?.videoSources) && metaData.videoSources.length
      ? metaData.videoSources
      : (metaData?.videoPageUrl
        ? [{ url: metaData.videoPageUrl, format: 'hls', label: 'Primary' }]
        : []);

    const groups = await Promise.all(sources.map(async source => {
      if (source.format === 'dash' || source.format === 'webm') {
        const stream = this.transformStream(id, {
          type: Provider.TYPE,
          url: source.url,
          name: [
            this.getName().toUpperCase(),
            streamFormatLabel(source.format),
            source.height ? source.height + 'p' : source.label,
          ].filter(Boolean).join(' · '),
          ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
          behaviorHints: { notWebReady: true },
        });
        return stream ? [stream] : [];
      }

      try {
        const result = await this.getStreams({ videoPageUrl: source.url });
        let candidates = result?.streams || [];

        if (!candidates.length) {
          candidates = [{
            type: Provider.TYPE,
            url: source.url,
            name: source.format === 'hls' ? 'HLS' : 'MP4',
            ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
            ...(source.format === 'hls' ? { behaviorHints: { notWebReady: true } } : {}),
          }];
        }

        return candidates.map(stream => {
          const height = Number(stream.height) || source.height || null;
          const label = height ? height + 'p' : (source.label || stream.name || 'Unknown');
          return {
            ...stream,
            name: [
              this.getName().toUpperCase(),
              streamFormatLabel(source.format),
              label,
            ].filter(Boolean).join(' · '),
            ...(height ? { height, resolution: height + 'p', quality: height + 'p' } : {}),
          };
        });
      } catch (error) {
        logger.debug(
          { provider: this.getName(), sourceFormat: source.format, error: error.message },
          'Player source extraction failed; keeping source URL as a fallback'
        );
        return [{
          type: Provider.TYPE,
          url: source.url,
          name: [
            this.getName().toUpperCase(),
            streamFormatLabel(source.format),
            source.height ? source.height + 'p' : source.label || 'Unknown',
          ].filter(Boolean).join(' · '),
          ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
          ...(source.format === 'hls' ? { behaviorHints: { notWebReady: true } } : {}),
        }];
      }
    }));

    const seen = new Set();
    const streams = groups.flat().filter(stream => {
      if (!stream?.url || seen.has(stream.url)) return false;
      seen.add(stream.url);
      return true;
    });

    return { streams: orderStreams(streams) };
  }


}

module.exports = XvideosProvider.create;
