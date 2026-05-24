const axios = require('axios');    
const { load } = require('cheerio');    
const logger = require('../logger');    
const { meta } = require('../model');    
const Provider = require('./provider');    

const DEFAULT_POSTER = 'https://www.freepornvideos.xxx/favicon.ico';    

// 🚀 OPTIMIZATION: Extended TTLs significantly to reduce FlareSolverr load
const HTML_TTL = 1000 * 60 * 60; // 1 Hour for page HTML
const META_TTL = 1000 * 60 * 60 * 24; // 24 Hours for extracted video streams
const MAX_CACHE_SIZE = 1000;

const htmlCache = new Map();    
const metaCache = new Map();    
const inFlight = new Map();    

// 🔒 THE TRUE QUEUE: Chains requests sequentially to protect Render's 512MB RAM limit
let flareSolverrQueue = Promise.resolve();

// 🚀 OPTIMIZATION: Pre-compiled regexes save CPU cycles during parsing
const QUALITY_REGEX = /(\d{3,4})[pm]?\.mp4/i;    
const URL_PATTERNS = [    
  /https?:\/\/[^'"\\\s]+?_2160m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?_1440m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?_1080m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?_720m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?_480m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?_360m?\.mp4[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?\.m3u8[^'"\\\s]*/gi,    
  /https?:\/\/[^'"\\\s]+?fpvcdn\.com[^'"\\\s]+/gi,    
  /https?:\/\/[^'"\\\s]+?ahcdn\.com[^'"\\\s]+/gi    
];

const NETWORKS = [    
  ['Brazzers', 'brazzers-com'],    
  ['NewSensations', 'newsensations-com'],    
  ['ItsPOV', 'it-s-pov'],    
  ['FakeHub', 'fakehub'],    
  ['MYLF', 'mylf-com'],    
  ['Evil Angel', 'evil-angel'],    
  ['Hentaied', 'hentaied-com'],    
  ['Adult Time', 'adult-time'],    
  ['Nubiles', 'nubiles-porn-com'],    
  ['Mofos', 'mofos-com'],    
  ['Tushy', 'tushy-com'],    
  ['Woodman Casting X', 'woodman-casting-x'],    
  ['TeamSkeet', 'teamskeet-com'],    
  ['XEmpire', 'xempire'],    
  ['BangBros', 'bangbros'],    
  ['SexyHub', 'sexyhub-com'],    
  ['Family Strokes', 'family-strokes'],    
  ['Naughty America', 'naughtyamerica-com']    
];    

const cleanTitle = (title = '') =>    
  title    
    .replace(/free porn videos/gi, '')    
    .replace(/\s+/g, ' ')    
    .trim();    

class FreePornVideosProvider extends Provider {    
  constructor() {    
    super('https://www.freepornvideos.xxx', 'freepornvideos', 24);    
  }    

  static create() {    
    return new FreePornVideosProvider();    
  }    

  normalizeUrl(url) {    
    if (!url) return null;    
    if (url.startsWith('//')) return `https:${url}`;    
    if (url.startsWith('/')) return `${this.baseUrl}${url}`;    
    return url;    
  }    

  async fetchHtml(url) {    
    const cached = htmlCache.get(url);    

    if (cached && Date.now() - cached.time < HTML_TTL) {    
      return cached.data;    
    }    

    if (inFlight.has(url)) {    
      return inFlight.get(url);    
    }    

    const executeFetch = async () => {
      logger.info({ url }, 'Fetching FreePornVideos page');    

      if (!process.env.FLARESOLVERR_URL) {    
        throw new Error('No FlareSolverr configured');    
      }    

      const flareUrl = `${process.env.FLARESOLVERR_URL.replace(/\/$/, '')}/v1`;    
      logger.info({ flareSolverr: flareUrl }, 'Executing proxy fetch request through FlareSolverr');    

      const response = await axios.post(    
        flareUrl,    
        {    
          cmd: 'request.get',    
          url,
          session: 'stremio_session',
          maxTimeout: 60000    
        },    
        {    
          headers: { 'Content-Type': 'application/json' },    
          timeout: 75000    
        }    
      );    

      if (!response.data?.solution?.response) {    
        throw new Error('Invalid or unreadable FlareSolverr response payload');    
      }    

      const html = response.data.solution.response;

      if (!html || html.length < 5000) {    
        throw new Error('Invalid or blocked HTML payload returned from proxy');    
      }    

      htmlCache.set(url, { data: html, time: Date.now() });    

      if (htmlCache.size > MAX_CACHE_SIZE) {    
        htmlCache.delete(htmlCache.keys().next().value);    
      }    

      return html;
    };

    // 🚀 OPTIMIZATION: Push task to the back of the queue to prevent multi-tab container crashes
    const promise = new Promise((resolve, reject) => {
      flareSolverrQueue = flareSolverrQueue
        .then(() => executeFetch())
        .then(resolve)
        .catch((err) => {
          logger.error({ url, message: err.message }, 'FreePornVideos fetch failed');
          reject(err);
        })
        .finally(() => {
          inFlight.delete(url);
        });
    });

    inFlight.set(url, promise);    
    return promise;    
  }

  getInitialUrl() {    
    return `${this.baseUrl}/latest-updates/`;    
  }    

  handleSearch({ extra: { search } }) {    
    return `${this.baseUrl}/search/${encodeURIComponent(search)}/`;    
  }    

  handleGenre(args) {    
    const genre = args.extra.genre;    
    if (!genre || genre === 'Latest Updates') return `${this.baseUrl}/latest-updates/`;    
    if (genre === 'Most Popular') return `${this.baseUrl}/most-popular/`;    
    if (genre === 'Top Rated') return `${this.baseUrl}/top-rated/`;    

    const network = NETWORKS.find(([name]) => name.toLowerCase() === genre.toLowerCase());    
    if (network) return `${this.baseUrl}/networks/${network[1]}/`;    

    return this.getInitialUrl();    
  }    

  handlePagination(url, { extra: { skip = 0 } }) {    
    const page = Math.floor(skip / 24) + 1;    
    if (page <= 1) return url;    
    return url.replace(/\/?$/, `/${page}/`);    
  }    

  getCatalogMetas(html) {    
    const $ = load(html);    
    const metas = [];    
    const seen = new Set();    

    $('a[href*="/videos/"]').each((_, el) => {    
      const link = $(el);    
      const href = link.attr('href');    
      if (!href) return;    

      // 🛠️ BUGFIX: Preserving the trailing slash for adult site routing
      let id = this.normalizeUrl(href).split('?')[0];    
      if (!id.endsWith('/')) id += '/';

      if (seen.has(id)) return;    
      seen.add(id);    

      const container = link.closest('.item') || link.closest('.thumb') || link.parent();    

      let title =    
        link.attr('title') ||    
        link.find('img').attr('alt') ||    
        container.find('.title').text() ||    
        container.find('h2').text() ||    
        container.find('h3').text() ||    
        'Video';    

      let poster =    
        link.find('img').attr('data-webp') ||    
        link.find('img').attr('data-src') ||    
        link.find('img').attr('src') ||    
        link.find('img').attr('data-original');    

      metas.push(    
        new meta.MetaPreview(id, Provider.TYPE, cleanTitle(title), this.normalizeUrl(poster) || DEFAULT_POSTER, {    
          posterShape: 'landscape'    
        })    
      );    
    });    

    logger.info({ count: metas.length }, 'FreePornVideos catalog parsed');    
    return metas;    
  }    

  async getMetadata(args) {  
    // 🛠️ BUGFIX: Safety check for trailing slash on incoming requests  
    const videoUrl = args.id.endsWith('/') ? args.id : `${args.id}/`;

    const cached = metaCache.get(videoUrl);    
    if (cached && Date.now() - cached.time < META_TTL) {    
      return cached.data.metaResponse;    
    }    

    const html = await this.fetchHtml(videoUrl);    
    const parsed = this.parseVideoPage({ id: videoUrl, html });    

    metaCache.set(videoUrl, { data: parsed, time: Date.now() });    
    if (metaCache.size > MAX_CACHE_SIZE) metaCache.delete(metaCache.keys().next().value);    

    return parsed.metaResponse;    
  }    

  parseVideoPage({ id, html }) {    
    const $ = load(html);    

    const title = $('meta[property="og:title"]').attr('content') || $('title').text() || 'Video';    
    const description = $('meta[name="description"]').attr('content') || '';    
    const poster = this.normalizeUrl($('meta[property="og:image"]').attr('content')) || DEFAULT_POSTER;    

    const genres = [];    
    const links = [];    
    $('a[href*="/categories/"]').each((_, el) => {    
      const text = $(el).text().trim();    
      const href = $(el).attr('href');    
      if (text && href) {
        if (!genres.includes(text)) genres.push(text);    
        links.push(new meta.MetaLink(text, 'Genre', this.normalizeUrl(href)));    
      }
    });    

    const studios = [];    
    $('a[href*="/networks/"]').each((_, el) => {    
      const text = $(el).text().trim();    
      const href = $(el).attr('href');    
      if (text && href) {
        if (!studios.includes(text)) studios.push(text);    
        links.push(new meta.MetaLink(text, 'Studio', this.normalizeUrl(href)));    
      }
    });    

    const streamMap = new Map();    

    for (const pattern of URL_PATTERNS) {    
      const matches = html.match(pattern) || [];    
      for (let url of matches) {    
        url = url.replace(/\\u002F/g, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');    

        if (!url.startsWith('http') || url.includes('/get_file/')) continue;    

        let quality = 'unknown';    
        const qualityMatch = url.match(QUALITY_REGEX);    
        if (qualityMatch) quality = `${qualityMatch[1]}p`;    
        if (url.includes('.m3u8')) quality = 'auto';    

        if (!streamMap.has(quality)) streamMap.set(quality, url);    
      }    
    }    

    const streams = Array.from(streamMap.entries()).map(([quality, url]) => ({    
      name: `FreePornVideos ${quality}`,    
      title: cleanTitle(title),    
      quality,    
      url,    
      behaviorHints: { bingeGroup: 'freepornvideos', notWebReady: false }    
    }));

    streams.sort((a, b) => {    
      const getQ = (q) => q === 'auto' ? -1 : (parseInt(q) || 0);    
      return getQ(b.quality) - getQ(a.quality);    
    });    

    const metaResponse = new meta.MetaResponse(id, Provider.TYPE, cleanTitle(title), {    
      description,    
      background: poster,    
      poster,    
      posterShape: 'landscape',    
      genres: [...genres, ...studios],    
      links    
    });    

    logger.info({ id, streams: streamMap.size }, 'Parsed metadata');    
    return { metaResponse, streams };    
  }    

  async processStreams({ id }) {  
    // 🛠️ BUGFIX: Safety check for trailing slash  
    const videoUrl = id.endsWith('/') ? id : `${id}/`;

    let cached = metaCache.get(videoUrl);    
    let parsed;    

    if (cached && Date.now() - cached.time < META_TTL) {    
      parsed = cached.data;    
    } else {    
      const html = await this.fetchHtml(videoUrl);    
      parsed = this.parseVideoPage({ id: videoUrl, html });    
      metaCache.set(videoUrl, { data: parsed, time: Date.now() });    
    }    

    if (!parsed.streams || !parsed.streams.length) {    
      logger.warn({ id: videoUrl }, 'No streams extracted');    
      return { streams: [] };    
    }    

    return { streams: parsed.streams };    
  }    
}    

module.exports = FreePornVideosProvider.create;
