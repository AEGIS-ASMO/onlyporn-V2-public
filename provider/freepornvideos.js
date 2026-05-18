const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');

const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const DEFAULT_POSTER =
  'https://www.freepornvideos.xxx/favicon.ico';

const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;

/**
 * 24 HOURS
 */
const SESSION_TTL =
  1000 * 60 * 60 * 24;

const SESSION_FILE = path.join(
  __dirname,
  'freepornvideos-session.json'
);

const htmlCache = new Map();
const metaCache = new Map();
const inFlight = new Map();

const keepAliveAgent =
  new https.Agent({
    keepAlive: true,
    maxSockets: 50
  });

const sessionStore = {
  cookies: '',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  created: 0
};

/**
 * LOAD SAVED SESSION
 */
try {
  if (fs.existsSync(SESSION_FILE)) {
    const saved = JSON.parse(
      fs.readFileSync(
        SESSION_FILE,
        'utf8'
      )
    );

    if (
      saved.cookies &&
      saved.created &&
      Date.now() - saved.created <
        SESSION_TTL
    ) {
      sessionStore.cookies =
        saved.cookies;

      sessionStore.created =
        saved.created;

      logger.info(
        {
          age:
            Math.floor(
              (Date.now() -
                saved.created) /
                1000
            ) + 's'
        },
        'Loaded saved Cloudflare session'
      );
    }
  }
} catch (err) {
  logger.warn(
    {
      error: err.message
    },
    'Failed loading session file'
  );
}

const QUALITY_REGEX =
  /(\d{3,4})[pm]?\.mp4/i;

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

const extractCookies = (
  cookies = []
) =>
  cookies
    .map(
      (c) => `${c.name}=${c.value}`
    )
    .join('; ');

const saveSession = () => {
  try {
    fs.writeFileSync(
      SESSION_FILE,
      JSON.stringify(
        {
          cookies:
            sessionStore.cookies,
          created:
            sessionStore.created
        },
        null,
        2
      )
    );

    logger.info(
      'Cloudflare session persisted'
    );
  } catch (err) {
    logger.warn(
      {
        error: err.message
      },
      'Failed saving session'
    );
  }
};

const clearSession = () => {
  sessionStore.cookies = '';
  sessionStore.created = 0;

  try {
    if (fs.existsSync(SESSION_FILE)) {
      fs.unlinkSync(SESSION_FILE);
    }
  } catch {}

  logger.warn(
    'Cloudflare session cleared'
  );
};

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

  isBlocked(html) {
    return (
      !html ||
      html.length < 5000 ||
      html.includes('Just a moment') ||
      html.includes(
        'Enable JavaScript and cookies'
      ) ||
      html.includes('cf-challenge') ||
      html.includes(
        'Attention Required'
      ) ||
      html.includes(
        'cf-error-code'
      ) ||
      html.includes(
        '/cdn-cgi/challenge-platform/'
      )
    );
  }

  getBrowserHeaders() {
    return {
      'User-Agent':
        sessionStore.userAgent,

      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',

      'Accept-Language':
        'en-US,en;q=0.9',

      'Cache-Control': 'no-cache',

      Pragma: 'no-cache',

      Referer: this.baseUrl,

      Origin: this.baseUrl,

      Cookie: sessionStore.cookies,

      'Upgrade-Insecure-Requests':
        '1',

      'Sec-Fetch-Dest':
        'document',

      'Sec-Fetch-Mode':
        'navigate',

      'Sec-Fetch-Site':
        'none',

      'Sec-Fetch-User': '?1',

      'sec-ch-ua':
        '"Chromium";v="137", "Not/A)Brand";v="24"',

      'sec-ch-ua-mobile': '?0',

      'sec-ch-ua-platform':
        '"Windows"'
    };
  }

  async directRequest(url) {
    let html = null;

    for (let i = 0; i < 2; i++) {
      try {
        logger.info(
          {
            url,
            retry: i + 1
          },
          'Trying direct request'
        );

        html = await super.fetchHtml(
          url,
          {
            httpsAgent:
              keepAliveAgent,

            headers:
              this.getBrowserHeaders()
          }
        );

        if (
          this.isBlocked(html)
        ) {
          throw new Error(
            'Blocked HTML detected'
          );
        }

        logger.info(
          {
            url
          },
          'Direct request succeeded'
        );

        return html;
      } catch (err) {
        logger.warn(
          {
            retry: i + 1,
            error: err.message
          },
          'Direct request failed'
        );
      }
    }

    return null;
  }

  async flareSolverrRequest(
    url
  ) {
    if (
      !process.env.FLARESOLVERR_URL
    ) {
      throw new Error(
        'No FlareSolverr configured'
      );
    }

    const flareUrl =
      `${process.env.FLARESOLVERR_URL.replace(
        /\/$/,
        ''
      )}/v1`;

    logger.info(
      {
        flareUrl,
        url
      },
      'Using FlareSolverr'
    );

    const response =
      await axios.post(
        flareUrl,
        {
          cmd: 'request.get',

          url,

          maxTimeout: 60000,

          userAgent:
            sessionStore.userAgent
        },
        {
          headers: {
            'Content-Type':
              'application/json'
          },

          timeout: 70000
        }
      );

    const html =
      response.data?.solution
        ?.response;

    if (
      !html ||
      this.isBlocked(html)
    ) {
      throw new Error(
        'FlareSolverr returned blocked HTML'
      );
    }

    const cookies =
      response.data?.solution
        ?.cookies || [];

    sessionStore.cookies =
      extractCookies(cookies);

    sessionStore.created =
      Date.now();

    saveSession();

    logger.info(
      {
        cookieCount:
          cookies.length
      },
      'Cloudflare session refreshed'
    );

    return html;
  }

  async fetchHtml(url) {
    const cached =
      htmlCache.get(url);

    if (
      cached &&
      Date.now() -
        cached.time <
        HTML_TTL
    ) {
      return cached.data;
    }

    if (inFlight.has(url)) {
      return inFlight.get(url);
    }

    const promise =
      (async () => {
        try {
          logger.info(
            { url },
            'Fetching FreePornVideos page'
          );

          let html = null;

          const hasSession =
            sessionStore.cookies &&
            Date.now() -
              sessionStore.created <
              SESSION_TTL;

          /**
           * USE SAVED SESSION
           */
          if (hasSession) {
            logger.info(
              'Using stored Cloudflare session'
            );

            html =
              await this.directRequest(
                url
              );

            if (!html) {
              clearSession();
            }
          }

          /**
           * FALLBACK TO
           * FLARESOLVERR
           */
          if (!html) {
            html =
              await this.flareSolverrRequest(
                url
              );
          }

          if (
            this.isBlocked(html)
          ) {
            throw new Error(
              'Blocked or invalid HTML'
            );
          }

          htmlCache.set(url, {
            data: html,
            time: Date.now()
          });

          if (
            htmlCache.size > 300
          ) {
            const firstKey =
              htmlCache.keys()
                .next().value;

            htmlCache.delete(
              firstKey
            );
          }

          return html;
        } catch (error) {
          logger.error(
            {
              url,
              message:
                error.message,
              status:
                error.response
                  ?.status,
              data:
                error.response
                  ?.data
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

  handleSearch({
    extra: { search }
  }) {
    return `${this.baseUrl}/search/${encodeURIComponent(
      search
    )}/`;
  }

  handleGenre(args) {
    const genre =
      args.extra.genre;

    if (
      !genre ||
      genre ===
        'Latest Updates'
    ) {
      return `${this.baseUrl}/latest-updates/`;
    }

    if (
      genre ===
      'Most Popular'
    ) {
      return `${this.baseUrl}/most-popular/`;
    }

    if (
      genre === 'Top Rated'
    ) {
      return `${this.baseUrl}/top-rated/`;
    }

    const network =
      NETWORKS.find(
        ([name]) =>
          name.toLowerCase() ===
          genre.toLowerCase()
      );

    if (network) {
      return `${this.baseUrl}/networks/${network[1]}/`;
    }

    return this.getInitialUrl();
  }

  handlePagination(
    url,
    {
      extra: { skip = 0 }
    }
  ) {
    const page =
      Math.floor(skip / 24) + 1;

    if (page <= 1) {
      return url;
    }

    return url.replace(
      /\/?$/,
      `/${page}/`
    );
  }

  getCatalogMetas(html) {
    const $ = load(html);

    const metas = [];
    const seen = new Set();

    $('a[href*="/videos/"]').each(
      (_, el) => {
        const link = $(el);

        const href =
          link.attr('href');

        if (!href) {
          return;
        }

        const id =
          this.normalizeUrl(
            href
          )
            .split('?')[0]
            .replace(/\/$/, '');

        if (seen.has(id)) {
          return;
        }

        seen.add(id);

        const container =
          link.closest('.item') ||
          link.closest('.thumb') ||
          link.parent();

        let title =
          link.attr('title') ||
          link
            .find('img')
            .attr('alt') ||
          container
            .find('.title')
            .text() ||
          container
            .find('h2')
            .text() ||
          container
            .find('h3')
            .text() ||
          'Video';

        title =
          cleanTitle(title);

        let poster =
          link
            .find('img')
            .attr(
              'data-webp'
            ) ||
          link
            .find('img')
            .attr(
              'data-src'
            ) ||
          link
            .find('img')
            .attr('src') ||
          link
            .find('img')
            .attr(
              'data-original'
            );

        poster =
          this.normalizeUrl(
            poster
          ) || DEFAULT_POSTER;

        metas.push(
          new meta.MetaPreview(
            id,
            Provider.TYPE,
            title,
            poster,
            {
              posterShape:
                'landscape'
            }
          )
        );
      }
    );

    logger.info(
      {
        count: metas.length
      },
      'FreePornVideos catalog parsed'
    );

    return metas;
  }
}

module.exports =
  FreePornVideosProvider.create;