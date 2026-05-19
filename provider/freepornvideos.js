const { jar } = require('./provider');
const axios = require('axios');
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const DEFAULT_POSTER =
  'https://www.freepornvideos.xxx/favicon.ico';

const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;
const SESSION_TTL =
  1000 * 60 * 60 * 24;

const htmlCache = new Map();
const metaCache = new Map();
const inFlight = new Map();

let refreshingSession = null;

const sessionStore = {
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

const cleanTitle = (
  title = ''
) =>
  title
    .replace(
      /free porn videos/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

class FreePornVideosProvider extends Provider {
  constructor() {
    super(
      'https://www.freepornvideos.xxx',
      'freepornvideos',
      24
    );

    setTimeout(() => {
      this.warmup().catch(() => {});
    }, 3000);
  }

  static create() {
    return new FreePornVideosProvider();
  }

  normalizeUrl(url) {
    if (!url) {
      return null;
    }

    if (url.startsWith('//')) {
      return `https:${url}`;
    }

    if (url.startsWith('/')) {
      return `${this.baseUrl}${url}`;
    }

    return url;
  }

  getHeaders() {
    return {
      'User-Agent':
        sessionStore.userAgent,

      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',

      'Accept-Language':
        'en-US,en;q=0.9',

      'Accept-Encoding':
        'gzip, deflate, br',

      'Cache-Control':
        'no-cache',

      Pragma: 'no-cache',

      Referer: `${this.baseUrl}/`,

      Origin: this.baseUrl,

      DNT: '1',

      Connection: 'keep-alive',

      'Upgrade-Insecure-Requests':
        '1',

      'Sec-Fetch-Dest':
        'document',

      'Sec-Fetch-Mode':
        'navigate',

      'Sec-Fetch-Site':
        'same-origin',

      'Sec-Fetch-User':
        '?1',

      'sec-ch-ua':
        '"Chromium";v="137", "Not/A)Brand";v="24"',

      'sec-ch-ua-mobile':
        '?0',

      'sec-ch-ua-platform':
        '"Windows"'
    };
  }

  isBlocked(html) {
    if (!html) {
      return true;
    }

    return (
      /Just a moment/i.test(
        html
      ) ||
      /cf-challenge/i.test(
        html
      ) ||
      /challenge-platform/i.test(
        html
      ) ||
      /turnstile/i.test(html) ||
      /Enable JavaScript and cookies/i.test(
        html
      ) ||
      /Checking your browser/i.test(
        html
      )
    );
  }

  async warmup() {
    try {
      logger.info(
        'Starting FreePornVideos warmup'
      );

      await this.fetchHtml(
        `${this.baseUrl}/latest-updates/?warmup=${Date.now()}`
      );

      logger.info(
        {
          sessionCreated:
            sessionStore.created
        },
        'FreePornVideos session warmed'
      );
    } catch (err) {
      logger.error(
        {
          error: err.message
        },
        'Warmup failed'
      );
    }
  }

  async refreshSession() {
    if (refreshingSession) {
      logger.info(
        'Waiting for existing session refresh'
      );

      return refreshingSession;
    }

    refreshingSession = (async () => {
      try {
        if (
          !process.env
            .FLARESOLVERR_URL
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
            flareSolverr:
              flareUrl
          },
          'Refreshing session using FlareSolverr'
        );

        const response =
          await axios.post(
            flareUrl,
            {
              cmd: 'request.get',
              url: `${this.baseUrl}/latest-updates/`,
              maxTimeout: 60000
            },
            {
              headers: {
                'Content-Type':
                  'application/json'
              },
              timeout: 70000
            }
          );

        if (
          !response.data ||
          !response.data.solution
        ) {
          throw new Error(
            'Invalid FlareSolverr response'
          );
        }

        const solution =
          response.data.solution;

        if (
          solution.userAgent
        ) {
          sessionStore.userAgent =
            solution.userAgent;
        }

        const cookies =
          solution.cookies || [];

        if (!cookies.length) {
          throw new Error(
            'FlareSolverr returned no cookies'
          );
        }

        await jar.removeAllCookies();

        for (const cookie of cookies) {
          try {
            const cookieString = [
              `${cookie.name}=${cookie.value}`,
              `Domain=${cookie.domain}`,
              `Path=${
                cookie.path || '/'
              }`
            ].join('; ');

            await jar.setCookie(
              cookieString,
              this.baseUrl
            );
          } catch (err) {
            logger.warn(
              {
                cookie:
                  cookie.name,
                error:
                  err.message
              },
              'Failed setting cookie'
            );
          }
        }

        sessionStore.created =
          Date.now();

        logger.info(
          {
            cookieCount:
              cookies.length
          },
          'Cloudflare session saved'
        );
      } catch (err) {
        logger.error(
          {
            error: err.message
          },
          'Session refresh failed'
        );

        throw err;
      } finally {
        refreshingSession = null;
      }
    })();

    return refreshingSession;
  }

  async fetchDirect(url) {
    return super.fetchHtml(url, {
      headers:
        this.getHeaders(),

      //
      // IMPORTANT:
      // DO NOT PASS custom agents.
      // axios-cookiejar-support
      // throws:
      // "does not support for use
      // with other http(s).Agent."
      //
      jar
    });
  }

  async fetchHtml(
    url,
    allowRetry = true
  ) {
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

    const promise = (async () => {
      try {
        logger.info(
          { url },
          'Fetching FreePornVideos page'
        );

        let html = null;

        const hasSession =
          sessionStore.created &&
          Date.now() -
            sessionStore.created <
            SESSION_TTL;

        //
        // TRY EXISTING SESSION
        //
        if (hasSession) {
          try {
            logger.info(
              'Using saved Cloudflare session'
            );

            html =
              await this.fetchDirect(
                url
              );

            if (
              this.isBlocked(
                html
              )
            ) {
              logger.warn(
                'Saved session expired'
              );

              html = null;

              await jar.removeAllCookies();

              sessionStore.created = 0;
            } else {
              logger.info(
                'Direct session request succeeded'
              );
            }
          } catch (err) {
            logger.warn(
              {
                error:
                  err.message
              },
              'Direct session request failed'
            );

            html = null;
          }
        }

        //
        // REFRESH SESSION
        //
        if (!html) {
          await this.refreshSession();

          html =
            await this.fetchDirect(
              url
            );

          if (
            this.isBlocked(
              html
            )
          ) {
            logger.warn(
              'Blocked even after refresh'
            );

            await jar.removeAllCookies();

            sessionStore.created = 0;

            if (allowRetry) {
              logger.warn(
                'Retrying request once'
              );

              return this.fetchHtml(
                url,
                false
              );
            }

            throw new Error(
              'Cloudflare bypass failed permanently'
            );
          }
        }

        //
        // VALID HTML
        //
        if (
          !html ||
          !html.includes(
            '</html>'
          )
        ) {
          throw new Error(
            'Invalid HTML response'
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
            htmlCache.keys().next()
              .value;

          htmlCache.delete(
            firstKey
          );
        }

        return html;
      } catch (error) {
        if (
          error.response
            ?.status === 403
        ) {
          await jar.removeAllCookies();

          sessionStore.created = 0;
        }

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
      genre ===
      'Top Rated'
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

    logger.info(
      {
        videoLinks:
          $('a[href*="/videos/"]')
            .length
      },
      'Video link count'
    );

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
          link.closest('.item')
            .length
            ? link.closest(
                '.item'
              )
            : link.closest(
                '.thumb'
              ).length
            ? link.closest(
                '.thumb'
              )
            : link.parent();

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
        count: metas.length
      },
      'FreePornVideos catalog parsed'
    );

    return metas;
  }

  async getMetadata(args) {
    const cached =
      metaCache.get(args.id);

    if (
      cached &&
      Date.now() -
        cached.time <
        META_TTL
    ) {
      return cached.data
        .metaResponse;
    }

    const html =
      await this.fetchHtml(
        args.id
      );

    const parsed =
      this.parseVideoPage({
        id: args.id,
        html
      });

    metaCache.set(args.id, {
      data: parsed,
      time: Date.now()
    });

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
      ).attr('content') || '';

    const poster =
      this.normalizeUrl(
        $(
          'meta[property="og:image"]'
        ).attr('content')
      ) || DEFAULT_POSTER;

    const genres = [];
    const links = [];

    $('a[href*="/categories/"]').each(
      (_, el) => {
        const text = $(el)
          .text()
          .trim();

        const href =
          $(el).attr('href');

        if (!text || !href) {
          return;
        }

        if (
          !genres.includes(text)
        ) {
          genres.push(text);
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
        const text = $(el)
          .text()
          .trim();

        const href =
          $(el).attr('href');

        if (!text || !href) {
          return;
        }

        if (
          !studios.includes(
            text
          )
        ) {
          studios.push(text);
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
        html.match(pattern) ||
        [];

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
        name: `FreePornVideos ${quality}`,
        title:
          cleanTitle(title),
        quality,
        url,
        behaviorHints: {
          bingeGroup:
            'freepornvideos',
          notWebReady: false
        }
      });
    }

    streams.sort((a, b) => {
      const getQ = (
        q
      ) => {
        if (q === 'auto') {
          return -1;
        }

        return (
          parseInt(q) || 0
        );
      };

      return (
        getQ(b.quality) -
        getQ(a.quality)
      );
    });

    const metaResponse =
      new meta.MetaResponse(
        id,
        Provider.TYPE,
        cleanTitle(title),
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
          cleanTitle(title),
        poster,
        genres:
          genres.length,
        studios:
          studios.length,
        streams:
          streamMap.size,
        descriptionLength:
          description.length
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
    let cached =
      metaCache.get(id);

    let parsed;

    if (
      cached &&
      Date.now() -
        cached.time <
        META_TTL
    ) {
      parsed = cached.data;
    } else {
      const html =
        await this.fetchHtml(
          id
        );

      parsed =
        this.parseVideoPage({
          id,
          html
        });

      metaCache.set(id, {
        data: parsed,
        time: Date.now()
      });
    }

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
          (stream) => ({
            title:
              stream.name,
            url: stream.url,
            quality:
              stream.quality,
            name:
              stream.name,
            behaviorHints: {
              bingeGroup:
                'freepornvideos',
              notWebReady: false
            }
          })
        )
    };
  }
}

module.exports =
  FreePornVideosProvider.create;