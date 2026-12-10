const { load } = require('cheerio');    
const logger = require('../logger');    
const { meta } = require('../model');    
const Provider = require('./provider');  
const { BoundedCache } = require('../utils/cache');
  
const DEFAULT_POSTER =  
  'https://thumb-cdn77.xvideos-cdn.com/default.jpg';  
  
const cleanTitle = (title = '') =>  
  title  
    .replace(/^xvideos\s*video\s*/i, '')  
    .replace(/^xvideos\s*/i, '')  
    .trim();  
  
const normalizeUrl = (url) => {
  if (!url || typeof url !== 'string') return undefined;

  if (!url.includes('xvideos-cdn.com')) return url; // ✅ ADD THIS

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
  
class XvideosProvider extends Provider {    
  
  constructor() {    
    super('https://www.xvideos.com', 'xvideos', 50);    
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
  const page = Math.floor(skip / 48);

  const u = new URL(url);

  // ✅ SEARCH / GENRE (detect via ?k=)
  if (u.searchParams.has('k')) {
    u.searchParams.set('p', page);
    return u.toString();
  }

  // ✅ HOMEPAGE
  if (url === this.baseUrl || url === `${this.baseUrl}/`) {
    return page === 0
      ? this.baseUrl
      : `${this.baseUrl}/new/${page}`;
  }

  // ✅ FALLBACK (safety)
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

  // fallback: try to guess from known range (1–30)
  if (!resolved) {
    // pick middle frame (best visual usually)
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
      posterShape: 'landscape' // 👈 ADD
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
  
const videoSources = [
  {
    format: 'HLS',
    label: 'HLS',
    match: html.match(REGEX.videoHLS),
  },
  {
    format: 'MP4',
    label: 'High',
    match: html.match(REGEX.videoHigh),
  },
  {
    format: 'MP4',
    label: 'Low',
    match: html.match(REGEX.videoLow),
  },
]
  .filter(source => source.match?.[1])
  .map(source => {
    try {
      const url = new URL(
        this.cleanUrl(source.match[1]),
        id
      );

      if (!['http:', 'https:'].includes(url.protocol)) {
        return null;
      }

      return {
        url: url.href,
        format: source.format,
        label: source.label,
      };
    } catch {
      return null;
    }
  })
  .filter(Boolean);

let videoPageUrl =
  videoSources[0]?.url || jsonContentUrl || null;

if (videoPageUrl) {
  try {
    videoPageUrl = new URL(
      this.cleanUrl(videoPageUrl),
      id
    ).href;
  } catch {
    videoPageUrl = null;
  }
}  
  
const isBroken =
  !videoPageUrl &&
  !jsonContentUrl &&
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
      posterShape: 'landscape', // 👈 ADD
      genres: []
    }
  ),
  videoPageUrl: null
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
    posterShape: 'landscape', // 👈 ADD
    genres
  }
);  
  
  logger.debug({ videoPageUrl, poster }, 'XVideos FINAL extraction');  
  
  return {
  metaResponse,
  videoPageUrl,
  videoSources,
};  
}    
  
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

  if (!metaData) {
    return { streams: [] };
  }

  // Use every source extracted from the player.
  // Retain the JSON-LD fallback if player URLs are unavailable.
  const sources = metaData.videoSources?.length
    ? metaData.videoSources
    : metaData.videoPageUrl
      ? [{
          url: metaData.videoPageUrl,
          format: 'UNKNOWN',
          label: 'Source',
        }]
      : [];

  if (!sources.length) {
    return { streams: [] };
  }

  logger.debug({
    sourceCount: sources.length,
    formats: sources.map(source => source.format),
  }, 'XVideos available source formats');

  // Resolve every source independently.
  const results = await Promise.all(
    sources.map(async source => {
      try {
        const result = await super.getStreams({
          videoPageUrl: source.url,
        });

        return (result?.streams || []).map(stream => {
          if (source.format === 'MP4') {
            return {
              ...stream,
              name: `XVideos ${source.label} MP4`,
            };
          }

          if (source.format === 'HLS') {
            const quality = stream.resolution || stream.name || 'HLS';

            return {
              ...stream,
              name: `XVideos ${quality} HLS`,
            };
          }

          return stream;
        });
      } catch (error) {
        logger.warn({
          format: source.format,
          error: error.message,
        }, 'XVideos source extraction failed');

        return [];
      }
    })
  );

  // Combine results and remove duplicate URLs.
  const seen = new Set();

  const streams = results
    .flat()
    .filter(stream => {
      if (!stream?.url || seen.has(stream.url)) {
        return false;
      }

      seen.add(stream.url);
      return true;
    });

  // Rank streams using actual HLS metadata when available.
  // Do not invent resolutions for direct MP4 sources.
  streams.sort((a, b) => {
    const heightA = Number(a.height) || 0;
    const heightB = Number(b.height) || 0;

    if (heightA !== heightB) {
      return heightB - heightA;
    }

    const bandwidthA = Number(a.bandwidth) || 0;
    const bandwidthB = Number(b.bandwidth) || 0;

    return bandwidthB - bandwidthA;
  });

  logger.info({
    totalStreams: streams.length,
    resolutions: streams.map(stream => stream.resolution || 'unknown'),
    names: streams.map(stream => stream.name),
  }, 'XVideos final streams');

  return { streams };
}    
  
      
}    
  
module.exports = XvideosProvider.create;