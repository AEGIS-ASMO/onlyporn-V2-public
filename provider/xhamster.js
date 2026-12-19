const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');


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

function isRetryableError(error) {
  const status = error?.response?.status;
  if ([408, 425, 429, 500, 502, 503, 504, 520, 522, 523, 524].includes(status)) return true;
  return !error?.response && ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNABORTED', 'ERR_NETWORK'].includes(error?.code);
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

      if (Date.now() >= deadline) break;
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

    const match = html.match(/window\.initials\s*=\s*(\{.*?\});/s);

    if (match) {
      try {
        const json = JSON.parse(match[1]);
        const videos = [];
        const visited = new WeakSet();

        const extract = (obj, depth = 0) => {
          if (!obj || typeof obj !== 'object') return;
          if (depth > 6) return;
          if (visited.has(obj)) return;
          visited.add(obj);

          if (Array.isArray(obj)) {
            for (const i of obj) extract(i, depth + 1);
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
            if (videos.length >= this.limit * 2) return;
          }

          for (const k in obj) extract(obj[k], depth + 1);
        };

        extract(json);

        for (const v of videos) {
          if (seen.has(v.pageURL)) continue;

          let poster = v.thumbURL || v.imageURL;
          if (poster && !poster.startsWith('http')) {
            poster = this.baseUrl + poster;
          }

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
    const $ = load(html);

    $('.thumb-list__item, .video-thumb').each((_, el) => {
      const $a = $(el).find('a').first();

      let url = $a.attr('href');
      if (!url) return;
      if (!url.includes('/videos/')) return;

      if (!url.startsWith('http')) url = this.baseUrl + url;
      if (seen.has(url)) return;

      seen.add(url);

      const $img = $a.find('img').first();

      let poster =
        $img.attr('data-src') ||
        $img.attr('src');

      if (poster && !poster.startsWith('http')) {
        poster = this.baseUrl + poster;
      }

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


  parseVideoPage({ id, html }) {
    const match =
      html.match(/window\.initials\s*=\s*(\{.*?\});/) ||
      html.match(/window\.initials\s*=\s*JSON\.parse\("(.+?)"\)/);

    if (!match) return {};

    let json;
    try {
      if (match[1].startsWith('{')) {
        json = JSON.parse(match[1]);
      } else {
        const decoded = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        json = JSON.parse(decoded);
      }
    } catch {
      return {};
    }

    const title = json?.videoEntity?.title || json?.videoModel?.title;
    const description = json?.videoModel?.description || title;
    const poster = json?.videoModel?.thumbURL;

    let streamUrl =
      json?.xplayerSettings?.sources?.hls?.h264?.url ||
      json?.xplayerSettings?.sources?.mp4?.high?.url;

    if (streamUrl && !streamUrl.startsWith('http')) streamUrl = null;

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      title,
      {
        videoPageUrl: streamUrl,
        description,
        poster,
        background: poster,
        posterShape: 'landscape',
        genres: []
      }
    );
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
