const axios = require('axios');    
const { load } = require('cheerio');    
const logger = require('../logger');    
const { meta } = require('../model');    
const Provider = require('./provider');    

const DEFAULT_POSTER = 'https://www.freepornvideos.xxx/favicon.ico';    

const HTML_TTL = 1000 * 60 * 5;    
const META_TTL = 1000 * 60 * 5;    
// 🌟 INCREASED TTL: Cloudflare tokens typically last between 1 to 24 hours. 
// Let's trust it for up to 6 hours before manually triggering a soft refresh.
const SESSION_TTL = 1000 * 60 * 60 * 6;    

const htmlCache = new Map();    
const metaCache = new Map();    
const inFlight = new Map();    

// ✅ Dynamic storage profile maps directly to FlareSolverr solutions
const sessionStore = {    
  cookies: '',    
  userAgent: '',    
  created: 0    
};    

// 🔒 THE SOLUTION LOCK: Keeps concurrent calls from spamming FlareSolverr concurrently
let flareSolverrLockPromise = null;

const QUALITY_REGEX = /(\d{3,4})[pm]?\.mp4/i;    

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

const extractCookies = (cookies = []) =>    
  cookies    
    .map((c) => `${c.name}=${c.value}`)    
    .join('; ');    

class FreePornVideosProvider extends Provider {    
  constructor() {    
    super(    
      'https://www.freepornvideos.xxx',    
      'freepornvideos',    
      24    
    );    
  }    

  static create() {    
    return new FreePornVideosProvider();    
  }    

  normalizeUrl(url) {    
    if (!url) return null;    

    if (url.startsWith('//')) {    
      return `https:${url}`;    
    }    

    if (url.startsWith('/')) {    
      return `${this.baseUrl}${url}`;    
    }    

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

    const promise = (async () => {    
      try {    
        logger.info({ url }, 'Fetching FreePornVideos page');    
        let html;    

        if (!process.env.FLARESOLVERR_URL) {    
          throw new Error('No FlareSolverr configured');    
        }    

        const flareUrl = `${process.env.FLARESOLVERR_URL.replace(/\/$/, '')}/v1`;    

        // If a request is already running, wait for it to clear so we can reuse the active session state
        if (flareSolverrLockPromise) {
          logger.info('Waiting on existing FlareSolverr generation lock...');
          await flareSolverrLockPromise;
        }

        // Instantiate structural execution lock rule
        flareSolverrLockPromise = (async () => {
          logger.info({ flareSolverr: flareUrl }, 'Executing proxy fetch request through FlareSolverr');    

          // We use request.get but force FlareSolverr to reuse its background 'stremio_session' profile context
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

          if (!response.data || !response.data.solution || !response.data.solution.response) {    
            throw new Error('Invalid or unreadable FlareSolverr response payload structural profile');    
          }    

          return response.data.solution.response;
        })();

        try {
          html = await flareSolverrLockPromise;
        } catch (flareErr) {
          logger.error({ msg: flareErr.message }, 'FlareSolverr execution proxy roundtrip failed');
          throw flareErr;
        } finally {
          // Instantly clear lock state control flag for the next awaiting concurrent request item
          flareSolverrLockPromise = null;
        }

        if (!html || html.length < 5000) {    
          throw new Error('Invalid or blocked HTML payload returned from proxy');    
        }    

        // Cache valid HTML responses securely
        htmlCache.set(url, {    
          data: html,    
          time: Date.now()    
        });    

        if (htmlCache.size > 300) {    
          const firstKey = htmlCache.keys().next().value;    
          htmlCache.delete(firstKey);    
        }    

        return html;    
      } catch (error) {    
        logger.error(    
          {    
            url,    
            message: error.message,    
            status: error.response?.status    
          },    
          'FreePornVideos fetch failed'    
        );    
        throw error;    
      } finally {    
        inFlight.delete(url);    
      }    
    })();    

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

    if (!genre || genre === 'Latest Updates') {    
      return `${this.baseUrl}/latest-updates/`;    
    }    

    if (genre === 'Most Popular') {    
      return `${this.baseUrl}/most-popular/`;    
    }    

    if (genre === 'Top Rated') {    
      return `${this.baseUrl}/top-rated/`;    
    }    

    const network = NETWORKS.find(    
      ([name]) => name.toLowerCase() === genre.toLowerCase()    
    );    

    if (network) {    
      return `${this.baseUrl}/networks/${network[1]}/`;    
    }    

    return this.getInitialUrl();    
  }    

  handlePagination(url, { extra: { skip = 0 } }) {    
    const page = Math.floor(skip / 24) + 1;    

    if (page <= 1) {    
      return url;    
    }    

    return url.replace(/\/?$/, `/${page}/`);    
  }    

  getCatalogMetas(html) {    
    const $ = load(html);    

    logger.info(    
      { videoLinks: $('a[href*="/videos/"]').length },    
      'Video link count'    
    );    

    const metas = [];    
    const seen = new Set();    

    $('a[href*="/videos/"]').each((_, el) => {    
      const link = $(el);    
      const href = link.attr('href');    

      if (!href) return;    

      const id = this.normalizeUrl(href).split('?')[0].replace(/\/$/, '');    

      if (seen.has(id)) return;    
      seen.add(id);    

      const container =    
        link.closest('.item') ||    
        link.closest('.thumb') ||    
        link.parent();    

      let title =    
        link.attr('title') ||    
        link.find('img').attr('alt') ||    
        container.find('.title').text() ||    
        container.find('h2').text() ||    
        container.find('h3').text() ||    
        'Video';    

      title = cleanTitle(title);    

      let poster =    
        link.find('img').attr('data-webp') ||    
        link.find('img').attr('data-src') ||    
        link.find('img').attr('src') ||    
        link.find('img').attr('data-original');    

      poster = this.normalizeUrl(poster) || DEFAULT_POSTER;    

      metas.push(    
        new meta.MetaPreview(id, Provider.TYPE, title, poster, {    
          posterShape: 'landscape'    
        })    
      );    
    });    

    logger.info({ count: metas.length }, 'FreePornVideos catalog parsed');    
    return metas;    
  }    

  async getMetadata(args) {    
    const cached = metaCache.get(args.id);    

    if (cached && Date.now() - cached.time < META_TTL) {    
      return cached.data.metaResponse;    
    }    

    const html = await this.fetchHtml(args.id);    
    const parsed = this.parseVideoPage({ id: args.id, html });    

    metaCache.set(args.id, {    
      data: parsed,    
      time: Date.now()    
    });    

    if (metaCache.size > 300) {    
      const firstKey = metaCache.keys().next().value;    
      metaCache.delete(firstKey);    
    }    

    return parsed.metaResponse;    
  }    

  parseVideoPage({ id, html }) {    
    const $ = load(html);    

    const title =    
      $('meta[property="og:title"]').attr('content') ||    
      $('title').text() ||    
      'Video';    

    const description = $('meta[name="description"]').attr('content') || '';    

    const poster =    
      this.normalizeUrl($('meta[property="og:image"]').attr('content')) || DEFAULT_POSTER;    

    const genres = [];    
    const links = [];    

    $('a[href*="/categories/"]').each((_, el) => {    
      const text = $(el).text().trim();    
      const href = $(el).attr('href');    

      if (!text || !href) return;    
      if (!genres.includes(text)) genres.push(text);    

      links.push(new meta.MetaLink(text, 'Genre', this.normalizeUrl(href)));    
    });    

    const studios = [];    

    $('a[href*="/networks/"]').each((_, el) => {    
      const text = $(el).text().trim();    
      const href = $(el).attr('href');    

      if (!text || !href) return;    
      if (!studios.includes(text)) studios.push(text);    

      links.push(new meta.MetaLink(text, 'Studio', this.normalizeUrl(href)));    
    });    

    const streamMap = new Map();    
    const patterns = [    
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

    for (const pattern of patterns) {    
      const matches = html.match(pattern) || [];    

      for (let url of matches) {    
        url = url    
          .replace(/\\u002F/g, '/')    
          .replace(/\\\//g, '/')    
          .replace(/&amp;/g, '&');    

        if (!url.startsWith('http')) continue;    
        if (url.includes('/get_file/')) continue;    

        let quality = 'unknown';    
        const qualityMatch = url.match(QUALITY_REGEX);    

        if (qualityMatch) {    
          quality = `${qualityMatch[1]}p`;    
        }    

        if (url.includes('.m3u8')) {    
          quality = 'auto';    
        }    

        if (!streamMap.has(quality)) {    
          streamMap.set(quality, url);    
        }    
      }    
    }    

    const streams = [];    

    for (const [quality, url] of streamMap.entries()) {    
      streams.push({    
        name: `FreePornVideos ${quality}`,    
        title: cleanTitle(title),    
        quality,    
        url,    
        behaviorHints: {    
          bingeGroup: 'freepornvideos',    
          notWebReady: false    
        }    
      });    
    }    

    streams.sort((a, b) => {    
      const getQ = (q) => {    
        if (q === 'auto') return -1;    
        return parseInt(q) || 0;    
      };    
      return getQ(b.quality) - getQ(a.quality);    
    });    

    const metaResponse =    
      new meta.MetaResponse(id, Provider.TYPE, cleanTitle(title), {    
        description,    
        background: poster,    
        poster,    
        posterShape: 'landscape',    
        genres: [...genres, ...studios],    
        links    
      });    

    logger.info(    
      {    
        id,    
        title: cleanTitle(title),    
        poster,    
        genres: genres.length,    
        studios: studios.length,    
        streams: streamMap.size,    
        descriptionLength: description.length    
      },    
      'Parsed metadata'    
    );    

    return { metaResponse, streams };    
  }    

  async processStreams({ id }) {    
    let cached = metaCache.get(id);    
    let parsed;    

    if (cached && Date.now() - cached.time < META_TTL) {    
      parsed = cached.data;    
    } else {    
      const html = await this.fetchHtml(id);    
      parsed = this.parseVideoPage({ id, html });    

      metaCache.set(id, {    
        data: parsed,    
        time: Date.now()    
      });    
    }    

    if (!parsed.streams || !parsed.streams.length) {    
      logger.warn({ id }, 'No streams extracted');    
      return { streams: [] };    
    }    

    return {    
      streams: parsed.streams.map((stream) => ({    
        title: stream.name,    
        url: stream.url,    
        quality: stream.quality,    
        name: stream.name,    
        behaviorHints: {    
          bingeGroup: 'freepornvideos',    
          notWebReady: false    
        }    
      }))    
    };    
  }    
}    

module.exports = FreePornVideosProvider.create;
