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

// fallback from inline html
if (!safeThumb) {
  const htmlBlock = $div.html();
  const match = htmlBlock.match(/thumb_url":"(https:[^"]+)"/);

  if (match) {
    safeThumb = match[1].replace(/\\\//g, '/');
  }
}

// 🔥 FINAL BULLETPROOF FALLBACK
if (!safeThumb) {
  // try to build from video id
  const match = id.match(/video\.([^/]+)/);
  if (match) {
    safeThumb = `https://thumb-cdn77.xvideos-cdn.com/${match[1]}/xv_15_t.jpg`;
  } else {
    safeThumb = 'https://thumb-cdn77.xvideos-cdn.com/default.jpg';
  }
}

// 🔥 normalize ALWAYS
safeThumb = safeThumb
  .replace('thumbs-gcore', 'thumb-cdn77')
  .replace(/thumb-cdn\d+/g, 'thumb-cdn77')
  .replace(/\.avif/g, '.jpg');  
  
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
     REGEX EXTRACTORS
  ========================= */
  const extract = (regex) => {
    const m = regex.exec(html);
    return m ? m[1].replace(/\\\//g, '/') : '';
  };

  const regexVideoHLS = /html5player\.setVideoHLS\(['"]([^'"]+)['"]\)/;
  const regexVideoHigh = /html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/;
  const regexVideoLow = /html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/;

  const regexThumb169 = /html5player\.setThumbUrl169\(['"]([^'"]+)['"]\)/;
  const regexThumb = /html5player\.setThumbUrl\(['"]([^'"]+)['"]\)/;

  // 🔥 CDN / AVIF fallback (your missing case)
  const regexThumbCdn = /https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.avif/;

  // 🔥 slide preview fallback
  const regexThumbSlide = /https:\/\/thumb(?:-cdn\d+)?\.xvideos-cdn\.com\/[^'"]+xv_\d+_t\.jpg/;

  /* =========================
     VIDEO URL
  ========================= */
  let videoPageUrl =
    extract(regexVideoHLS) ||
    extract(regexVideoHigh) ||
    extract(regexVideoLow);

  /* =========================
     META TAGS
  ========================= */
  const metaMap = {};
  $('meta').each((i, e) => {
    const attribs = e.attribs;
    metaMap[attribs.name || attribs.property] = attribs.content;
  });

  /* =========================
     BACKGROUND (LOW PRIORITY)
  ========================= */
  let background =
    extract(regexThumb169) ||
    extract(regexThumb) ||
    metaMap['og:image'] ||
    null;

  /* =========================
     POSTER (HIGH PRIORITY)
  ========================= */
  let poster = null;

  // 1️⃣ upgrade known thumbs169 → large
  if (background && background.includes('thumbs169')) {
    poster = background.replace('thumbs169', 'thumbs169l');
  }

  // 2️⃣ use background if already good
  if (!poster && background) {
    poster = background;
  }

  // 3️⃣ 🔥 AVIF CDN (YOUR MAIN FIX)
  if (!poster) {
    const match = html.match(regexThumbCdn);
    if (match) {
      poster = match[0];
    }
  }

  // 4️⃣ slide preview fallback (last resort)
  if (!poster) {
    const match = html.match(regexThumbSlide);
    if (match) {
      poster = match[0];
    }
  }

  // 5️⃣ final sanity cleanup
  if (poster && poster.startsWith('//')) {
    poster = 'https:' + poster;
  }

  /* =========================
     GENRES
  ========================= */
  const genres =
    metaMap['keywords']
      ? metaMap['keywords'].split(',').map(g => g.trim())
      : [];


/* =========================
   🔥 POSTER SELECTION (SMART + SAFE)
========================= */

let posterCandidates = [];

/* =========================
   1️⃣ OG + HTML sources
========================= */
if (background) posterCandidates.push(background);
if (metaMap['og:image']) posterCandidates.push(metaMap['og:image']);

/* =========================
   2️⃣ HTML embedded video thumbs
========================= */
const extractAll = (regex) => {
  const m = html.match(regex);
  return m ? m[1] || m[0] : null;
};

const thumb169 = extractAll(regexThumb169);
const thumbDefault = extractAll(regexThumb);

if (thumb169) posterCandidates.push(thumb169);
if (thumbDefault) posterCandidates.push(thumbDefault);

/* =========================
   3️⃣ CDN fallbacks (SAFE BOTH t + p)
========================= */
const allCdnMatches = [
  ...(html.match(/https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_t\.jpg/g) || []),
  ...(html.match(/https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.jpg/g) || []),
  ...(html.match(/https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.avif/g) || [])
];

posterCandidates.push(...allCdnMatches);

/* =========================
   4️⃣ CLEAN + NORMALIZE (NO LOSS)
========================= */
posterCandidates = posterCandidates
  .filter(Boolean)
  .map(url => {
    if (url.startsWith('//')) url = 'https:' + url;

    return url
      .replace('thumbs-gcore', 'thumb-cdn77')
      .replace(/thumb-cdn\d+/g, 'thumb-cdn77');
  });

/* =========================
   5️⃣ SMART PRIORITY (FIXED)
   NEVER force removal of _p or _t
========================= */
const score = (url) => {
  if (url.includes('_t.')) return 100;   // BEST stable thumbnail
  if (url.includes('_169')) return 80;
  if (url.includes('_p.')) return 60;    // preview ok if needed
  if (url.includes('og:image')) return 50;
  return 10;
};

poster = posterCandidates
  .sort((a, b) => score(b) - score(a))[0];

/* =========================
   6️⃣ FINAL FALLBACK ONLY
========================= */
if (!poster) {
  poster = 'https://thumb-cdn77.xvideos-cdn.com/default.jpg';
}

  /* =========================
     META RESPONSE
  ========================= */
  const metaResponse = new meta.MetaResponse(
    id,
    Provider.TYPE,
    metaMap['og:title'] || 'XVideos Video',
    {
      links,
      description: metaMap['description'],
      background,
      poster,
      genres
    }
  );

  logger.debug({ videoPageUrl, poster }, 'XVideos FINAL extraction');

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