const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const DEFAULT_POSTER =
  'https://thumb-cdn77.xvideos-cdn.com/default.jpg';

const HTML_TTL = 1000 * 60 * 5;

const htmlCache = new Map();
const inFlight = new Map();

const delay = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

const cleanTitle = (title = '') =>
  title
    .replace(/^xvideos\s*video\s*/i, '')
    .replace(/^xvideos\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

async function fetchWithRetry(instance, url, retries = 3) {
  let lastErr;

  for (let i = 0; i < retries; i++) {
    try {
      return await instance(url);
    } catch (err) {
      lastErr = err;

      logger.warn(
        {
          try: i + 1,
          url,
          message: err.message,
        },
        'Fetch retry'
      );

      await delay(2500 + Math.random() * 3000);
    }
  }

  throw lastErr;
}

class XHamster extends Provider {
  constructor() {
    super({
      name: 'xhamster',
      baseUrl: 'https://xhamster.com',
      supportsSearch: true,
      supportsGenres: true,
    });
  }

  async fetchHtml(url) {
    if (inFlight.has(url)) {
      return inFlight.get(url);
    }

    const promise = (async () => {
      const cached = htmlCache.get(url);

      if (cached && Date.now() - cached.time < HTML_TTL) {
        return cached.data;
      }

      const headers = {
        // realistic modern chrome UA
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',

        // realistic navigation headers
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',

        'Accept-Language': 'en-US,en;q=0.9',

        'Accept-Encoding': 'gzip, deflate, br',

        Connection: 'keep-alive',

        'Cache-Control': 'max-age=0',

        Pragma: 'no-cache',

        'Upgrade-Insecure-Requests': '1',

        // chrome client hints
        'sec-ch-ua':
          '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',

        'sec-ch-ua-mobile': '?0',

        'sec-ch-ua-platform': '"Windows"',

        // navigation fetch headers
        'Sec-Fetch-Dest': 'document',

        'Sec-Fetch-Mode': 'navigate',

        'Sec-Fetch-Site': 'none',

        'Sec-Fetch-User': '?1',

        // navigation origin
        Referer: 'https://xhamster.com/',

        Origin: 'https://xhamster.com',

        // reduce adult gate prompts
        Cookie:
          'x_content_preference_index=straight; parental-control=yes',
      };

      // warm homepage first to establish cookies/session
      try {
        await super.fetchHtml(this.baseUrl, {
          headers,
        });

        await delay(1200 + Math.random() * 1500);
      } catch (err) {
        logger.debug(
          {
            message: err.message,
          },
          'Homepage warm failed'
        );
      }

      const html = await fetchWithRetry(
        async (u) => {
          const result = await super.fetchHtml(u, {
            headers,
          });

          const blocked =
            !result ||
            result.length < 1000 ||
            result.includes('cf-mitigated') ||
            result.includes('Just a moment') ||
            result.includes('Enable JavaScript and cookies') ||
            result.includes('_cf_chl_opt') ||
            result.includes('challenge-platform') ||
            result.includes('cf-browser-verification');

          if (blocked) {
            logger.warn(
              {
                url: u,
                htmlLength: result?.length || 0,
              },
              'Cloudflare challenge detected'
            );

            throw new Error('Cloudflare blocked request');
          }

          return result;
        },
        url,
        2
      );

      htmlCache.set(url, {
        data: html,
        time: Date.now(),
      });

      return html;
    })();

    inFlight.set(url, promise);

    try {
      return await promise;
    } finally {
      inFlight.delete(url);
    }
  }

  parseVideos(html) {
    if (
      !html ||
      html.length < 1000 ||
      html.includes('cf-mitigated') ||
      html.includes('Just a moment') ||
      html.includes('_cf_chl_opt')
    ) {
      logger.warn(
        {
          htmlLength: html?.length || 0,
        },
        'Blocked HTML received'
      );

      return [];
    }

    const $ = load(html);

    const metas = [];

    $('a[href*="/videos/"]').each((_, el) => {
      try {
        const href = $(el).attr('href');

        if (!href || !href.includes('/videos/')) {
          return;
        }

        const absoluteUrl = href.startsWith('http')
          ? href
          : `${this.baseUrl}${href}`;

        let title =
          $(el).attr('title') ||
          $(el).find('img').attr('alt') ||
          $(el).find('[data-title]').attr('data-title') ||
          $(el).text();

        title = cleanTitle(title);

        if (!title || title.length < 3) {
          return;
        }

        let poster =
          $(el).find('img').attr('src') ||
          $(el).find('img').attr('data-src') ||
          $(el).find('img').attr('data-preview') ||
          DEFAULT_POSTER;

        if (poster.startsWith('//')) {
          poster = `https:${poster}`;
        }

        if (
          !poster.startsWith('http') ||
          poster.includes('data:image')
        ) {
          poster = DEFAULT_POSTER;
        }

        const id = absoluteUrl;

        metas.push(
          meta({
            id,
            type: 'movie',
            name: title,
            poster,
            background: poster,
            description: title,
          })
        );
      } catch (err) {
        logger.debug(
          {
            message: err.message,
          },
          'Failed parsing item'
        );
      }
    });

    const unique = [];
    const seen = new Set();

    for (const item of metas) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        unique.push(item);
      }
    }

    logger.debug(
      {
        metasSize: unique.length,
      },
      'catalog'
    );

    return unique;
  }

  async catalog({ type, id }) {
    try {
      const url =
        id === '4k'
          ? `${this.baseUrl}/4k`
          : `${this.baseUrl}/${id}`;

      logger.debug({ url }, 'Fetching catalog');

      const html = await this.fetchHtml(url);

      return this.parseVideos(html);
    } catch (err) {
      logger.error(
        {
          message: err.message,
          stack: err.stack,
        },
        'Catalog fetch failed'
      );

      return [];
    }
  }

  async search({ query }) {
    try {
      const encoded = encodeURIComponent(query);

      const url = `${this.baseUrl}/search/${encoded}`;

      logger.debug({ url }, 'Searching');

      const html = await this.fetchHtml(url);

      return this.parseVideos(html);
    } catch (err) {
      logger.error(
        {
          message: err.message,
        },
        'Search failed'
      );

      return [];
    }
  }
}

module.exports = XHamster;