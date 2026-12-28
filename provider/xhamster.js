const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');
const { orderStreams } = require('../utils/stream-order');
const { getCssBackgroundUrl } = require('../utils/image-source');


const META_TTL = 1000 * 60 * 10;
const HTML_TTL = 1000 * 60 * 5;

const metaCache = new BoundedCache({
  maxEntries: 100,
  ttlMs: META_TTL,
  maxBytes: 2 * 1024 * 1024,
});

const htmlCache = new BoundedCache({
  maxEntries: 30,
  ttlMs: HTML_TTL,
  maxBytes: 8 * 1024 * 1024,
});

// Stores active promises, not persistent response data.
const inFlight = new Map();

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function getShortRetryAfterMs(error) {
  const headers = error?.response?.headers;
  const header = typeof headers?.get === 'function'
    ? headers.get('retry-after')
    : (headers?.['retry-after'] ?? headers?.['Retry-After']);

  if (header == null) return null;

  const value = String(Array.isArray(header) ? header[0] : header).trim();
  if (!value) return null;

  const seconds = Number(value);
  const delayMs = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();

  return Number.isFinite(delayMs) && delayMs > 0 && delayMs <= 5000
    ? delayMs
    : null;
}

function isRetryableError(error) {
  const status = error?.response?.status;
  if ([408, 425, 500, 502, 503, 504, 520, 522, 523, 524].includes(status)) return true;
  return !error?.response && ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNABORTED', 'ERR_NETWORK'].includes(error?.code);
}

function resolvePageImageUrl(value, baseUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const url = new URL(value, baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function isUsablePayload(url, body) {
  if (typeof body !== 'string' || !body.trim()) return false;
  let pathname = '';
  try {
  pathname = new URL(url).pathname;
} catch {
  // Invalid URL; pathname remains empty.
}
  // Playlist fetches legitimately return text rather than HTML.
  if (/\.m3u8$/i.test(pathname)) return body.includes('#EXTM3U');
  return body.length > 1000;
}

const pathMappings = {
  'Best (Daily)': '/4k/best/daily',
  'Best (Weekly)': '/4k/best/weekly',
  'Best (Monthly)': '/4k/best/monthly',
};

class XhamsterProvider extends Provider {

  constructor() {
    super('https://xhamster.com', 'xhamster', 40);
  }

  shouldCollectCatalogFromFirstPage() {
    return true;
  }

  static create() {
    return new XhamsterProvider();
  }

  toSlug(str) {
    return str
      .toLowerCase()
      .replace(/\s*&\s*/g, '-')
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
  }

async fetchHtml(url) {
  const cached = htmlCache.get(url);

  if (cached !== undefined) {
    return cached;
  }

  if (inFlight.has(url)) {
    return inFlight.get(url);
  }

  const promise = (async () => {
    let parsedUrl;

    try {
      parsedUrl = new URL(url);

      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        return '';
      }
    } catch {
      return '';
    }

    const candidates = [url];

    // Preserve the alternate hostname fallback.
    if (parsedUrl.hostname === 'xhamster.com') {
      const alternate = new URL(url);
      alternate.hostname = 'www.xhamster.com';
      candidates.push(alternate.href);
    } else if (parsedUrl.hostname === 'www.xhamster.com') {
      const alternate = new URL(url);
      alternate.hostname = 'xhamster.com';
      candidates.push(alternate.href);
    }

    // Maximum total time spent attempting this URL.
    const deadline = Date.now() + 25000;
    const maxAttempts = 2;

    let rateLimited = false;

    for (const candidate of [...new Set(candidates)]) {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const remaining = deadline - Date.now();

        if (remaining <= 0) break;

        let html = '';

        try {
          const origin = new URL(candidate).origin;

          html = await super.fetchHtml(candidate, {
            throwOnError: true,
            timeout: Math.min(8000, remaining),
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              'Accept':
                'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
              'Accept-Language': 'en-US,en;q=0.9',
              'Referer': `${origin}/`,
              'Cookie':
                'x_content_preference_index=straight; parental-control=yes',
            },
          });
        } catch (error) {
          logger.debug({
            provider: 'xhamster',
            attempt: attempt + 1,
            status: error.response?.status,
            code: error.code,
          }, 'XHamster request attempt failed');

          if (error.response?.status === 429) {
            const retryAfterMs = getShortRetryAfterMs(error);

            // A 429 must not trigger alternate-host probing. Retry the same
            // host at most once, and only when the server permits a short wait.
            if (
              retryAfterMs == null ||
              attempt === maxAttempts - 1 ||
              retryAfterMs > deadline - Date.now()
            ) {
              rateLimited = true;
              break;
            }

            await delay(retryAfterMs);
            continue;
          }

          if (
            !isRetryableError(error) ||
            attempt === maxAttempts - 1
          ) {
            break;
          }

          const wait = Math.min(300, deadline - Date.now());

          if (wait > 0) {
            await delay(wait);
          }

          continue;
        }

        if (isUsablePayload(candidate, html)) {
          htmlCache.set(url, html);
          return html;
        }

        // A non-empty blocked/challenge response may already be
        // cached by the shared HTTP layer. Try the alternate host
        // rather than repeating the same response.
        if (html && html.trim()) {
          break;
        }

        if (attempt < maxAttempts - 1) {
          const wait = Math.min(300, deadline - Date.now());

          if (wait > 0) {
            await delay(wait);
          }
        }
      }

      if (rateLimited || Date.now() >= deadline) break;
    }

    logger.warn({
      provider: 'xhamster',
      url: `${parsedUrl.origin}${parsedUrl.pathname}`,
    }, 'XHamster request exhausted its retry budget');

    return '';
  })();

  inFlight.set(url, promise);

  try {
    return await promise;
  } finally {
    inFlight.delete(url);
  }
}


  getInitialUrl() {
    return `${this.baseUrl}/4k/newest`;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  handleGenre({ extra: { genre } }) {
    if (!genre) return this.getInitialUrl();

    const slug = this.toSlug(genre);

    // 60FPS is a filter on the 4K Newest feed, not a separate category.
    if (slug === '60fps') {
      return `${this.baseUrl}/4k/newest?fps=60`;
    }

    // Trending is the unqualified 4K feed.
    if (slug === 'trending') {
      return `${this.baseUrl}/4k`;
    }

    if (pathMappings[genre]) {
      return this.baseUrl + pathMappings[genre];
    }

    return `${this.baseUrl}/categories/${slug}/4k/newest`;
  }

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);
    let parsed;

    try {
      parsed = new URL(url);
    } catch {
      return url;
    }

    // xHamster's FPS-filtered feed uses /4k/{page}?fps=60 (no
    // trailing slash and no /newest segment on paginated pages).
    const is60FpsFeed =
      parsed.searchParams.get('fps') === '60' &&
      /^\/4k(?:\/newest|\/\d+)?\/?$/.test(parsed.pathname);

    if (is60FpsFeed) {
      parsed.pathname = !page || page === '1'
        ? '/4k/newest'
        : `/4k/${page}`;
      return parsed.href;
    }

    if (!page || page === '1') {
      parsed.pathname = parsed.pathname.replace(/\/1\/?$/, '/');
      return parsed.href;
    }

    const basePath = parsed.pathname
      .replace(/\/$/, '')
      .replace(/\/\d+$/, '');
    parsed.pathname = basePath + '/' + page + '/';
    return parsed.href;
  }


  getCatalogMetas(html, seen = new Set()) {
    if (!html || html.length < 1000) return [];

    const metadataList = [];
    const $ = load(html);
    const domPosterByPage = new Map();

    $('.thumb-list__item a[href*="/videos/"], .video-thumb a[href*="/videos/"]').each((_, element) => {
      const $anchor = $(element);
      const pageUrl = resolvePageImageUrl($anchor.attr('href'), this.baseUrl);
      const $image = $anchor.find('img').first();
      if (!pageUrl || !$image.length) return;

      // The sampled markup exposes its larger 1280x720 image in src
      // and a smaller responsive candidate in srcset; keep the displayed src.
      const rawPoster =
        $image.attr('src') ||
        $image.attr('data-src') ||
        $image.attr('data-original') ||
        getCssBackgroundUrl($image.attr('style'));
      const poster = resolvePageImageUrl(rawPoster, this.baseUrl);
      if (poster) domPosterByPage.set(pageUrl, poster);
    });

    const match = html.match(/window\.initials\s*=\s*(\{.*?\});/s);

    if (match) {
      try {
        const json = JSON.parse(match[1]);
        const videos = [];
        const visited = new WeakSet();
        const candidateLimit = this.limit * 2;
        let reachedCandidateLimit = false;

        const extract = (obj, depth = 0) => {
          if (
            reachedCandidateLimit ||
            !obj ||
            typeof obj !== 'object' ||
            depth > 6
          ) return;
          if (visited.has(obj)) return;
          visited.add(obj);

          if (Array.isArray(obj)) {
            for (const item of obj) {
              if (reachedCandidateLimit) break;
              extract(item, depth + 1);
            }
            return;
          }

          if (
  obj.pageURL &&
  obj.title &&
  (obj.imageURL || obj.thumbURL)
) {
  if (!obj.pageURL.includes('/videos/')) return;

  // Exclude VR-only listings from the standard catalog.
  const title = obj.title.toLowerCase();

  // Check the title and site flag for VR markers.
if (obj.isVR === true) return;
if (/\bvr\b/.test(title)) return;
if (title.includes('virtual reality')) return;

  // Exclude vertical videos from the standard catalog.
  if (obj.isVertical === true) return;

  videos.push(obj);
            if (videos.length >= candidateLimit) {
              reachedCandidateLimit = true;
              return;
            }
          }

          for (const key of Object.keys(obj)) {
            if (reachedCandidateLimit) break;
            extract(obj[key], depth + 1);
          }
        };

        extract(json);

        for (const v of videos) {
          if (seen.has(v.pageURL)) continue;

          const pageUrl = resolvePageImageUrl(v.pageURL, this.baseUrl) || v.pageURL;
          const poster =
            domPosterByPage.get(pageUrl) ||
            resolvePageImageUrl(v.thumbURL || v.imageURL, this.baseUrl);

          metadataList.push(
            new meta.MetaPreview(
              v.pageURL,
              'movie',
              v.title,
              poster,
              {
      posterShape: 'landscape'
    }
            )
          );

          seen.add(v.pageURL);
        }

        // Prefer embedded JSON when it contains usable results.
        if (metadataList.length) return metadataList;

      } catch {
  // Embedded JSON was unavailable or invalid; use HTML parsing below.
}
    }

    // Fall back to HTML parsing when embedded JSON is unavailable.
    $('.thumb-list__item, .video-thumb').each((_, el) => {
      if (metadataList.length >= this.limit * 2) return false;

      const $a = $(el).find('a').first();

      let url = $a.attr('href');
      if (!url) return;
      if (!url.includes('/videos/')) return;

      if (!url.startsWith('http')) url = this.baseUrl + url;
      if (seen.has(url)) return;

      seen.add(url);

      const $img = $a.find('img').first();

      const poster = resolvePageImageUrl(
        $img.attr('src') ||
        $img.attr('data-src') ||
        $img.attr('data-original') ||
        getCssBackgroundUrl($img.attr('style')),
        this.baseUrl
      );

      const titleRaw = $img.attr('alt') || $a.attr('title') || '';
const titleLower = titleRaw.toLowerCase();

if (!titleRaw) return;

// Check VR markers without changing the displayed title.
if (/\bvr\b/.test(titleLower) || titleLower.includes('virtual reality')) return;

// Keep the original title for display.
metadataList.push(
  new meta.MetaPreview(
    url,
    'movie',
    titleRaw,
    poster,
    {
      posterShape: 'landscape'
    }
  )
);
    });

    return metadataList;
  }


async getMetadata(args) {
  let { id } = args;

  if (!id.startsWith('http')) {
    id = this.baseUrl + id;
  }

  const cached = metaCache.get(id);

  if (cached !== undefined) {
    return cached;
  }

  const html = await this.fetchHtml(id);
  const data = this.parseVideoPage({ id, html });

  // Never retain empty or unavailable metadata.
  if (data && (data.name || data.title || data.videoPageUrl)) {
    metaCache.set(id, data);
  }

  return data;
}


  parsePlayerPayload(html) {
    const source = String(html || '');
    const match =
      source.match(/window\.initials\s*=\s*(\{.*?\});/) ||
      source.match(/window\.initials\s*=\s*JSON\.parse\("(.+?)"\)/);

    if (!match) return null;

    try {
      if (match[1].startsWith('{')) return JSON.parse(match[1]);

      const decoded = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      return JSON.parse(decoded);
    } catch {
      return null;
    }
  }

  extractMediaSources(json) {
    const playerSources = json?.xplayerSettings?.sources;
    const videoModelSources = json?.videoModel?.sources;
    const hasPlayerSources =
      playerSources && typeof playerSources === 'object';
    const hasVideoModelSources =
      videoModelSources && typeof videoModelSources === 'object';

    if (!hasPlayerSources && !hasVideoModelSources) return [];

    const sources = [];
    const seen = new Set();
    const supportedGroups = ['hls', 'dash', 'mp4', 'webm'];
    const qualityPattern = /\b(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?\b/i;
    const codecPattern = /\b(h264|h265|hevc|av1|vp9)\b/i;

    const addSource = (rawUrl, formatHint, value, path, strictFormat) => {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;

      try {
        const url = new URL(rawUrl, this.baseUrl);
        if (
          !['http:', 'https:'].includes(url.protocol) ||
          url.username ||
          url.password
        ) return;

        const pathname = url.pathname.toLowerCase();
        const extensionFormat =
          pathname.endsWith('.m3u8') ? 'hls' :
          pathname.endsWith('.mpd') ? 'dash' :
          pathname.endsWith('.mp4') || pathname.endsWith('.m4v') ? 'mp4' :
          pathname.endsWith('.webm') ? 'webm' :
          null;

        // Player settings have explicit format groups, so require their URLs
        // to match the advertised extension. videoModel.sources contains
        // plain URLs grouped by format/quality and is classified by extension.
        const format = extensionFormat || (
          !strictFormat && supportedGroups.includes(formatHint)
            ? formatHint
            : null
        );

        if (!format || (strictFormat && format !== formatHint)) return;
        if (seen.has(url.href)) return;

        const metadata = value && typeof value === 'object' ? value : {};
        const searchText = [
          metadata.height,
          metadata.quality,
          metadata.resolution,
          metadata.label,
          ...path,
          pathname,
        ].filter(item => item != null).join(' ');
        const qualityMatch = searchText.match(qualityPattern);
        const height = Number(metadata.height) ||
          (qualityMatch ? Number(qualityMatch[1]) : null);
        const codecMatch = String(
          metadata.codec || metadata.codecs || path.join(' ')
        ).match(codecPattern);

        sources.push({
          url: url.href,
          format,
          ...(height ? { height, resolution: height + 'p' } : {}),
          ...(codecMatch ? { codec: codecMatch[1].toUpperCase() } : {}),
          label: String(metadata.label || path.join(' ')).trim(),
        });
        seen.add(url.href);
      } catch {
        // Ignore malformed URLs and URLs with unsafe protocols or credentials.
      }
    };

    const visitPlayerSources = (value, format, path = []) => {
      if (!value || typeof value !== 'object') return;

      if (Array.isArray(value)) {
        value.forEach((item, index) =>
          visitPlayerSources(item, format, [...path, String(index)])
        );
        return;
      }

      if (typeof value.url === 'string') {
        addSource(value.url, format, value, path, true);
        return;
      }

      for (const [key, child] of Object.entries(value)) {
        visitPlayerSources(child, format, [...path, key]);
      }
    };

    const visitVideoModelSources = (value, path = []) => {
      if (typeof value === 'string') {
        if (path.some(part => String(part).toLowerCase() === 'download')) return;

        const formatHint = path.find(part =>
          supportedGroups.includes(String(part).toLowerCase())
        );
        addSource(value, formatHint, null, path, false);
        return;
      }

      if (!value || typeof value !== 'object') return;

      if (Array.isArray(value)) {
        value.forEach((item, index) =>
          visitVideoModelSources(item, [...path, String(index)])
        );
        return;
      }

      if (typeof value.url === 'string') {
        if (path.some(part => String(part).toLowerCase() === 'download')) return;

        const formatHint = path.find(part =>
          supportedGroups.includes(String(part).toLowerCase())
        );
        addSource(value.url, formatHint, value, path, false);
        return;
      }

      for (const [key, child] of Object.entries(value)) {
        visitVideoModelSources(child, [...path, key]);
      }
    };

    if (hasPlayerSources) {
      for (const format of supportedGroups) {
        visitPlayerSources(playerSources[format], format);
      }
    }

    // XHamster also exposes direct, already-resolved rendition URLs under
    // videoModel.sources. These can be extracted without decoding player tokens.
    if (hasVideoModelSources) {
      visitVideoModelSources(videoModelSources);
    }

    return sources;
  }


  extractPageMediaSources(html) {
    if (typeof html !== 'string' || !html) return [];

    // Older XHamster pages expose signed, direct media URLs elsewhere in the
    // page HTML, independently of xplayerSettings.sources.
    const normalized = html
      .replace(/\\\//g, '/')
      .replace(/\\u0026/gi, '&')
      .replace(/&amp;/gi, '&');
    const candidates = normalized.match(/https?:\/\/[^\s"'<>\\]+/gi) || [];
    const sources = [];
    const seen = new Set();
    const qualityPattern = /\b(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?\b/i;
    const codecPattern = /\b(h264|h265|hevc|av1|vp9)\b/i;

    for (const rawUrl of candidates) {
      let url;

      try {
        url = new URL(rawUrl);
      } catch {
        continue;
      }

      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      ) continue;

      const pathname = url.pathname.toLowerCase();
      const extension = pathname.match(/\.(m3u8|mpd|mp4|m4v|webm)$/i)?.[1]?.toLowerCase();
      if (!extension) continue;

      const format =
        extension === 'm3u8' ? 'hls' :
        extension === 'mpd' ? 'dash' :
        extension === 'webm' ? 'webm' :
        'mp4';

      const hostname = url.hostname.toLowerCase();
      const isThumbnailHost = /^(?:thumb|thumbnail)(?:-v\d+)?\./i.test(hostname);
      const isThumbnailPath =
        /(?:^|[/.])t(?:\.av1)?\.mp4$/i.test(pathname) ||
        /(?:^|\/)(?:thumb|thumbnail|preview|trailer)(?:[-_/]|$)/i.test(pathname);

      // XHamster embeds short thumbnail/preview clips alongside actual
      // renditions. Do not expose those as playable movie streams.
      if (format === 'mp4' && (isThumbnailHost || isThumbnailPath)) continue;

      if (seen.has(url.href)) continue;
      seen.add(url.href);

      const qualityMatch = pathname.match(qualityPattern);
      const height = format === 'hls' || format === 'dash'
        ? null
        : (qualityMatch ? Number(qualityMatch[1]) : null);
      const codecMatch = pathname.match(codecPattern);
      const label = pathname.split('/').pop() || format.toUpperCase();

      sources.push({
        url: url.href,
        format,
        ...(height ? { height, resolution: height + 'p' } : {}),
        ...(codecMatch ? { codec: codecMatch[1].toUpperCase() } : {}),
        label,
      });
    }

    return sources;
  }

  parseVideoPage({ id, html }) {
    const json = this.parsePlayerPayload(html);
    if (!json) return {};

    const $ = load(html);
    const title = json?.videoEntity?.title || json?.videoModel?.title;
    const description = json?.videoModel?.description || title;

    const $preload = $('.xp-preload-image').first();
    let playerPoster =
      $preload.attr('src') ||
      $preload.attr('data-src') ||
      getCssBackgroundUrl($preload.attr('style')) ||
      $('noscript video[poster]').first().attr('poster');

    if (!playerPoster) {
      $('noscript').each((_, element) => {
        if (playerPoster) return;
        const noscriptHtml = $(element).html() || $(element).text();
        if (!noscriptHtml) return;
        const $noscript = load(noscriptHtml);
        playerPoster = $noscript('video[poster]').first().attr('poster') || null;
      });
    }

    const poster =
      resolvePageImageUrl(playerPoster, id) ||
      resolvePageImageUrl(json?.videoModel?.thumbURL, id);
    const sources = this.extractMediaSources(json);

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      title,
      {
        videoPageUrl: sources[0]?.url || null,
        description,
        poster,
        background: poster,
        posterShape: 'landscape',
        genres: []
      }
    );
  }

  async processStreams({ id }) {
    const pageUrl = String(id || '').startsWith('http')
      ? id
      : new URL(id, this.baseUrl).href;
    const html = await this.fetchHtml(pageUrl);
    if (!html) return { streams: [] };

    const payload = this.parsePlayerPayload(html);
    const discoveredSources = [
      ...this.extractMediaSources(payload),
      ...this.extractPageMediaSources(html),
    ];
    // Prefer embedded player metadata when the same URL is also found in
    // the page HTML. The page-level copy may not include its quality label.
    const sourcesByUrl = new Map();
    for (const source of discoveredSources) {
      if (!sourcesByUrl.has(source.url)) {
        sourcesByUrl.set(source.url, source);
      }
    }
    const sources = [...sourcesByUrl.values()];
    if (!sources.length) return { streams: [] };

    const groups = await Promise.all(sources.map(async source => {
      if (source.format === 'hls') {
        let variants = [];

        try {
          const result = await this.getStreams({ videoPageUrl: source.url });
          variants = result?.streams || [];
        } catch (error) {
          logger.debug(
            { host: (() => { try { return new URL(source.url).hostname; } catch { return ''; } })(), error: error.message },
            'XHamster HLS extraction failed'
          );
        }

        // Retain the original declared master if the addon cannot expand it.
        if (!variants.length) {
          variants = [{
            type: Provider.TYPE,
            url: source.url,
            name: source.label || 'HLS',
            ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
            behaviorHints: { notWebReady: true },
          }];
        }

        return variants.map(variant => {
          const height = Number(variant.height) || source.height || null;
          const codec = source.codec ? ' · ' + source.codec : '';
          const label = height ? height + 'p' : (source.label || variant.name || 'HLS');
          return this.transformStream(source.url, {
            ...variant,
            type: Provider.TYPE,
            name: 'XHamster · HLS · ' + label + codec,
            ...(height ? { height, resolution: height + 'p' } : {}),
            behaviorHints: {
              ...(variant.behaviorHints || {}),
              notWebReady: true,
            },
          });
        }).filter(Boolean);
      }

      const label = source.height
        ? source.height + 'p'
        : (source.label || source.format.toUpperCase());
      const codec = source.codec ? ' · ' + source.codec : '';
      const stream = this.transformStream(pageUrl, {
        type: Provider.TYPE,
        url: source.url,
        name: 'XHamster · ' + source.format.toUpperCase() + ' · ' + label + codec,
        ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
        behaviorHints: { notWebReady: true },
      });

      return stream ? [stream] : [];
    }));

    const seen = new Set();
    const streams = groups.flat().filter(stream => {
      if (!stream?.url || seen.has(stream.url)) return false;
      seen.add(stream.url);
      return true;
    });

    return { streams: orderStreams(streams) };
  }


transformStream(baseUrl, stream) {
  const headers = {
    Referer: 'https://xhamster.com/',
    Origin: 'https://xhamster.com',
    'User-Agent': 'Mozilla/5.0',
  };

  return super.transformStream(baseUrl, {
    ...stream,
    behaviorHints: {
      ...stream?.behaviorHints,
      proxyHeaders: {
        ...stream?.behaviorHints?.proxyHeaders,
        request: {
          ...stream?.behaviorHints?.proxyHeaders?.request,
          ...headers,
        },
      },
    },
  });
}

}

module.exports = XhamsterProvider.create;
