const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const DEFAULT_POSTER =
  'https://www.freepornvideos.xxx/favicon.ico';

const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;

const htmlCache = new Map();
const metaCache = new Map();
const inFlight = new Map();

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

const jar = new CookieJar();
const client = wrapper(axios.create({
  jar,
  withCredentials: true,
  timeout: 70000,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9'
  }
}));

let sessionExpires = 0;
let sessionLock = null;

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

    if (url.startsWith('//')) return `https:${url}`;
    if (url.startsWith('/')) return `${this.baseUrl}${url}`;

    return url;
  }

  // ----------------------------
  // SESSION BOOTSTRAP (FlareSolverr)
  // ----------------------------
  async ensureSession() {
    const now = Date.now();

    if (sessionExpires && now < sessionExpires) {
      return;
    }

    if (sessionLock) return sessionLock;

    sessionLock = (async () => {
      try {
        logger.info('Refreshing Cloudflare session via FlareSolverr');

        const flareUrl =
          `${process.env.FLARESOLVERR_URL.replace(/\/$/, '')}/v1`;

        const res = await axios.post(
          flareUrl,
          {
            cmd: 'request.get',
            url: this.baseUrl,
            maxTimeout: 60000
          },
          {
            headers: { 'Content-Type': 'application/json' },
            timeout: 70000
          }
        );

        const cookies = res.data?.solution?.cookies || [];

        // IMPORTANT: store cookies into jar (NOT string)
        await Promise.all(
          cookies.map(c =>
            jar.setCookie(
              `${c.name}=${c.value}; Domain=.freepornvideos.xxx; Path=/`,
              this.baseUrl
            )
          )
        );

        // compute expiry safely
        const expires =
          cookies
            .filter(c => c.expires)
            .map(c => c.expires * 1000);

        sessionExpires =
          expires.length
            ? Math.min(...expires)
            : now + 1000 * 60 * 30; // fallback 30 min

        logger.info(
          { cookieCount: cookies.length, sessionExpires },
          'Cloudflare session established'
        );
      } catch (err) {
        logger.warn(
          { error: err.message },
          'Session bootstrap failed'
        );

        sessionExpires = 0;
        throw err;
      } finally {
        sessionLock = null;
      }
    })();

    return sessionLock;
  }

  // ----------------------------
  // FETCH HTML (session-aware)
  // ----------------------------
  async fetchHtml(url) {
    const cached = htmlCache.get(url);

    if (cached && Date.now() - cached.time < HTML_TTL) {
      return cached.data;
    }

    if (inFlight.has(url)) return inFlight.get(url);

    const promise = (async () => {
      try {
        await this.ensureSession();

        logger.info({ url }, 'Fetching page');

        const res = await client.get(url, {
          headers: {
            Referer: this.baseUrl,
            Origin: this.baseUrl,
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache'
          }
        });

        const html = res.data;

        const blocked =
          !html ||
          html.includes('Just a moment') ||
          html.includes('cf-challenge') ||
          html.includes('Enable JavaScript and cookies');

        if (blocked) {
          logger.warn('Cloudflare block detected → forcing session reset');
          sessionExpires = 0;
          throw new Error('Blocked by Cloudflare');
        }

        htmlCache.set(url, {
          data: html,
          time: Date.now()
        });

        return html;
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
    if (page <= 1) return url;
    return url.replace(/\/?$/, `/${page}/`);
  }

  // ----------------------------
  // CATALOG PARSING
  // ----------------------------
  getCatalogMetas(html) {
    const $ = load(html);

    const metas = [];
    const seen = new Set();

    $('a[href*="/videos/"]').each((_, el) => {
      const link = $(el);
      const href = link.attr('href');
      if (!href) return;

      const id = this.normalizeUrl(href)
        .split('?')[0]
        .replace(/\/$/, '');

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
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title,
          poster,
          { posterShape: 'landscape' }
        )
      );
    });

    return metas;
  }

  // ----------------------------
  // METADATA
  // ----------------------------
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

    return parsed.metaResponse;
  }

  parseVideoPage({ id, html }) {
    const $ = load(html);

    const title =
      $('meta[property="og:title"]').attr('content') ||
      $('title').text() ||
      'Video';

    const description =
      $('meta[name="description"]').attr('content') || '';

    const poster =
      this.normalizeUrl(
        $('meta[property="og:image"]').attr('content')
      ) || DEFAULT_POSTER;

    const genres = [];
    const links = [];

    $('a[href*="/categories/"]').each((_, el) => {
      const text = $(el).text().trim();
      const href = $(el).attr('href');

      if (text && href && !genres.includes(text)) {
        genres.push(text);
        links.push(
          new meta.MetaLink(
            text,
            'Genre',
            this.normalizeUrl(href)
          )
        );
      }
    });

    const studios = [];

    $('a[href*="/networks/"]').each((_, el) => {
      const text = $(el).text().trim();
      const href = $(el).attr('href');

      if (text && href && !studios.includes(text)) {
        studios.push(text);
        links.push(
          new meta.MetaLink(
            text,
            'Studio',
            this.normalizeUrl(href)
          )
        );
      }
    });

    const streamMap = new Map();

    const patterns = [
      /https?:\/\/[^'"\\\s]+?_2160m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?_1440m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?_1080m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?_720m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?_480m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?_360m?\.mp4[^'"\\\s]*/gi,
      /https?:\/\/[^'"\\\s]+?\.m3u8[^'"\\\s]*/gi
    ];

    for (const pattern of patterns) {
      const matches = html.match(pattern) || [];

      for (let url of matches) {
        url = url
          .replace(/\\u002F/g, '/')
          .replace(/\\\//g, '/')
          .replace(/&amp;/g, '&');

        if (!url.startsWith('http')) continue;

        let quality = 'unknown';

        const qm = url.match(QUALITY_REGEX);
        if (qm) quality = `${qm[1]}p`;
        if (url.includes('.m3u8')) quality = 'auto';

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

    const metaResponse = new meta.MetaResponse(
      id,
      Provider.TYPE,
      cleanTitle(title),
      {
        description,
        background: poster,
        poster,
        posterShape: 'landscape',
        genres: [...genres, ...studios],
        links
      }
    );

    return { metaResponse, streams };
  }

  async processStreams({ id }) {
    const cached = metaCache.get(id);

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

    return {
      streams: parsed.streams.map(s => ({
        title: s.name,
        url: s.url,
        quality: s.quality,
        name: s.name,
        behaviorHints: {
          bingeGroup: 'freepornvideos',
          notWebReady: false
        }
      }))
    };
  }
}

module.exports = FreePornVideosProvider.create;