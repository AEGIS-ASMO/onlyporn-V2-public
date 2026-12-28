const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');
const m3u8 = require('m3u8-parser');
const logger = require('../logger');
const { BoundedCache } = require('../utils/cache');
const { orderStreams } = require('../utils/stream-order');
const {
  safeLookup,
  validateRedirectOptions,
} = require('../utils/network-security');

// Cookies are domain-scoped by tough-cookie. Keep the HTTP agent shared so
// keep-alive connections can be reused, while response caching is provider-scoped.
const jar = new CookieJar();
const client = wrapper(axios.create({
  jar,

  // Use direct connections so DNS validation applies to destinations.
  proxy: false,

  timeout: 15000,
  maxRedirects: 5,
  maxContentLength: 8 * 1024 * 1024,
  maxBodyLength: 8 * 1024 * 1024,
}));
const responseCache = new BoundedCache({
  maxEntries: 100,
  ttlMs: 5000,
  maxBytes: 16 * 1024 * 1024,
});
const pending = new Map();
const jsonPending = new Map();
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';


function stableSerialize(value) {
  if (value instanceof URLSearchParams) {
    return JSON.stringify(value.toString());
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
      .join(',')}}`;
  }

  return JSON.stringify(value);
}


function cacheKey(providerName, url, options = {}) {
  const headers = options.headers || {};

  const headerKey = Object.entries(headers)
    .map(([key, value]) => [
      key.toLowerCase(),
      stableSerialize(value),
    ])
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
    .join('|');

  const paramsKey = stableSerialize(options.params ?? null);
  const responseType = options.responseType || '';

  // Distinguish requests with different resource constraints.
  const limitsKey = [
    `timeout:${options.timeout ?? ''}`,
    `maxContentLength:${options.maxContentLength ?? ''}`,
    `maxRedirects:${options.maxRedirects ?? ''}`,
  ].join('|');

  return [
    providerName,
    url,
    `headers:${headerKey}`,
    `params:${paramsKey}`,
    `responseType:${responseType}`,
    `limits:${limitsKey}`,
  ].join('|');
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

  // Optional test hook. Observer failures must never affect provider requests.
  reportRequestDiagnostic(event = {}) {
    if (typeof this.requestDiagnosticObserver !== 'function') return;

    try {
      this.requestDiagnosticObserver({
        provider: this.getName(),
        ...event,
      });
    } catch {
      // Diagnostics are observational only and cannot change runtime behaviour.
    }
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
  // Internal option used by providers with their own retry policy.
  const { throwOnError = false, ...axiosOptions } = options;

  if (typeof url !== 'string' || !url.trim()) {
    this.reportRequestDiagnostic({
      kind: 'html',
      method: 'GET',
      url: String(url ?? ''),
      outcome: 'rejected',
      reason: 'empty or non-string URL',
    });
    return '';
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);

    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      this.reportRequestDiagnostic({
        kind: 'html',
        method: 'GET',
        url: parsedUrl.href,
        outcome: 'rejected',
        reason: 'unsupported protocol or URL credentials',
      });
      return '';
    }
  } catch {
    this.reportRequestDiagnostic({
      kind: 'html',
      method: 'GET',
      url: String(url),
      outcome: 'rejected',
      reason: 'malformed URL',
    });
    return '';
  }

  const requestOptions = {
    ...axiosOptions,
    proxy: false,
lookup: safeLookup,
beforeRedirect: validateRedirectOptions,
maxRedirects: Math.min(
  5,
  Math.max(
    0,
    Number.isInteger(axiosOptions.maxRedirects)
      ? axiosOptions.maxRedirects
      : 5
  )
),
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      ...(this.baseUrl
        ? { Referer: this.baseUrl, Origin: this.baseUrl }
        : {}),
      ...(options.headers || {}),
    },
    timeout: axiosOptions.timeout || 15000,
    responseType: 'text',
  };

  const responseKey = cacheKey(
    this.getName(),
    parsedUrl.href,
    requestOptions
  );

  // Individual cancellation requests must not share pending work
  // or bypass their own cancellation behaviour through the cache.
  const canDeduplicate =
    !axiosOptions.signal && !axiosOptions.cancelToken;

  if (canDeduplicate) {
    const cached = responseCache.get(responseKey);

    if (cached !== undefined) {
      this.reportRequestDiagnostic({
        kind: 'html',
        method: 'GET',
        url: parsedUrl.href,
        outcome: 'cache-hit',
        data: cached,
      });
      return cached;
    }
  }

  const key =
    `${responseKey}|throwOnError:${Boolean(throwOnError)}`;

  if (canDeduplicate && pending.has(key)) {
    this.reportRequestDiagnostic({
      kind: 'html',
      method: 'GET',
      url: parsedUrl.href,
      outcome: 'shared-inflight-request',
    });
    return pending.get(key);
  }

  const request = client.get(parsedUrl.href, requestOptions)
    .then(response => {
      const data =
        typeof response.data === 'string'
          ? response.data
          : String(response.data ?? '');

      this.reportRequestDiagnostic({
        kind: 'html',
        method: 'GET',
        url: parsedUrl.href,
        finalUrl: response.request?.res?.responseUrl ||
          response.request?._redirectable?._currentUrl ||
          response.config?.url,
        outcome: 'response',
        status: response.status,
        statusText: response.statusText,
        contentType: response.headers?.['content-type'],
        data,
      });

      if (data && canDeduplicate) {
        responseCache.set(responseKey, data);
      }

      return data;
    })
    .catch(error => {
      this.reportRequestDiagnostic({
        kind: 'html',
        method: 'GET',
        url: parsedUrl.href,
        finalUrl: error.response?.request?.res?.responseUrl ||
          error.response?.request?._redirectable?._currentUrl ||
          error.config?.url,
        outcome: 'network-error',
        status: error.response?.status,
        statusText: error.response?.statusText,
        code: error.code,
        error: error.message,
        contentType: error.response?.headers?.['content-type'],
        data: error.response?.data,
      });

      logger.warn({
        provider: this.getName(),
        host: parsedUrl.hostname,
        status: error.response?.status,
        code: error.code,
      }, 'HTML request failed');

      if (throwOnError) throw error;

      return '';
    })
    .finally(() => {
      if (
        canDeduplicate &&
        pending.get(key) === request
      ) {
        pending.delete(key);
      }
    });

  if (canDeduplicate) {
    pending.set(key, request);
  }

  return request;
}


  
async fetchJson(url, options = {}) {
  if (typeof url !== 'string' || !url.trim()) {
    this.reportRequestDiagnostic({
      kind: 'json',
      method: 'GET',
      url: String(url ?? ''),
      outcome: 'rejected',
      reason: 'empty or non-string URL',
    });
    return null;
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(url);

    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      this.reportRequestDiagnostic({
        kind: 'json',
        method: 'GET',
        url: parsedUrl.href,
        outcome: 'rejected',
        reason: 'unsupported protocol or URL credentials',
      });
      return null;
    }
  } catch {
    this.reportRequestDiagnostic({
      kind: 'json',
      method: 'GET',
      url: String(url),
      outcome: 'rejected',
      reason: 'malformed URL',
    });
    return null;
  }

  const requestOptions = {
    ...options,
    proxy: false,
lookup: safeLookup,
beforeRedirect: validateRedirectOptions,
maxRedirects: Math.min(
  5,
  Math.max(
    0,
    Number.isInteger(options.maxRedirects)
      ? options.maxRedirects
      : 5
  )
),
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json, text/plain, */*',
      ...(this.baseUrl ? { Referer: this.baseUrl } : {}),
      ...(options.headers || {}),
    },
    timeout: options.timeout || 15000,
    maxContentLength: options.maxContentLength || 4 * 1024 * 1024,
  };

  const key = `${cacheKey(
    this.getName(),
    parsedUrl.href,
    requestOptions
  )}|json`;

  // Do not share requests that have individual cancellation signals.
  const canDeduplicate = !options.signal && !options.cancelToken;

  if (canDeduplicate && jsonPending.has(key)) {
    this.reportRequestDiagnostic({
      kind: 'json',
      method: 'GET',
      url: parsedUrl.href,
      outcome: 'shared-inflight-request',
    });
    return jsonPending.get(key);
  }

  const request = client.get(parsedUrl.href, requestOptions)
    .then(response => {
      this.reportRequestDiagnostic({
        kind: 'json',
        method: 'GET',
        url: parsedUrl.href,
        finalUrl: response.request?.res?.responseUrl ||
          response.request?._redirectable?._currentUrl ||
          response.config?.url,
        outcome: 'response',
        status: response.status,
        statusText: response.statusText,
        contentType: response.headers?.['content-type'],
        data: response.data,
      });
      return response.data;
    })
    .catch(error => {
      this.reportRequestDiagnostic({
        kind: 'json',
        method: 'GET',
        url: parsedUrl.href,
        finalUrl: error.response?.request?.res?.responseUrl ||
          error.response?.request?._redirectable?._currentUrl ||
          error.config?.url,
        outcome: 'network-error',
        status: error.response?.status,
        statusText: error.response?.statusText,
        code: error.code,
        error: error.message,
        contentType: error.response?.headers?.['content-type'],
        data: error.response?.data,
      });

      logger.warn({
        provider: this.getName(),
        host: parsedUrl.hostname,
        status: error.response?.status,
        code: error.code,
      }, 'JSON request failed');

      return null;
    })
    .finally(() => {
      if (
        canDeduplicate &&
        jsonPending.get(key) === request
      ) {
        jsonPending.delete(key);
      }
    });

  if (canDeduplicate) {
    jsonPending.set(key, request);
  }

  return request;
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

  shouldCollectCatalogFromFirstPage() {
    return false;
  }

  async collectCatalogWindow({
    skip = 0,
    pageSize = 100,
    sourcePageSize = this.limit,
    fromFirstPage = false,
    maxSourcePages = 100,
    fetchPage,
  } = {}) {
    if (typeof fetchPage !== 'function') return [];

    const normalizedSkip = Math.max(0, Math.floor(Number(skip) || 0));
    const normalizedPageSize = Math.max(1, Math.floor(Number(pageSize) || 100));
    const normalizedSourcePageSize = Math.max(
      1,
      Math.floor(Number(sourcePageSize) || this.limit || Provider.LIMIT)
    );
    const firstSourcePage = fromFirstPage
      ? 1
      : Math.floor(normalizedSkip / normalizedSourcePageSize) + 1;
    const offset = fromFirstPage
      ? normalizedSkip
      : normalizedSkip % normalizedSourcePageSize;
    const requiredCount = offset + normalizedPageSize;
    const accumulated = [];
    const seen = new Set();

    for (
      let sourcePage = firstSourcePage, pagesFetched = 0;
      pagesFetched < maxSourcePages && accumulated.length < requiredCount;
      sourcePage += 1, pagesFetched += 1
    ) {
      const pageMetas = await fetchPage(sourcePage);
      if (!Array.isArray(pageMetas) || pageMetas.length === 0) break;

      let added = 0;
      for (const item of pageMetas) {
        if (!item?.id) continue;

        const id = String(item.id);
        if (seen.has(id)) continue;

        seen.add(id);
        accumulated.push(item);
        added += 1;
      }

      // A repeated page cannot advance this logical result window.
      if (added === 0) break;
    }

    return accumulated.slice(offset, offset + normalizedPageSize);
  }

  async handleCatalog(args = {}) {
    if (args.type !== Provider.TYPE || !this.activate(args.id)) return { metas: [] };

    const extra = args.extra || {};
    logger.debug({
      provider: this.getName(),
      catalogId: args.id,
      extra: { ...extra, search: extra.search ? '[provided]' : undefined },
    }, 'handleCatalog');

    let url = this.getInitialUrl(args.id);
    if (extra.search) {
      url = this.handleSearch({ ...args, extra });
    } else if (extra.genre) {
      url = this.handleGenre({ ...args, extra });
    }

    const skip = Math.max(0, Math.floor(Number(extra.skip) || 0));
    const metas = await this.collectCatalogWindow({
      skip,
      pageSize: 100,
      fromFirstPage: this.shouldCollectCatalogFromFirstPage(args),
      sourcePageSize: this.limit,
      fetchPage: async sourcePage => {
        let pageUrl = url;

        if (sourcePage > 1) {
          const paginated = this.handlePagination(url, {
            ...args,
            extra: {
              ...extra,
              skip: (sourcePage - 1) * this.limit,
            },
          });
          pageUrl = appendQueryOrPath(
            url,
            paginated === url ? '' : paginated
          );
        }

        const html = await this.fetchHtml(pageUrl);
        const pageMetas = this.getCatalogMetas(html);
        return Array.isArray(pageMetas) ? pageMetas : [];
      },
    });

    logger.debug({
      provider: this.getName(),
      metasSize: metas.length,
      skip,
    }, 'catalog parsed');

    return { metas };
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

    if (args.type !== Provider.TYPE || !this.activate(id)) {
      return { streams: [] };
    }

    logger.info({ args }, 'handleStream');

    const result = await this.processStreams(args);
    if (!result || !Array.isArray(result.streams)) {
      return { streams: [] };
    }

    // Return every verified candidate, ranked best-first. Stremio's stream
    // protocol accepts an ordered list, not an automatic failover instruction.
    return {
      ...result,
      streams: orderStreams(result.streams),
    };
  }

  async processStreams({ id }) {

    const html = await this.fetchHtml(id);

    const hls = html.match(/https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/i);
    if (hls) {
      return this.getStreams({ videoPageUrl: this.cleanUrl(hls[0]) });
    }

    const dash = html.match(/https?:\/\/[^\s"'<>]+\.mpd[^\s"'<>]*/i);
    if (dash) {
  const stream = this.transformStream(id, {
    type: Provider.TYPE,
    url: this.cleanUrl(dash[0]),
    name: 'DASH',
    behaviorHints: {
      notWebReady: true,
    },
  });

  if (stream) {
    return { streams: [stream] };
  }
} 

    const meta = await this.parseVideoPage({ id, html });

if (!meta) {
  return { streams: [] };
}

// Use provider-specific streams when available.
if (Array.isArray(meta.streams) && meta.streams.length) {
  const streams = meta.streams
    .map(stream => this.transformStream(id, stream))
    .filter(Boolean);

  if (streams.length) {
    return { streams };
  }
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
  const stream = this.transformStream(id, {
    type: Provider.TYPE,
    url: this.cleanUrl(mp4[0]),
    name: 'MP4',
    behaviorHints: {
      notWebReady: false,
    },
  });

  if (stream) {
    return { streams: [stream] };
  }
}

    return { streams: [] };
  }

  

getStreams(meta) {
  if (
    !meta ||
    typeof meta.videoPageUrl !== 'string' ||
    !meta.videoPageUrl.trim()
  ) {
    return Promise.resolve({ streams: [] });
  }

  let playlistUrl;

  try {
    playlistUrl = new URL(
      this.cleanUrl(meta.videoPageUrl),
      this.baseUrl
    );

    if (!['http:', 'https:'].includes(playlistUrl.protocol)) {
      return Promise.resolve({ streams: [] });
    }
  } catch {
    return Promise.resolve({ streams: [] });
  }

  // Handle direct file sources without downloading them as HTML.
  const directExtension = playlistUrl.pathname.match(/\.(mp4|m4v|webm)$/i)?.[1]?.toLowerCase();
  if (directExtension) {
    const stream = this.transformStream(playlistUrl.href, {
      type: Provider.TYPE,
      url: playlistUrl.href,
      name: directExtension === 'webm' ? 'WEBM' : 'MP4',
      ...(directExtension === 'webm'
        ? { behaviorHints: { notWebReady: true } }
        : {}),
    });

    return Promise.resolve({
      streams: stream ? [stream] : [],
    });
  }

  return this.fetchHtml(playlistUrl.href)
  .catch(error => {
    logger.warn({
      provider: this.getName(),
      host: playlistUrl.hostname,
      code: error.code,
    }, 'HLS playlist fetch failed');

    return '';
  })
  .then(content => {
    // If the CDN cannot be reached by the addon,
    // let Stremio attempt to play the original HLS URL.
    if (!content) {
      logger.debug({
        provider: this.getName(),
        host: playlistUrl.hostname,
      }, 'Using direct HLS URL fallback');

      return [{
        type: Provider.TYPE,
        url: playlistUrl.href,
        name: 'HLS',
        behaviorHints: {
          notWebReady: true,
        },
      }];
    }

    // Do not accept HTML error pages as HLS playlists.
    if (!content.includes('#EXTM3U')) {
      return [];
    }

      // Master playlist: extract available quality variants.
      const streams = this.parseM3u8(content);

      if (streams.length > 0) {
        return streams;
      }

      // Media playlist: return its original URL directly.
      const isMediaPlaylist =
        /^#EXTINF\s*:/m.test(content) ||
        /^#EXT-X-TARGETDURATION\s*:/m.test(content);

      if (!isMediaPlaylist) {
        return [];
      }

      return [{
        type: Provider.TYPE,
        url: playlistUrl.href,
        name: 'HLS',
        behaviorHints: {
          notWebReady: true,
        },
      }];
    })
    .then(streams => ({
      streams: streams
        .map(stream =>
          this.transformStream(playlistUrl.href, stream)
        )
        .filter(Boolean),
    }));
}



  
transformStream(baseUrl, stream) {
  if (
    !stream ||
    typeof stream !== 'object' ||
    typeof stream.url !== 'string' ||
    !stream.url.trim()
  ) {
    return null;
  }

  try {
    const parsed = new URL(stream.url, baseUrl);

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    ) {
      logger.warn({
        provider: this.getName(),
        protocol: parsed.protocol,
      }, 'Rejected unsupported or credentialed stream URL');

      return null;
    }

    return {
      ...stream,
      url: parsed.href,
    };
  } catch (error) {
    logger.warn({
      provider: this.getName(),
      error: error.message,
    }, 'Invalid stream URL');

    return null;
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