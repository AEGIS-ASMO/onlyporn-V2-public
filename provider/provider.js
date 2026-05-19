const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');
const http = require('http');
const https = require('https');

const jar = new CookieJar();

//
// KEEP ALIVE AGENTS
//
const httpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 50,
  maxFreeSockets: 10,
  timeout: 60000
});

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 50,
  maxFreeSockets: 10,
  timeout: 60000
});

const client = wrapper(
  axios.create({
    jar,
    httpAgent,
    httpsAgent,
    timeout: 15000,
    maxRedirects: 5,
    decompress: true
  })
);

const m3u8 = require('m3u8-parser');
const logger = require('../logger');

//
// GLOBAL CACHE
//
const cache = new Map();
const pending = new Map();

class Provider {
  static LIMIT = 50;
  static TYPE = 'movie';

  static TRANSPORT_URL = '';

  constructor(baseUrl, name, limit) {
    this.baseUrl = baseUrl;
    this.name = name;
    this.limit = limit || Provider.LIMIT;
  }

  getName() {
    return this.name;
  }

  activate(catalogId) {
    return catalogId.indexOf(this.getName()) !== -1;
  }

  getInitialUrl() {
    return this.baseUrl;
  }

  static create() {
    return new Provider('', 'default');
  }

  //
  // DEFAULT BROWSER HEADERS
  //
  getDefaultHeaders() {
    return {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',

      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',

      'Accept-Language':
        'en-US,en;q=0.9',

      'Accept-Encoding':
        'gzip, deflate, br',

      'Cache-Control':
        'no-cache',

      Pragma: 'no-cache',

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

  //
  // PATCHED fetchHtml
  //
  async fetchHtml(
    url,
    axiosConfig = {}
  ) {
    logger.info({ url }, 'fetchHtml');

    //
    // CACHE
    //
    const cached = cache.get(url);

    if (
      cached &&
      Date.now() - cached.time < 5000
    ) {
      return cached.data;
    }

    //
    // DEDUPE
    //
    if (pending.has(url)) {
      return pending.get(url);
    }

    const request = client
      .get(url, {
        timeout: 15000,

        httpAgent,

        httpsAgent,

        headers: {
          ...this.getDefaultHeaders(),

          Referer: this.baseUrl,

          Origin: this.baseUrl,

          ...(axiosConfig.headers || {})
        },

        ...axiosConfig
      })

      .then((response) => {
        cache.set(url, {
          data: response.data,
          time: Date.now()
        });

        pending.delete(url);

        return response.data;
      })

      .catch((error) => {
        pending.delete(url);

        logger.error(
          {
            url,
            status:
              error.response?.status,
            message: error.message
          },
          'fetchHtml failed'
        );

        throw error;
      });

    pending.set(url, request);

    return request;
  }

  //
  // PATCHED fetchJson
  //
  async fetchJson(
    url,
    axiosConfig = {}
  ) {
    try {
      const response =
        await client.get(url, {
          timeout: 15000,

          httpAgent,

          httpsAgent,

          headers: {
            ...this.getDefaultHeaders(),

            Accept:
              'application/json, text/plain, */*',

            Referer: this.baseUrl,

            ...(axiosConfig.headers || {})
          },

          ...axiosConfig
        });

      return response.data;
    } catch (error) {
      logger.error(
        {
          url,
          status:
            error.response?.status,
          message: error.message
        },
        'fetchJson error'
      );

      return null;
    }
  }

  cleanUrl(url) {
    if (!url) return url;

    return url
      .replace(/\\\//g, '/')
      .replace(/\\u0026/g, '&')
      .replace(/&amp;/g, '&');
  }

  page(skip) {
    if (skip) {
      const page = Math.ceil(
        (skip || 0) / this.limit
      );

      if (page === 0) return '';

      return `${page}`;
    }

    return '';
  }

  handleSearch({
    extra: { search: keyword }
  }) {
    return `/search/${keyword}/`;
  }

  handleGenre({
    extra: { genre }
  }) {
    return '?genre=' + genre;
  }

  handlePagination(
    url,
    {
      extra: { skip }
    }
  ) {
    return `?skip=${skip}`;
  }

  getCatalogMetas() {
    return [];
  }

  getAnalyticEvent(event, id) {
    if (id) {
      return `${event}-${id}`;
    }

    return `${event}-${this.getName()}`;
  }

  async handleCatalog(args) {
    if (
      args.type === Provider.TYPE &&
      this.activate(args.id)
    ) {
      logger.info(
        { args },
        'handleCatalog'
      );

      let url =
        this.getInitialUrl(args.id);

      if (args.extra) {
        if (args.extra.search) {
          url =
            this.handleSearch(args);
        }

        if (args.extra.genre) {
          url =
            this.handleGenre(args);
        }
      }

      if (args.extra.skip) {
        const paginated =
          this.handlePagination(
            url,
            args
          );

        if (
          paginated.startsWith(
            'http'
          )
        ) {
          url = paginated;
        } else {
          url += paginated;
        }
      }

      if (
        url.match(
          /https?:\/\/.*https?:\/\//
        )
      ) {
        logger.error(
          { url },
          'Broken URL detected'
        );

        return { metas: [] };
      }

      const html =
        await this.fetchHtml(
          url
        ).catch(() => '');

      const metas =
        this.getCatalogMetas
          .length >= 2
          ? this.getCatalogMetas(
              html,
              url
            )
          : this.getCatalogMetas(
              html
            );

      logger.debug(
        {
          metasSize:
            metas.length
        },
        'catalog'
      );

      return { metas };
    }

    return { metas: [] };
  }

  async handleMeta(args) {
    if (
      args.type === Provider.TYPE &&
      this.activate(args.id)
    ) {
      const meta =
        await this.getMetadata(
          args
        );

      return { meta };
    }

    return { meta: {} };
  }

  async getMetadata(args) {
    logger.info(
      { args },
      'getMetadata'
    );

    const { id } = args;

    const result =
      await this.fetchHtml(id)
        .then((html) =>
          this.parseVideoPage({
            id,
            html
          })
        );

    if (
      result &&
      result.metaResponse
    ) {
      return result.metaResponse;
    }

    return result;
  }

  async handleStream(args) {
    const { id } = args;

    if (
      args.type === Provider.TYPE &&
      this.activate(id)
    ) {
      logger.info(
        { args },
        'handleStream'
      );

      return this.processStreams(
        args
      );
    }

    return { streams: [] };
  }

  async processStreams({
    id
  }) {
    const html =
      await this.fetchHtml(id);

    const hls = html.match(
      /https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i
    );

    if (hls) {
      return this.getStreams({
        videoPageUrl:
          this.cleanUrl(hls[0])
      });
    }

    const dash = html.match(
      /https?:\/\/[^\s"'<>]+\.mpd[^\s"'<>]*/i
    );

    if (dash) {
      return {
        streams: [
          {
            type: 'movie',
            url:
              this.cleanUrl(
                dash[0]
              ),
            name: 'DASH'
          }
        ]
      };
    }

    const meta =
      await this.parseVideoPage({
        id,
        html
      });

    if (!meta) {
      return { streams: [] };
    }

    if (
      meta.streams &&
      meta.streams.length
    ) {
      return {
        streams: meta.streams
      };
    }

    return { streams: [] };
  }

  getStreams(meta) {
    if (!meta.videoPageUrl) {
      return Promise.resolve({
        streams: []
      });
    }

    if (
      /\.mp4(\?|$)/i.test(
        meta.videoPageUrl
      )
    ) {
      return Promise.resolve({
        streams: [
          {
            type: 'movie',
            url:
              meta.videoPageUrl,
            name: 'MP4'
          }
        ]
      });
    }

    return this.fetchHtml(
      meta.videoPageUrl
    )
      .then((content) => {
        if (
          content.includes(
            '#EXTM3U'
          )
        ) {
          return this.parseM3u8(
            content
          );
        }

        return [];
      })

      .then((streams) =>
        streams.map((stream) =>
          this.transformStream(
            meta.videoPageUrl,
            stream
          )
        )
      )

      .then((streams) => ({
        streams
      }));
  }

  transformStream(
    baseUrl,
    stream
  ) {
    if (!stream.url) {
      return stream;
    }

    if (
      stream.url.startsWith(
        'http'
      )
    ) {
      return stream;
    }

    const base =
      baseUrl.substring(
        0,
        baseUrl.lastIndexOf('/') + 1
      );

    return {
      ...stream,
      url: base + stream.url
    };
  }

  parseM3u8(content) {
    const streams = [];

    const parser =
      new m3u8.Parser();

    parser.push(content);
    parser.end();

    try {
      parser.manifest.playlists.forEach(
        (playlist) => {
          const height =
            playlist.attributes
              ?.RESOLUTION
              ?.height || 'auto';

          streams.push({
            resolution:
              height + 'p',

            url: playlist.uri
          });
        }
      );

      streams.sort(
        (a, b) =>
          parseInt(
            b.resolution
          ) -
          parseInt(
            a.resolution
          )
      );

      return streams.map(
        (stream) => ({
          type: 'movie',
          url: stream.url,
          name:
            stream.resolution,
          behaviorHints: {
            notWebReady: true
          }
        })
      );
    } catch (e) {
      logger.error(
        { error: e.message },
        'parseM3u8 error'
      );

      return streams;
    }
  }

  parseVideoPage() {
    return {};
  }

  track() {}
}

module.exports = Provider;
module.exports.client = client;
module.exports.jar = jar;