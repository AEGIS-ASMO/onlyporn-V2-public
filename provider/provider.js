const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');
const m3u8 = require('m3u8-parser');
const logger = require('../logger');
const { BoundedCache } = require('../utils/cache');

// Cookies are domain-scoped by tough-cookie. Keep the HTTP agent shared so
// keep-alive connections can be reused, while response caching is provider-scoped.
const jar = new CookieJar();
const client = wrapper(axios.create({
  jar,
  timeout: 15000,
  maxRedirects: 5,
  maxContentLength: 8 * 1024 * 1024,
  maxBodyLength: 8 * 1024 * 1024,
}));
const responseCache = new BoundedCache({ maxEntries: 500, ttlMs: 5000 });
const pending = new Map();
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';

function cacheKey(providerName, url, options = {}) {
  const headers = options.headers || {};
  // Header-sensitive cache keys avoid serving one request's variant to another.
  const headerKey = Object.keys(headers).sort().map(key =>
    `${key.toLowerCase()}:${String(headers[key])}`
  ).join('|');
  return `${providerName}|${url}|${headerKey}`;
}

function appendQueryOrPath(baseUrl, suffix) {
  if (!suffix) return baseUrl;
  if (/^https?:\/\//i.test(suffix)) return suffix;

  // Existing provider handlers may return a query string or a path suffix.
  if (suffix.startsWith('?')) {
    const url = new URL(baseUrl);
    const params = new URLSearchParams(suffix.slice(1));
    for (const [key, value] of params) url.searchParams.set(key, value);
    return url.href;
  }
  return new URL(suffix, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).href;
}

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
    if (typeof catalogId !== 'string' || !catalogId) return false;

    // Catalog IDs are namespaced; video IDs are normally absolute provider URLs.
    if (catalogId === this.getName() || catalogId.startsWith(`${this.getName()}.`) ||
        catalogId.startsWith(`${this.getName()}:`)) return true;

    try {
      const parsed = new URL(catalogId);
      const host = parsed.hostname.toLowerCase();
      const providerHost = new URL(this.baseUrl).hostname.toLowerCase();
      return host === providerHost || host.endsWith(`.${providerHost}`);
    } catch {
      return false;
    }
  }

  getInitialUrl() {
    return this.baseUrl;
  }

  static create() {
    return new Provider('', 'default');
  }

  async fetchHtml(url, options = {}) {
    // `throwOnError` is an internal opt-in for providers with their own retry
    // policy. Never pass it through to Axios as a request option.
    const { throwOnError = false, ...axiosOptions } = options;
    if (typeof url !== 'string' || !url.trim()) return '';

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) return '';
    } catch {
      return '';
    }

    const requestOptions = {
      ...axiosOptions,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(this.baseUrl ? { Referer: this.baseUrl, Origin: this.baseUrl } : {}),
        ...(options.headers || {}),
      },
      timeout: axiosOptions.timeout || 15000,
      responseType: 'text',
    };
    const responseKey = cacheKey(this.getName(), parsedUrl.href, requestOptions);
    const key = `${responseKey}|throwOnError:${Boolean(throwOnError)}`;
    const cached = responseCache.get(responseKey);
    if (cached !== undefined) return cached;
    if (pending.has(key)) return pending.get(key);

    const request = client.get(parsedUrl.href, requestOptions)
      .then(response => {
        const data = typeof response.data === 'string' ? response.data : String(response.data ?? '');
        if (data) responseCache.set(responseKey, data);
        return data;
      })
      .catch(error => {
        logger.warn({ provider: this.getName(), host: parsedUrl.hostname, status: error.response?.status, code: error.code }, 'HTML request failed');
        if (throwOnError) throw error;
        return '';
      })
      .finally(() => pending.delete(key));

    pending.set(key, request);
    return request;
  }

  async fetchJson(url, options = {}) {
    if (typeof url !== 'string' || !url.trim()) return null;
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) return null;
    } catch {
      return null;
    }

    try {
      const response = await client.get(parsedUrl.href, {
        ...options,
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'application/json, text/plain, */*',
          ...(this.baseUrl ? { Referer: this.baseUrl } : {}),
          ...(options.headers || {}),
        },
        timeout: options.timeout || 15000,
        maxContentLength: options.maxContentLength || 4 * 1024 * 1024,
      });
      return response.data;
    } catch (error) {
      logger.warn({ provider: this.getName(), host: parsedUrl.hostname, status: error.response?.status, code: error.code }, 'JSON request failed');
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
    const offset = Number(skip) || 0;
    if (offset <= 0) return '';
    // Stremio skip is a zero-based item offset; providers use page 1 as first page.
    return String(Math.floor(offset / this.limit) + 1);
  }

  handleSearch({ extra: { search: keyword } }) {
    return `/search/${keyword}/`;
  }

  handleGenre({ extra: { genre } }) {
    return '?genre=' + genre;
  }

  handlePagination(url, { extra: { skip } }) {
    return `?skip=${skip}`;
  }

  getCatalogMetas() {
    return [];
  }

  getAnalyticEvent(event, id) {
    if (id) return `${event}-${id}`;
    return `${event}-${this.getName()}`;
  }

  async handleCatalog(args = {}) {
    if (args.type !== Provider.TYPE || !this.activate(args.id)) return { metas: [] };

    const extra = args.extra || {};
    logger.debug({ provider: this.getName(), catalogId: args.id, extra: { ...extra, search: extra.search ? '[provided]' : undefined } }, 'handleCatalog');

    let url = this.getInitialUrl(args.id);
    if (extra.search) {
      url = this.handleSearch({ ...args, extra });
    } else if (extra.genre) {
      url = this.handleGenre({ ...args, extra });
    }

    if (extra.skip != null && Number(extra.skip) > 0) {
      const paginated = this.handlePagination(url, { ...args, extra });
      url = appendQueryOrPath(url, paginated === url ? '' : paginated);
    }

    const html = await this.fetchHtml(url);
    const metas = this.getCatalogMetas.length >= 2
      ? this.getCatalogMetas(html, url)
      : this.getCatalogMetas(html);

    logger.debug({ provider: this.getName(), metasSize: Array.isArray(metas) ? metas.length : 0 }, 'catalog parsed');
    return { metas: Array.isArray(metas) ? metas : [] };
  }

  async handleMeta(args) {

    if (args.type === Provider.TYPE && this.activate(args.id)) {
      const meta = await this.getMetadata(args);
      return { meta };
    }

    return { meta: {} };
  }

  async getMetadata(args) {

    logger.info({ args }, 'getMetadata');

    const { id } = args;

    const result = await this.fetchHtml(id)
      .then(html => this.parseVideoPage({ id, html }));

    if (result && result.metaResponse) {
      return result.metaResponse;
    }

    return result;
  }

  async handleStream(args) {

    const { id } = args;

    if (args.type === Provider.TYPE && this.activate(id)) {

      logger.info({ args }, 'handleStream');

      return this.processStreams(args);
    }

    return { streams: [] };
  }

  async processStreams({ id }) {

    const html = await this.fetchHtml(id);

    const hls = html.match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
    if (hls) {
      return this.getStreams({ videoPageUrl: this.cleanUrl(hls[0]) });
    }

    const dash = html.match(/https?:\/\/[^\s"'<>]+\.mpd[^\s"'<>]*/i);
    if (dash) {
      return {
        streams: [{
          type: 'movie',
          url: this.cleanUrl(dash[0]),
          name: 'DASH'
        }]
      };
    } 

    const meta = await this.parseVideoPage({ id, html });

if (!meta) {
  return { streams: [] };
}

// 🔥 USE CUSTOM STREAMS IF AVAILABLE
if (meta.streams && meta.streams.length) {
  return { streams: meta.streams };
}

    if (meta.videoPageUrl && meta.videoPageUrl.includes('/embed/')) {

      const embedHtml = await this.fetchHtml(meta.videoPageUrl);

      const m3u8 = embedHtml.match(/(?:https?:)?\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);

      if (m3u8) {

        let url = m3u8[0];

        if (url.startsWith("//")) {
          url = "https:" + url;
        }

        meta.videoPageUrl = this.cleanUrl(url);
      }
    }

    const result = await this.getStreams(meta);

    if (result.streams && result.streams.length) {
      return result;
    }

    const mp4 = html.match(/https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*/i);
    if (mp4) {
      return {
        streams: [{
          type: 'movie',
          url: this.cleanUrl(mp4[0]),
          name: 'MP4',
          behaviorHints: {
            notWebReady: false
          }
        }]
      };
    }

    return { streams: [] };
  }

  getStreams(meta) {

    if (!meta.videoPageUrl) {
      return Promise.resolve({ streams: [] });
    }

    if (/\.mp4(\?|$)/i.test(meta.videoPageUrl)) {
      return Promise.resolve({
        streams: [{
          type: 'movie',
          url: meta.videoPageUrl,
          name: 'MP4'
        }]
      });
    }

    return this.fetchHtml(meta.videoPageUrl)

      .then(content => {

        if (content.includes("#EXTM3U")) {
          return this.parseM3u8(content);
        }

        return [];

      })

      .then(streams =>
        streams.map(stream =>
          this.transformStream(meta.videoPageUrl, stream)
        )
      )

      .then(streams => ({ streams }));
  }

  transformStream(baseUrl, stream) {
    if (!stream.url) return stream;
    try {
      return { ...stream, url: new URL(stream.url, baseUrl).href };
    } catch (error) {
      logger.warn({ provider: this.getName(), error: error.message }, 'Invalid stream URL');
      return stream;
    }
  }

  parseM3u8(content) {
    if (typeof content !== 'string' || !content.includes('#EXTM3U')) return [];

    try {
      const parser = new m3u8.Parser();
      parser.push(content);
      parser.end();
      const playlists = parser.manifest?.playlists || [];

      return playlists.map(playlist => {
        const attributes = playlist.attributes || {};
        const resolution = attributes.RESOLUTION || {};
        const height = Number(resolution.height) || null;
        const width = Number(resolution.width) || null;
        const bandwidth = Number(attributes.BANDWIDTH) || null;
        const averageBandwidth = Number(attributes['AVERAGE-BANDWIDTH']) || null;
        const codecs = attributes.CODECS || undefined;
        const frameRate = Number(attributes['FRAME-RATE']) || undefined;
        return {
          type: 'movie',
          url: playlist.uri,
          name: height ? `${height}p` : (bandwidth ? `${Math.round(bandwidth / 1000)} kbps` : 'HLS'),
          ...(height ? { resolution: `${height}p`, height } : {}),
          ...(width ? { width } : {}),
          ...(bandwidth ? { bandwidth } : {}),
          ...(averageBandwidth ? { averageBandwidth } : {}),
          ...(codecs ? { codecs } : {}),
          ...(frameRate ? { frameRate } : {}),
          behaviorHints: { notWebReady: true },
        };
      }).sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0));
    } catch (error) {
      logger.warn({ provider: this.getName(), error: error.message }, 'HLS playlist parse failed');
      return [];
    }
  }

  parseVideoPage() {
    return {};
  }

  track() {}

}

module.exports = Provider;