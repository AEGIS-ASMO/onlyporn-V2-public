const fs = require('fs/promises');
const path = require('path');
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

const COOKIE_FILE = path.join(
  process.cwd(),
  'cache',
  'fpv-cookies.json'
);

const FLARE_SESSION = 'freepornvideos';

const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const jar = new CookieJar();

const client = wrapper(
  axios.create({
    jar,
    withCredentials: true,
    timeout: 60000,
    headers: {
      'User-Agent': USER_AGENT,
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
      'Accept-Language':
        'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      Referer:
        'https://www.freepornvideos.xxx/',
      Origin:
        'https://www.freepornvideos.xxx',
      'sec-ch-ua':
        '"Chromium";v="137", "Not/A)Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform':
        '"Linux"',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'none',
      'sec-fetch-user': '?1',
      'upgrade-insecure-requests': '1'
    }
  })
);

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

async function ensureCookieDir() {
  await fs.mkdir(
    path.dirname(COOKIE_FILE),
    { recursive: true }
  );
}

async function loadCookies() {
  try {
    await ensureCookieDir();

    const raw = await fs.readFile(
      COOKIE_FILE,
      'utf8'
    );

    const parsed = JSON.parse(raw);

    const restored =
      CookieJar.deserializeSync(parsed);

    jar.store = restored.store;

    logger.info(
      'Loaded persisted cookie jar'
    );
  } catch (err) {
    logger.warn(
      {
        error: err.message
      },
      'No persisted cookie jar found'
    );
  }
}

async function saveCookies() {
  try {
    await ensureCookieDir();

    const serialized =
      jar.serializeSync();

    await fs.writeFile(
      COOKIE_FILE,
      JSON.stringify(
        serialized,
        null,
        2
      )
    );

    logger.info(
      'Persisted cookie jar'
    );
  } catch (err) {
    logger.error(
      {
        error: err.message
      },
      'Failed saving cookie jar'
    );
  }
}

let cookiesLoaded = false;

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

  async initCookies() {
    if (!cookiesLoaded) {
      cookiesLoaded = true;

      await loadCookies();
    }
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

  isBlocked(html, response) {
    if (!html) {
      return true;
    }

    return (
      response?.status === 403 ||
      response?.request?.res?.responseUrl?.includes(
        '/cdn-cgi/'
      ) ||
      html.includes('Just a moment') ||
      html.includes('cf-challenge') ||
      html.includes(
        'Enable JavaScript and cookies'
      ) ||
      html.includes(
        'cf-browser-verification'
      )
    );
  }

  async refreshCloudflareSession(url) {
    if (!process.env.FLARESOLVERR_URL) {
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
        flareUrl
      },
      'Refreshing Cloudflare session'
    );

    const response = await axios.post(
      flareUrl,
      {
        cmd: 'request.get',
        url,
        session: FLARE_SESSION,
        maxTimeout: 60000
      },
      {
        timeout: 70000,
        headers: {
          'Content-Type':
            'application/json'
        }
      }
    );

    logger.info(
      {
        status: response.status,
        flareStatus:
          response.data?.status
      },
      'FlareSolverr completed'
    );

    if (
      !response.data ||
      !response.data.solution ||
      !response.data.solution.response
    ) {
      throw new Error(
        'Invalid FlareSolverr response'
      );
    }

    const html =
      response.data.solution.response;

    const cookies =
      response.data.solution.cookies ||
      [];

    for (const cookie of cookies) {
      try {
        const cookieString =
          `${cookie.name}=${cookie.value}; Domain=${cookie.domain}; Path=${cookie.path || '/'};`;

        await jar.setCookie(
          cookieString,
          this.baseUrl
        );
      } catch (err) {
        logger.warn(
          {
            cookie: cookie.name,
            error: err.message
          },
          'Failed storing cookie'
        );
      }
    }

    await saveCookies();

    return html;
  }

  async fetchHtml(url) {
    await this.initCookies();

    const cached = htmlCache.get(url);

    if (
      cached &&
      Date.now() - cached.time <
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

        //
        // DIRECT REQUEST USING COOKIE JAR
        //
        try {
          logger.info(
            'Trying direct request with cookie jar'
          );

          const response =
            await client.get(url);

          html = response.data;

          if (
            this.isBlocked(
              html,
              response
            )
          ) {
            logger.warn(
              'Cloudflare blocked existing cookies'
            );

            html = null;
          } else {
            logger.info(
              'Cookie jar request succeeded'
            );
          }
        } catch (err) {
          logger.warn(
            {
              error: err.message
            },
            'Direct request failed'
          );

          html = null;
        }

        //
        // FALLBACK TO FLARESOLVERR
        //
        if (!html) {
          html =
            await this.refreshCloudflareSession(
              url
            );

          if (
            this.isBlocked(html)
          ) {
            throw new Error(
              'Cloudflare challenge still present after FlareSolverr'
            );
          }
        }

        if (
          !html ||
          html.length < 5000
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
        count: metas.length
      },
      'FreePornVideos catalog parsed'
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

    if (
      metaCache.size > 300
    ) {
      const firstKey =
        metaCache.keys().next()
          .value;

      metaCache.delete(
        firstKey
      );
    }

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
      ) || DEFAULT_POSTER;

    const genres = [];
    const links = [];

    $(
      'a[href*="/categories/"]'
    ).each((_, el) => {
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
    });

    const studios = [];

    $(
      'a[href*="/networks/"]'
    ).each((_, el) => {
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
    });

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
      const getQ = (q) => {
        if (q === 'auto') {
          return -1;
        }

        return (
          parseInt(q) || 0
        );
      };

      return (
        getQ(
          b.quality
        ) -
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
      parsed =
        cached.data;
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
            behaviorHints:
              {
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