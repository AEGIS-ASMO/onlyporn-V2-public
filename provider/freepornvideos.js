const axios = require('axios');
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

      // Use FlareSolverr if configured
      if (process.env.FLARESOLVERR_URL) {
        logger.info(
          { flareSolverr: process.env.FLARESOLVERR_URL },
          'Using FlareSolverr'
        );

        const response = await axios.post(
          `${process.env.FLARESOLVERR_URL}/v1`,
          {
            cmd: 'request.get',
            url,
            maxTimeout: 60000
          },
          {
            headers: {
              'Content-Type': 'application/json'
            },
            timeout: 70000
          }
        );

        if (
          !response.data ||
          !response.data.solution ||
          !response.data.solution.response
        ) {
          throw new Error('Invalid FlareSolverr response');
        }

        html = response.data.solution.response;
      } else {
        // Fallback normal request
        html = await super.fetchHtml(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
            Referer: this.baseUrl,
            Origin: this.baseUrl,
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache'
          }
        });
      }

      if (!html || html.length < 5000) {
        throw new Error('Invalid or blocked HTML');
      }

      // Detect Cloudflare block page
      if (
        html.includes('Just a moment') ||
        html.includes('cf-challenge') ||
        html.includes('Enable JavaScript and cookies')
      ) {
        throw new Error('Cloudflare challenge detected');
      }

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
          error: error.message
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
  {
    htmlPreview: html.slice(0, 3000)
  },
  'HTML Preview'
);

    const metas = [];
    const seen = new Set();

    $('article').each((_, article) => {
      const link = $(article)
        .find('a[href*="/videos/"]')
        .first();

      const href = link.attr('href');

      if (!href || !href.includes('/videos/')) {
        return;
      }

      const id = this.normalizeUrl(href)
        .split('?')[0]
        .replace(/\/$/, '');

      if (seen.has(id)) {
        return;
      }

      seen.add(id);

      let title =
        link.attr('title') ||
        $(article).find('img').attr('alt') ||
        $(article).find('.title').text() ||
        $(article).find('h2').text() ||
        $(article).find('h3').text() ||
        'Video';

      title = cleanTitle(title);

      let poster =
        $(article).find('img').attr('data-webp') ||
        $(article).find('img').attr('data-src') ||
        $(article).find('img').attr('src') ||
        $(article).find('img').attr('data-original');

      poster =
        this.normalizeUrl(poster) || DEFAULT_POSTER;

      metas.push(
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title,
          poster,
          {
            posterShape: 'landscape'
          }
        )
      );
    });

    logger.debug(
      {
        count: metas.length
      },
      'FreePornVideos catalog parsed'
    );

    return metas;
  }

  async getMetadata(args) {
    const cached = metaCache.get(args.id);

    if (cached && Date.now() - cached.time < META_TTL) {
      return cached.data.metaResponse;
    }

    const html = await this.fetchHtml(args.id);

    const parsed = this.parseVideoPage({
      id: args.id,
      html
    });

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

      if (!text || !href) {
        return;
      }

      if (!genres.includes(text)) {
        genres.push(text);
      }

      links.push(
        new meta.MetaLink(
          text,
          'Genre',
          this.normalizeUrl(href)
        )
      );
    });

    const studios = [];

    $('a[href*="/networks/"]').each((_, el) => {
      const text = $(el).text().trim();
      const href = $(el).attr('href');

      if (!text || !href) {
        return;
      }

      if (!studios.includes(text)) {
        studios.push(text);
      }

      links.push(
        new meta.MetaLink(
          text,
          'Studio',
          this.normalizeUrl(href)
        )
      );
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

        if (!url.startsWith('http')) {
          continue;
        }

        if (url.includes('/get_file/')) {
          continue;
        }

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

    logger.debug(
      {
        id,
        streams: streams.length,
        poster
      },
      'FreePornVideos parse complete'
    );

    return {
      metaResponse,
      streams
    };
  }

  async processStreams({ id }) {
    let cached = metaCache.get(id);
    let parsed;

    if (cached && Date.now() - cached.time < META_TTL) {
      parsed = cached.data;
    } else {
      const html = await this.fetchHtml(id);

      parsed = this.parseVideoPage({
        id,
        html
      });

      metaCache.set(id, {
        data: parsed,
        time: Date.now()
      });
    }

    if (!parsed.streams || !parsed.streams.length) {
      logger.warn(
        { id },
        'No streams extracted'
      );

      return {
        streams: []
      };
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