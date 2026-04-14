const { load } = require('cheerio');    
const logger = require('../logger');    
const { meta } = require('../model');    
const Provider = require('./provider');  
  
const DEFAULT_POSTER =  
  'https://thumb-cdn77.xvideos-cdn.com/default.jpg';  
  
const cleanTitle = (title = '') =>  
  title  
    .replace(/^xvideos\s*video\s*/i, '')  
    .replace(/^xvideos\s*/i, '')  
    .trim();  
  
const normalizeUrl = (url) => {
  if (!url || typeof url !== 'string') return undefined;

  return url
    .replace(/^\/\//, 'https://')

    // unify ALL thumb CDNs
    .replace(/thumbs?-cdn\d+\.xvideos-cdn\.com/, 'thumb-cdn77.xvideos-cdn.com')
    
    .replace(/thumbs\d*\.xvideos-cdn\.com/, 'thumb-cdn77.xvideos-cdn.com');
};

const resolvePoster = (url) => {
  console.log('--- RESOLVE POSTER START ---');
  console.log('input:', url);

  if (!url) {
    console.log('❌ no url → DEFAULT');
    return DEFAULT_POSTER;
  }

  url = normalizeUrl(url);
  console.log('after normalize:', url);

  if (!url) {
    console.log('❌ normalize failed → DEFAULT');
    return DEFAULT_POSTER;
  }

  // ✅ AVIF → JPG (keep SAME frame number)
  if (url.includes('.avif')) {
    console.log('⚠️ AVIF detected, converting...');
    url = url
      .replace(/xv_(\d+)_p\.avif/, 'xv_$1_t.jpg')
      .replace(/\.avif$/, '.jpg'); // fallback
  }

  // ❌ DO NOT force frame like xv_25 anymore
  // ❌ REMOVE this line completely:
  // url = url.replace(/xv_\d+_t\.jpg/, 'xv_25_t.jpg');

  // ✅ force CDN consistency
  if (!url.includes('thumb-cdn77')) {
    console.log('🌐 forcing CDN');
    url = url.replace(/https:\/\/[^/]+/, 'https://thumb-cdn77.xvideos-cdn.com');
  }

  // ❌ invalid cases
  if (
    !url.startsWith('http') ||
    url.includes('lightbox') ||
    url.includes('default')
  ) {
    console.log('❌ invalid → DEFAULT');
    return DEFAULT_POSTER;
  }

  console.log('✅ FINAL POSTER:', url);
  console.log('--- RESOLVE POSTER END ---');

  return url;
};

  
  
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
  
    let thumb =
  img.attr('data-thumb_url169') ||
  img.attr('data-thumb_url') ||
  img.attr('data-thumb') ||
  img.attr('data-src') ||
  img.attr('src');

console.log('--- CATALOG POSTER DEBUG ---');
console.log('raw thumb:', thumb);

thumb = resolvePoster(thumb);

console.log('final thumb:', thumb);  
  
    let titleRaw =  
  $(el).attr('title') ||  
  $(el).find('img').attr('alt') ||  
  $(el).closest('div.thumb-block')  
    .find('.thumb-under p > a')  
    .attr('title') ||  
  $(el).closest('div.thumb-block')  
    .find('.thumb-under p > a')  
    .text() ||  
  'Video';  
  
    metadatas.push(  
      new meta.MetaPreview(  
        id,  
        Provider.TYPE,  
        cleanTitle(titleRaw),  
        thumb  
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
  
const hasVideoSources =  
  /html5player\.setVideo(HLS|UrlHigh|UrlLow)\(/.test(html);  
  
let jsonContentUrl = null;  
  
try {  
  const json = JSON.parse(  
    $('script[type="application/ld+json"]').first().text()  
  );  
  jsonContentUrl = json?.contentUrl || null;  
} catch (e) {}  
  
const hasVideo =  
  /html5player\.setVideo(HLS|UrlHigh|UrlLow)\(/.test(html);  
  
const isBroken =  
  !hasVideoSources &&  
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
  const regexThumbCdn = /(https:\/\/thumb-cdn\d+\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.avif)/;  
  
  // 🔥 slide preview fallback  
  const regexThumbSlide = /(https:\/\/thumb(?:-cdn\d+)?\.xvideos-cdn\.com\/[^'"]+xv_\d+_t\.jpg)/;  
  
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
console.log('--- BACKGROUND DEBUG ---');  
console.log('thumb169:', extract(regexThumb169));  
console.log('thumb:', extract(regexThumb));  
console.log('og:image:', metaMap['og:image']);  
console.log('FINAL background:', background);

console.log('--- POSTER DEBUG ---');
console.log('og:image:', metaMap['og:image']);
console.log('slide:', extract(regexThumbSlide));
console.log('thumb169:', extract(regexThumb169));
console.log('thumb:', extract(regexThumb));  
  
  let poster = resolvePoster(
  metaMap['og:image'] ||
  extract(regexThumbSlide) ||
  extract(regexThumb169) ||
  extract(regexThumb)
);
console.log('FINAL poster:', poster);  
  
  /* =========================  
     GENRES  
  ========================= */  
  const genres =  
    metaMap['keywords']  
      ? metaMap['keywords'].split(',').map(g => g.trim())  
      : [];  
  
  
  /* =========================  
     META RESPONSE  
  ========================= */  
  const metaResponse = new meta.MetaResponse(  
  id,  
  Provider.TYPE,  
  cleanTitle(metaMap['og:title'] || 'Video'),  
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