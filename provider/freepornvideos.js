const axios = require('axios');
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const DEFAULT_POSTER =
  'https://www.freepornvideos.xxx/favicon.ico';

const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;

/**
 * Reuse Cloudflare clearance for ~20 hours
 */
const SESSION_TTL =
  1000 * 60 * 60 * 20;

const FLARE_SESSION =
  'freepornvideos';

const htmlCache = new Map();
const metaCache = new Map();
const parsedCache = new Map();
const inFlight = new Map();

const sessionStore = {
  cookies: '',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
  created: 0
};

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

const extractCookies = (cookies = []) =>
  cookies
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

const isBlockedHtml = (html = '') =>
  !html ||
  html.includes('Just a moment') ||
  html.includes('cf-challenge') ||
  html.includes(
    'Enable JavaScript and cookies'
  ) ||
  html.includes(
    'Attention Required!'
  ) ||
  html.includes(
    'cf-browser-verification'
  ) ||
  html.includes(
    '/cdn-cgi/challenge-platform/'
  );

const buildHeaders = () => ({
  'User-Agent':
    sessionStore.userAgent,

  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',

  'Accept-Language':
    'en-US,en;q=0.9',

  'Cache-Control':
    'no-cache',

  Pragma:
    'no-cache',

  Referer:
    'https://www.freepornvideos.xxx/',

  Origin:
    'https://www.freepornvideos.xxx',

  'Upgrade-Insecure-Requests':
    '1',

  'Sec-Ch-Ua':
    '"Chromium";v="137", "Not/A)Brand";v="24"',

  'Sec-Ch-Ua-Mobile':
    '?0',

  'Sec-Ch-Ua-Platform':
    '"Linux"',

  'Sec-Fetch-Dest':
    'document',

  'Sec-Fetch-Mode':
    'navigate',

  'Sec-Fetch-Site':
    'none',

  'Sec-Fetch-User':
    '?1',

  Cookie:
    sessionStore.cookies
});

class FreePornVideosProvider extends Provider {
  constructor() {
    super(
      'https://www.freepornvideos.xxx',
      'freepornvideos',
      24
    );

    this.flareSessionCreated =
      false;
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

  async ensureFlareSession() {
    if (
      this.flareSessionCreated
    ) {
      return;
    }

    if (
      !process.env
        .FLARESOLVERR_URL
    ) {
      return;
    }

    try {
      const flareUrl =
        `${process.env.FLARESOLVERR_URL.replace(
          /\/$/,
          ''
        )}/v1`;

      await axios.post(
        flareUrl,
        {
          cmd:
            'sessions.create',
          session:
            FLARE_SESSION
        },
        {
          timeout: 30000
        }
      );

      this.flareSessionCreated =
        true;

      logger.info(
        {
          session:
            FLARE_SESSION
        },
        'FlareSolverr session created'
      );
    } catch (err) {
      logger.warn(
        {
          error: err.message
        },
        'Failed to create FlareSolverr session'
      );
    }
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

          let html;

          const hasSession =
            sessionStore.cookies &&
            Date.now() -
              sessionStore.created <
              SESSION_TTL;

          /**
           * DIRECT REQUEST USING SAVED COOKIES
           */
          if (hasSession) {
            try {
              logger.info(
                'Using saved Cloudflare session'
              );

              html =
                await super.fetchHtml(
                  url,
                  {
                    headers:
                      buildHeaders()
                  }
                );

              if (
                isBlockedHtml(
                  html
                )
              ) {
                logger.warn(
                  'Cloudflare session expired'
                );

                html = null;

                sessionStore.cookies =
                  '';
              } else {
                logger.info(
                  'Direct request succeeded'
                );
              }
            } catch (err) {
              logger.warn(
                {
                  error:
                    err.message
                },
                'Direct request failed'
              );

              html = null;
            }
          }

          /**
           * FALLBACK TO FLARESOLVERR
           */
          if (!html) {
            if (
              !process.env
                .FLARESOLVERR_URL
            ) {
              throw new Error(
                'No FlareSolverr configured'
              );
            }

            await this.ensureFlareSession();

            const flareUrl =
              `${process.env.FLARESOLVERR_URL.replace(
                /\/$/,
                ''
              )}/v1`;

            logger.info(
              {
                flareSolverr:
                  flareUrl
              },
              'Using FlareSolverr'
            );

            const response =
              await axios.post(
                flareUrl,
                {
                  cmd:
                    'request.get',

                  session:
                    FLARE_SESSION,

                  url,

                  maxTimeout:
                    60000
                },
                {
                  headers: {
                    'Content-Type':
                      'application/json'
                  },

                  timeout:
                    70000
                }
              );

            logger.info(
              {
                status:
                  response.status,

                flareStatus:
                  response.data
                    ?.status,

                htmlLength:
                  response.data
                    ?.solution
                    ?.response
                    ?.length
              },
              'FlareSolverr response'
            );

            if (
              !response.data ||
              !response.data
                .solution ||
              !response.data
                .solution
                .response
            ) {
              throw new Error(
                'Invalid FlareSolverr response'
              );
            }

            html =
              response.data
                .solution
                .response;

            const cookies =
              response.data
                .solution
                .cookies ||
              [];

            sessionStore.cookies =
              extractCookies(
                cookies
              );

            sessionStore.created =
              Date.now();

            logger.info(
              {
                cookieCount:
                  cookies.length
              },
              'Cloudflare session saved'
            );
          }

          if (
            !html ||
            html.length < 5000 ||
            isBlockedHtml(
              html
            )
          ) {
            throw new Error(
              'Invalid or blocked HTML'
            );
          }

          htmlCache.set(url, {
            data: html,
            time: Date.now()
          });

          if (
            htmlCache.size >
            300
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
          inFlight.delete(
            url
          );
        }
      })();

    inFlight.set(url, promise);

    return promise;
  }

  async getParsed(id) {
    const cached =
      parsedCache.get(id);

    if (
      cached &&
      Date.now() -
        cached.time <
        META_TTL
    ) {
      return cached.promise;
    }

    const promise =
      (async () => {
        const html =
          await this.fetchHtml(
            id
          );

        return this.parseVideoPage(
          {
            id,
            html
          }
        );
      })();

    parsedCache.set(id, {
      promise,
      time: Date.now()
    });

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
      extra: {
        skip = 0
      }
    }
  ) {
    const page =
      Math.floor(skip / 24) +
      1;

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
        const link =
          $(el);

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

        if (
          seen.has(id)
        ) {
          return;
        }

        seen.add(id);

        const container =
          link.closest(
            '.item'
          ) ||
          link.closest(
            '.thumb'
          ) ||
          link.parent();

        let title =
          link.attr(
            'title'
          ) ||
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
          ) ||
          DEFAULT_POSTER;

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
        count:
          metas.length
      },
      'Catalog parsed'
    );

    return metas;
  }

  async getMetadata(args) {
    const cached =
      metaCache.get(
        args.id
      );

    if (
      cached &&
      Date.now() -
        cached.time <
        META_TTL
    ) {
      return cached.data
        .metaResponse;
    }

    const parsed =
      await this.getParsed(
        args.id
      );

    metaCache.set(
      args.id,
      {
        data: parsed,
        time: Date.now()
      }
    );

    return parsed.metaResponse;
  }

  parseVideoPage({
    id,
    html
  }) {
    const $ = load(html);

    const title =
      $(
        'meta[property="og:title"]'
      ).attr('content') ||
      $('title').text() ||
      'Video';

    const description =
      $(
        'meta[name="description"]'
      ).attr('content') ||
      '';

    const poster =
      this.normalizeUrl(
        $(
          'meta[property="og:image"]'
        ).attr('content')
      ) ||
      DEFAULT_POSTER;

    const genres = [];
    const links = [];

    $('a[href*="/categories/"]').each(
      (_, el) => {
        const text =
          $(el)
            .text()
            .trim();

        const href =
          $(el).attr(
            'href'
          );

        if (
          !text ||
          !href
        ) {
          return;
        }

        if (
          !genres.includes(
            text
          )
        ) {
          genres.push(
            text
          );
        }

        links.push(
          new meta.MetaLink(
            text,
            'Genre',
            this.normalizeUrl(
              href
            )
          )
        );
      }
    );

    const studios = [];

    $('a[href*="/networks/"]').each(
      (_, el) => {
        const text =
          $(el)
            .text()
            .trim();

        const href =
          $(el).attr(
            'href'
          );

        if (
          !text ||
          !href
        ) {
          return;
        }

        if (
          !studios.includes(
            text
          )
        ) {
          studios.push(
            text
          );
        }

        links.push(
          new meta.MetaLink(
            text,
            'Studio',
            this.normalizeUrl(
              href
            )
          )
        );
      }
    );

    const streamMap =
      new Map();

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
      const matches =
        html.match(
          pattern
        ) || [];

      for (let url of matches) {
        url = url
          .replace(
            /\\u002F/g,
            '/'
          )
          .replace(
            /\\\//g,
            '/'
          )
          .replace(
            /&amp;/g,
            '&'
          );

        if (
          !url.startsWith(
            'http'
          )
        ) {
          continue;
        }

        if (
          url.includes(
            '/get_file/'
          )
        ) {
          continue;
        }

        let quality =
          'unknown';

        const qualityMatch =
          url.match(
            QUALITY_REGEX
          );

        if (
          qualityMatch
        ) {
          quality = `${qualityMatch[1]}p`;
        }

        if (
          url.includes(
            '.m3u8'
          )
        ) {
          quality = 'auto';
        }

        if (
          !streamMap.has(
            quality
          )
        ) {
          streamMap.set(
            quality,
            url
          );
        }
      }
    }

    const streams = [];

    for (const [
      quality,
      url
    ] of streamMap.entries()) {
      streams.push({
        name:
          `FreePornVideos ${quality}`,

        title:
          cleanTitle(
            title
          ),

        quality,

        url,

        behaviorHints: {
          bingeGroup:
            'freepornvideos',

          notWebReady:
            true
        }
      });
    }

    streams.sort(
      (a, b) => {
        const getQ = (
          q
        ) => {
          if (
            q === 'auto'
          ) {
            return -1;
          }

          return (
            parseInt(q) ||
            0
          );
        };

        return (
          getQ(
            b.quality
          ) -
          getQ(
            a.quality
          )
        );
      }
    );

    const metaResponse =
      new meta.MetaResponse(
        id,
        Provider.TYPE,
        cleanTitle(
          title
        ),
        {
          description,
          background:
            poster,
          poster,
          posterShape:
            'landscape',
          genres: [
            ...genres,
            ...studios
          ],
          links
        }
      );

    logger.info(
      {
        id,
        title:
          cleanTitle(
            title
          ),
        streams:
          streams.length
      },
      'Parsed metadata'
    );

    return {
      metaResponse,
      streams
    };
  }

  async processStreams({
    id
  }) {
    const parsed =
      await this.getParsed(
        id
      );

    if (
      !parsed.streams ||
      !parsed.streams.length
    ) {
      logger.warn(
        { id },
        'No streams extracted'
      );

      return {
        streams: []
      };
    }

    return {
      streams:
        parsed.streams.map(
          (
            stream
          ) => ({
            title:
              stream.name,

            url:
              stream.url,

            quality:
              stream.quality,

            name:
              stream.name,

            behaviorHints:
              {
                bingeGroup:
                  'freepornvideos',

                notWebReady:
                  true
              }
          })
        )
    };
  }
}

module.exports =
  FreePornVideosProvider.create;