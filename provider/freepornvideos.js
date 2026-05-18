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

const cleanTitle = (title = '') =>
  title
    .replace(/free porn videos/i, '')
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

        const html = await super.fetchHtml(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
            Referer: this.baseUrl,
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        });

        if (!html || html.length < 5000) {
          throw new Error('Invalid or blocked HTML');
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

    if (!genre) {
      return this.getInitialUrl();
    }

    if (genre === 'most-popular') {
      return `${this.baseUrl}/most-popular/`;
    }

    if (genre === 'top-rated') {
      return `${this.baseUrl}/top-rated/`;
    }

    return `${this.baseUrl}/categories/${genre}/`;
  }

  handlePagination(url, { extra: { skip = 0 } }) {
    const page = Math.floor(skip / 24) + 1;

    if (page <= 1) {
      return url;
    }

    return url.replace(/\/?$/, `/${page}/`);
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

  getCatalogMetas(html) {
    const $ = load(html);

    const metas = [];
    const seen = new Set();

    $('a[href*="/videos/"]').each((_, el) => {
      const href = $(el).attr('href');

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

      const parent = $(el).closest('article, .item, .thumb, .thumb-item, li, div');

      let title =
        $(el).attr('title') ||
        parent.find('img').attr('alt') ||
        parent.find('.title').text() ||
        parent.find('h2').text() ||
        parent.find('h3').text() ||
        'Video';

      title = cleanTitle(title);

      let poster =
        parent.find('img').attr('data-src') ||
        parent.find('img').attr('src') ||
        parent.find('img').attr('data-original');

      poster = this.normalizeUrl(poster) || DEFAULT_POSTER;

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

    logger.debug({ count: metas.length }, 'FreePornVideos catalog parsed');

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

    $('a[href*="/categories/"]').each((_, el) => {
      const text = $(el).text().trim();

      if (text && !genres.includes(text)) {
        genres.push(text);
      }
    });

    const links = [];

    $('a[href*="/categories/"]').each((_, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim();

      if (!href || !text) return;

      links.push(
        new meta.MetaLink(
          text,
          'Genre',
          this.normalizeUrl(href)
        )
      );
    });

    const streamMap = new Map();

    const patterns = [
      /https?:\\/\\/[^'"\\s]+?_2160m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?_1440m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?_1080m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?_720m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?_480m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?_360m?\\.mp4[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?\.m3u8[^'"\\s]*/gi,
      /https?:\\/\\/[^'"\\s]+?get_file[^'"\\s]+/gi
    ];

    for (const pattern of patterns) {
      const matches = html.match(pattern) || [];

      for (const match of matches) {
        let url = match
          .replace(/\\u002F/g, '/')
          .replace(/\\\//g, '/');

        if (!url.startsWith('http')) continue;

        const qualityMatch = url.match(QUALITY_REGEX);

        const quality = qualityMatch
          ? `${qualityMatch[1]}p`
          : url.includes('.m3u8')
            ? 'auto'
            : 'unknown';

        if (!streamMap.has(quality)) {
          streamMap.set(quality, url);
        }
      }
    }

    const streams = [];

    for (const [quality, url] of streamMap.entries()) {
      streams.push({
        name: `FreePornVideos ${quality}`,
        quality,
        title: cleanTitle(title),
        url,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    streams.sort((a, b) => {
      const getQ = (q) => {
        if (q === 'auto') return 99999;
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
        genres,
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
      logger.warn({ id }, 'No streams extracted');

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
          bingeGroup: 'freepornvideos'
        }
      }))
    };
  }
}

module.exports = FreePornVideosProvider.create;