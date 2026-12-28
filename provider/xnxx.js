const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');
const { orderStreams } = require('../utils/stream-order');
const { categories } = require('../catalog/xnxx');

const DEFAULT_POSTER =
  'https://thumb-cdn77.xnxx-cdn.com/default.jpg';

/* =========================
   HELPERS
========================= */
const XNXX_MODERN_THUMBNAIL_HOSTS = new Set([
  'thumb-cdn77.xnxx-cdn.com',
  'thumbs-gcore.xnxx-cdn.com',
]);

// Retain the older picture-CDN family as a separate, narrowly validated
// format. It is not interchangeable with the modern UUID/shard family.
const XNXX_LEGACY_THUMBNAIL_HOSTS = new Set([
  'cdn77-pic.xnxx-cdn.com',
  'gcore-pic.xnxx-cdn.com',
]);

const XNXX_MODERN_THUMBNAIL_PATTERN =
  /^\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/(\d+)\/((xn|xv)_(\d+)_([tp])\.(avif|jpe?g))$/i;
const XNXX_MODERN_TEMPLATE_PATTERN =
  /^\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/(\d+)\/((xn|xv)_THUMBNUM_t\.(avif|jpe?g))$/i;
const XNXX_LEGACY_THUMBNAIL_PATTERN =
  /^\/videos\/thumbs169xnxx(?:ll|poster)?\/(?:[a-f0-9]{2}\/){3}([a-f0-9]{32})\/\1\.(\d+)\.(jpe?g)$/i;

const cleanTitle = (title = '') =>
  title
    .replace(/^xnxx\s*/i, '')
    .trim();

function normalizeMetadataImageUrl(value, baseUrl = 'https://www.xnxx.com') {
  if (typeof value !== 'string' || !value.trim()) return undefined;

  const raw = value.trim()
    .replace(/&amp;/gi, '&')
    .replace(/\\\//g, '/');

  let parsed;
  try {
    parsed = new URL(raw, baseUrl);
  } catch {
    return undefined;
  }

  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    /(?:lightbox-blank|no-img\.png|default\.jpg|THUMBNUM)/i.test(parsed.pathname)
  ) {
    return undefined;
  }

  return parsed.href;
}

const resolvePoster = (baseUrl, ...candidates) =>
  candidates
    .map(candidate => normalizeMetadataImageUrl(candidate, baseUrl))
    .find(Boolean) || DEFAULT_POSTER;

function getXnxxThumbnailLocation(value, baseUrl, options = {}) {
  if (typeof value !== 'string' || !value.trim()) return undefined;

  let parsed;
  try {
    parsed = new URL(
      value.trim().replace(/&amp;/gi, '&').replace(/\\\//g, '/'),
      baseUrl
    );
  } catch {
    return undefined;
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.port
  ) {
    return undefined;
  }

  const hostname = parsed.hostname.toLowerCase();

  if (XNXX_MODERN_THUMBNAIL_HOSTS.has(hostname)) {
    const directMatch = parsed.pathname.match(XNXX_MODERN_THUMBNAIL_PATTERN);
    if (directMatch) {
      const variant = directMatch[6].toLowerCase();
      if (variant === 'p' && !options.allowPlayer) return undefined;

      return {
        url: parsed.href,
        family: 'modern',
        hostname,
        directory: '/' + directMatch[1] + '/' + directMatch[2] + '/',
        prefix: directMatch[4].toLowerCase(),
        frame: Number(directMatch[5]),
        variant,
        extension: directMatch[7].toLowerCase(),
        template: false,
      };
    }

    if (options.allowTemplate) {
      const templateMatch = parsed.pathname.match(XNXX_MODERN_TEMPLATE_PATTERN);
      if (templateMatch) {
        return {
          url: parsed.href,
          family: 'modern',
          hostname,
          directory: '/' + templateMatch[1] + '/' + templateMatch[2] + '/',
          prefix: templateMatch[4].toLowerCase(),
          frame: null,
          variant: 't',
          extension: templateMatch[5].toLowerCase(),
          template: true,
        };
      }
    }

    return undefined;
  }

  if (XNXX_LEGACY_THUMBNAIL_HOSTS.has(hostname)) {
    const legacyMatch = parsed.pathname.match(XNXX_LEGACY_THUMBNAIL_PATTERN);
    if (!legacyMatch) return undefined;

    return {
      url: parsed.href,
      family: 'legacy',
      hostname,
      directory: parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/') + 1),
      frame: Number(legacyMatch[2]),
      variant: 't',
      extension: legacyMatch[3].toLowerCase(),
      template: false,
    };
  }

  return undefined;
}

function normalizeCatalogThumbnailUrl(value, baseUrl) {
  const location = getXnxxThumbnailLocation(value, baseUrl, {
    allowPlayer: true,
  });
  if (!location || location.template) return undefined;
  return location.url;
}

function normalizeCatalogThumbnailTemplateUrl(value, baseUrl) {
  const location = getXnxxThumbnailLocation(value, baseUrl, {
    allowTemplate: true,
  });
  return location?.template ? location.url : undefined;
}

function extractDeclaredThumbnailUrls(html) {
  const source = String(html || '')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
  const wideDeclarations = [];
  const regularDeclarations = [];
  const setterPattern =
    /html5player\.setThumbUrl(169)?\s*\(\s*(['"])(.*?)\2\s*\)/gi;
  let match;

  while ((match = setterPattern.exec(source)) !== null) {
    if (!match[3]) continue;
    (match[1] ? wideDeclarations : regularDeclarations).push(match[3]);
  }

  // XNXX's explicit 16:9 declaration is the catalog-oriented image.
  // Prefer all of those in source order before generic player-thumb URLs.
  return [...wideDeclarations, ...regularDeclarations];
}
function setInternalValue(target, key, value) {
  if (!target || typeof target !== 'object') return;

  if (value === undefined || value === null || value === '') {
    try {
      delete target[key];
    } catch {
      // A non-configurable internal property cannot be removed; keep the
      // metadata update best-effort without failing catalog parsing.
    }
    return;
  }

  Object.defineProperty(target, key, {
    value,
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

function findMatchingCatalogJpeg(primaryUrl, candidates, baseUrl) {
  const primary = getXnxxThumbnailLocation(primaryUrl, baseUrl, { allowPlayer: true });
  if (
    !primary ||
    primary.family !== 'modern' ||
    !['t', 'p'].includes(primary.variant) ||
    primary.extension !== 'avif'
  ) return undefined;

  const primaryUrlObject = new URL(primary.url);
  const primaryStem = primaryUrlObject.pathname.replace(/\.avif$/i, '');

  for (const candidate of candidates) {
    const fallback = getXnxxThumbnailLocation(candidate, baseUrl, { allowPlayer: true });
    if (
      !fallback ||
      fallback.family !== 'modern' ||
      fallback.variant !== primary.variant ||
      !/^jpe?g$/i.test(fallback.extension) ||
      fallback.hostname !== primary.hostname ||
      fallback.directory !== primary.directory
    ) continue;

    const fallbackUrl = new URL(fallback.url);
    if (fallbackUrl.pathname.replace(/\.jpe?g$/i, '') === primaryStem) {
      return fallback.url;
    }
  }

  return undefined;
}

/* =========================
   BOUNDED CACHE
========================= */
const HTML_TTL = 1000 * 60 * 5;
const META_TTL = 1000 * 60 * 5;

const htmlCache = new BoundedCache({
  maxEntries: 30,
  ttlMs: HTML_TTL,
  maxBytes: 8 * 1024 * 1024,
});

const metaCache = new BoundedCache({
  maxEntries: 100,
  ttlMs: META_TTL,
  maxBytes: 2 * 1024 * 1024,
});

// In-flight requests are promises, not cached responses.
const inFlight = new Map();

function collectPlayerVideoSources(html, pageUrl, jsonContentUrl = null) {
  const sourceHtml = String(html || '')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
  const results = [];
  const seen = new Set();
  const expression =
    /html5player\.setVideo(HLS|UrlHigh|UrlLow)\s*\(\s*(['"])(.*?)\2\s*\)/gi;

  const add = (rawUrl, label) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;

    try {
      const url = new URL(rawUrl.trim(), pageUrl);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      ) return;

      const pathname = url.pathname.toLowerCase();
      const format =
        pathname.endsWith('.m3u8') ? 'hls' :
        pathname.endsWith('.mpd') ? 'dash' :
        pathname.endsWith('.mp4') || pathname.endsWith('.m4v') ? 'mp4' :
        pathname.endsWith('.webm') ? 'webm' :
        null;

      if (!format || seen.has(url.href)) return;

      const dimensionsMatch = (pathname + ' ' + label).match(
        /(?:^|[^0-9])(\d{3,4})[x×](4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?(?:$|[^a-z0-9])/i
      );
      const qualityMatch = (pathname + ' ' + label).match(
        /(?:^|[^0-9])(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p(?:$|[^a-z0-9])/i
      );
      const height = dimensionsMatch
        ? Number(dimensionsMatch[2])
        : (qualityMatch ? Number(qualityMatch[1]) : null);
      const width = dimensionsMatch ? Number(dimensionsMatch[1]) : null;

      results.push({
        url: url.href,
        format,
        label,
        ...(height ? { height, resolution: height + 'p' } : {}),
        ...(width ? { width } : {}),
      });
      seen.add(url.href);
    } catch {
      // Ignore malformed player URLs.
    }
  };

  let match;
  while ((match = expression.exec(sourceHtml)) !== null) {
    const method = match[1].toLowerCase();
    const label = method === 'hls'
      ? 'HLS'
      : (method === 'urlhigh' ? 'High' : 'Low');
    add(match[3], label);
  }

  const jsonUrls = Array.isArray(jsonContentUrl)
    ? jsonContentUrl
    : [jsonContentUrl];
  for (const url of jsonUrls) {
    if (typeof url === 'string') add(url, 'JSON-LD');
  }

  return results;
}

function streamFormatLabel(format) {
  return ({
    hls: 'HLS',
    dash: 'DASH',
    mp4: 'MP4',
    webm: 'WEBM',
  })[format] || 'STREAM';
}

/* =========================
   PROVIDER
========================= */
class XnxxProvider extends Provider {

  constructor() {
    super('https://www.xnxx.com', 'xnxx', 48);
  }

  shouldCollectCatalogFromFirstPage() {
    return true;
  }

  static create() {
    return new XnxxProvider();
  }

  /* =========================
     FETCH (CACHED + DEDUPE)
  ========================= */
  async fetchHtml(url) {
    const cached = htmlCache.get(url);

    if (cached !== undefined) {
      return cached;
    }

    if (inFlight.has(url)) {
      return inFlight.get(url);
    }

    const promise = (async () => {
      try {
        const html = await super.fetchHtml(url);

        // Never cache empty or failed responses.
        if (typeof html === 'string' && html.trim()) {
          htmlCache.set(url, html);
        }

        return html;
      } finally {
        inFlight.delete(url);
      }
    })();

    inFlight.set(url, promise);

    return promise;
  }

  /* =========================
     URL HANDLERS
  ========================= */

  getInitialUrl() {
    return `${this.baseUrl}/todays-selection`;
  }

  handleSearch({ extra: { search } }) {
    const keyword = String(search || '').trim().replace(/\s+/g, ' ');
    const formatted = encodeURIComponent(keyword).replace(/%20/g, '+');
    return `${this.baseUrl}/search/${formatted}/`;
  }

  handleGenre(args = {}) {
    const selection = String(args.extra?.genre || '')
      .trim()
      .replace(/\s+/g, ' ');

    if (!selection) return this.getInitialUrl();

    const normalized = selection.toLowerCase();
    const category = categories.find(item => {
      const name = typeof item === 'string' ? item : item.name;
      return name.trim().replace(/\s+/g, ' ').toLowerCase() === normalized;
    });

    // Dedicated Most Viewed feeds have fixed site routes.
    if (category && typeof category === 'object' && category.path) {
      return `${this.baseUrl}${category.path}`;
    }

    // Preserve the old "hits" selector value as an alias for Most Viewed.
    if (normalized === 'hits') {
      return `${this.baseUrl}/hits`;
    }

    // Ordinary list entries are search keywords. Unknown/custom values keep
    // the same search fallback as before.
    const keyword = typeof category === 'string' ? category : selection;
    return this.handleSearch({
      extra: { search: keyword.toLowerCase() }
    });
  }

  handlePagination(url, { extra = {} } = {}) {
    const skip = Math.max(0, Number(extra.skip) || 0);
    const page = Math.floor(skip / this.limit);
    let parsed;

    try {
      parsed = new URL(url, this.baseUrl);
    } catch {
      return url;
    }

    const path = parsed.pathname.replace(/\/+$/, '');

    if (path.startsWith('/search/')) {
      const segments = path.split('/').filter(Boolean);
      const hasPageSuffix =
        segments.length > 2 && /^\d+$/.test(segments[segments.length - 1]);
      const basePath = hasPageSuffix
        ? path.replace(/\/\d+$/, '')
        : path;
      parsed.pathname = page === 0
        ? `${basePath}/`
        : `${basePath}/${page}`;
    } else if (/^\/hits(?:\/(?:month|week|day))?(?:\/\d+)?$/.test(path)) {
      // Preserve the selected Most Viewed time range while adding/removing
      // the zero-based source-page suffix.
      const basePath = path.replace(/\/\d+$/, '');
      parsed.pathname = page === 0 ? basePath : `${basePath}/${page}`;
    } else {
      parsed.pathname = page === 0
        ? '/todays-selection'
        : `/todays-selection/${page}`;
    }

    return parsed.href;
  }

  /* =========================
     CATALOG
  ========================= */
  getCatalogMetas(html) {
    const $ = load(html);
    const metadatas = [];
    const seen = new Set();
    const baseUrl = new URL(this.baseUrl);

    const listingCards = $('.mozaique .thumb-block');
    const cards = listingCards.length ? listingCards : $('div.thumb-block');

    cards.each((_, card) => {
      const parent = $(card);
      let thumbnailAnchor = parent.find('.thumb-inside .thumb > a').first();

      if (!thumbnailAnchor.length) {
        thumbnailAnchor = parent.find('.thumb > a').first();
      }
      if (!thumbnailAnchor.length) {
        thumbnailAnchor = parent.find('a[href]').filter((__, anchor) =>
          $(anchor).find('img').length > 0
        ).first();
      }

      const href = thumbnailAnchor.attr('href');
      if (!href) return;

      let videoUrl;
      try {
        videoUrl = new URL(href, this.baseUrl);
      } catch {
        return;
      }

      const isVideoPath = /^\/video(?:[./-]|\d|$)/i.test(videoUrl.pathname);
      const isSearchVideoPath = /^\/search-video\/.+/i.test(videoUrl.pathname);
      if (
        videoUrl.origin !== baseUrl.origin ||
        videoUrl.username ||
        videoUrl.password ||
        (!isVideoPath && !isSearchVideoPath)
      ) return;

      videoUrl.search = '';
      videoUrl.hash = '';
      // XNXX's THUMBNUM segment is a thumbnail placeholder, not the end
      // of the video route. Remove only that segment and preserve the slug;
      // the short-ID-only URL can return 404 for these listing cards.
      videoUrl.pathname = videoUrl.pathname
        .replace(/\/THUMBNUM(?=\/|$)/i, '');
      const id = videoUrl.href.replace(/\/$/, '');

      if (seen.has(id)) return;
      seen.add(id);

      const img = thumbnailAnchor.find('img').first();
      const imageCandidates = [
        img.attr('data-src-avif'),
        img.attr('src'),
        img.attr('data-src'),
        img.attr('data-lazy-src'),
        img.attr('data-original'),
        img.attr('data-preview'),
        img.attr('data-thumb_url169'),
        img.attr('data-thumb_url'),
        img.attr('data-thumb'),
      ].filter(value =>
        typeof value === 'string' &&
        value.trim() &&
        !/lightbox-blank/i.test(value)
      );

      const srcset = img.attr('data-srcset') || img.attr('srcset');
      if (srcset) {
        const srcsetCandidates = srcset.split(',').map(entry => {
          const parts = entry.trim().split(/\s+/);
          const widthMatch = (parts[1] || '').match(/^(\d+)w$/i);
          return { url: parts[0], width: widthMatch ? Number(widthMatch[1]) : 0 };
        }).filter(entry => entry.url);
        srcsetCandidates.sort((a, b) => b.width - a.width);
        imageCandidates.push(...srcsetCandidates.map(entry => entry.url));
      }

      imageCandidates.push(parent.attr('data-src'), parent.attr('data-lazy-src'));

      const style = thumbnailAnchor.attr('style') ||
        img.attr('style') ||
        parent.attr('style');
      const styleMatch = style && style.match(/url\(\s*['"]?(.*?)['"]?\s*\)/i);
      if (styleMatch?.[1]) imageCandidates.push(styleMatch[1]);

      const cardHtml = parent.html() || '';
      const embeddedUrls = cardHtml.match(
        /https?:\/\/[^"'\s<>]+(?:xn|xv)_\d+_[tp]\.(?:avif|jpe?g)(?:\?[^"'\s<>]*)?/gi
      ) || [];
      imageCandidates.push(...embeddedUrls);

      let thumb;
      let posterTemplateUrl;
      const declaredCandidates = [];

      for (const candidate of imageCandidates) {
        const normalized = normalizeCatalogThumbnailUrl(candidate, this.baseUrl);
        if (normalized) {
          declaredCandidates.push(normalized);
          if (!thumb) thumb = normalized;
          continue;
        }

        const template = normalizeCatalogThumbnailTemplateUrl(candidate, this.baseUrl);
        if (template && !posterTemplateUrl) {
          posterTemplateUrl = template;
        }
      }

      // A direct, site-declared image remains the safe immediate poster. A
      // THUMBNUM template is retained separately so its own detail page can
      // supply the concrete frame; no random frame or filename rewrite occurs.
      thumb = thumb || DEFAULT_POSTER;

      const jpegFallback = thumb !== DEFAULT_POSTER
        ? findMatchingCatalogJpeg(thumb, declaredCandidates, this.baseUrl)
        : undefined;

      const titleAnchor = parent.find('.thumb-under p > a').first();
      const titleRaw =
        titleAnchor.text().replace(/\s+/g, ' ').trim() ||
        titleAnchor.attr('title') ||
        img.attr('alt') ||
        thumbnailAnchor.attr('title') ||
        'Video';

      const preview = new meta.MetaPreview(
        id,
        Provider.TYPE,
        cleanTitle(titleRaw),
        thumb,
        { posterShape: 'landscape' }
      );

      setInternalValue(preview, '_rawPosterUrl', jpegFallback);
      setInternalValue(preview, '_posterTemplateUrl', posterTemplateUrl);
      setInternalValue(preview, '_posterDeclaredCandidates', declaredCandidates);

      metadatas.push(preview);
    });

    return metadatas;
  }

  setCatalogPoster(item, poster, rawPosterUrl, recoverySource) {
    item.poster = poster;
    item.landscapePoster = poster;
    item.background = poster;
    item.posterShape = 'landscape';
    setInternalValue(item, '_rawPosterUrl', rawPosterUrl);
    setInternalValue(item, '_posterRecoverySource', recoverySource);
  }

  async resolveCatalogThumbs(metas) {
    const unresolved = metas.filter(item =>
      item &&
      item.poster === DEFAULT_POSTER &&
      typeof item._posterTemplateUrl === 'string'
    );
    const concurrency = 5;

    for (let index = 0; index < unresolved.length; index += concurrency) {
      await Promise.all(unresolved.slice(index, index + concurrency).map(async item => {
        try {
          const template = getXnxxThumbnailLocation(
            item._posterTemplateUrl,
            item.id,
            { allowTemplate: true }
          );
          if (!template || template.family !== 'modern') return;

          const html = await this.fetchHtml(item.id);
          if (!html) return;

          const $ = load(html);
          const playerPoster = $('.video-bg-pic .video-pic img[src]').first().attr('src');
          const videoPoster = $('video[poster]').first().attr('poster');
          const ogImage = $('meta[property="og:image"]').first().attr('content');
          const candidates = [
            ...extractDeclaredThumbnailUrls(html),
            playerPoster,
            videoPoster,
            ogImage,
          ].filter(Boolean);

          let resolvedPoster;
          let resolvedLocation;

          for (const candidate of candidates) {
            const location = getXnxxThumbnailLocation(
              candidate,
              item.id,
              { allowPlayer: true }
            );
            if (
              !location ||
              location.family !== 'modern' ||
              location.hostname !== template.hostname ||
              location.directory !== template.directory ||
              location.prefix !== template.prefix ||
              !Number.isInteger(location.frame)
            ) continue;

            // Use the exact URL declared by the same video's own page. Do not
            // synthesize a sibling _t URL from a declared _p frame number.
            resolvedPoster = location.url;
            resolvedLocation = location;
            break;
          }

          if (!resolvedPoster) return;

          const jpegCandidates = [
            ...(item._posterDeclaredCandidates || []),
            ...candidates,
          ];
          const rawPosterUrl = findMatchingCatalogJpeg(
            resolvedPoster,
            jpegCandidates,
            item.id
          );

          const recoverySource = resolvedLocation.variant === 'p'
            ? 'declared-player-frame'
            : 'declared-catalog-thumbnail';

          this.setCatalogPoster(
            item,
            resolvedPoster,
            rawPosterUrl,
            recoverySource
          );
        } catch (error) {
          logger.debug(
            { provider: this.getName(), id: item.id, error: error.message },
            'XNXX catalog poster recovery failed'
          );
          // Keep any exact listing image already available; never invent a frame.
        }
      }));
    }

    return metas;
  }

  async handleCatalog(args = {}) {
    const result = await super.handleCatalog(args);

    if (Array.isArray(result?.metas) && result.metas.length) {
      await this.resolveCatalogThumbs(result.metas);
    }

    return result;
  }

  async getMetadata(args) {
    const cached = metaCache.get(args.id);

    if (cached !== undefined) {
      return cached.metaResponse;
    }

    const html = await this.fetchHtml(args.id);
    const parsed = this.parseVideoPage({
      id: args.id,
      html,
    });

    // Do not retain invalid or unavailable metadata.
    if (
      html &&
      parsed?.metaResponse &&
      parsed.metaResponse.name !== 'Unavailable Video'
    ) {
      metaCache.set(args.id, parsed);
    }

    return parsed.metaResponse;
  }

  /* =========================
     PARSER
  ========================= */
  parseVideoPage({ id, html }) {
    const sourceHtml = String(html || '');
    const $ = load(sourceHtml);

    let jsonContentUrl = null;
    try {
      const jsonBlocks = $('script[type="application/ld+json"]');
      for (let index = 0; index < jsonBlocks.length; index += 1) {
        try {
          const json = JSON.parse($(jsonBlocks[index]).text());
          if (Array.isArray(json)) {
            const found = json.find(item => item?.contentUrl);
            if (found?.contentUrl) {
              jsonContentUrl = found.contentUrl;
              break;
            }
          } else if (json?.contentUrl) {
            jsonContentUrl = json.contentUrl;
            break;
          } else if (Array.isArray(json?.['@graph'])) {
            const found = json['@graph'].find(item => item?.contentUrl);
            if (found?.contentUrl) {
              jsonContentUrl = found.contentUrl;
              break;
            }
          }
        } catch {
          // Try the next JSON-LD block.
        }
      }
    } catch {
      // JSON-LD is optional; continue with player URL extraction.
    }

    const videoSources = collectPlayerVideoSources(sourceHtml, id, jsonContentUrl);
    const videoPageUrl = videoSources[0]?.url || null;

    const isBroken =
      !videoSources.length &&
      !sourceHtml.includes('html5player');

    if (isBroken) {
      logger.warn({ id }, 'Invalid XNXX video page');

      return {
        metaResponse: new meta.MetaResponse(
          id,
          Provider.TYPE,
          'Unavailable Video',
          {
            links: [],
            description: '',
            background: null,
            poster: DEFAULT_POSTER,
            posterShape: 'landscape',
            genres: [],
          }
        ),
        videoPageUrl: null,
        videoSources: [],
      };
    }

    const links = [];
    const baseOrigin = new URL(this.baseUrl).origin;
    $('a[href*="/search/"]').each((_, element) => {
      const tag = $(element);
      const href = tag.attr('href');
      if (!href) return;

      try {
        const tagUrl = new URL(href, id);
        if (
          !['http:', 'https:'].includes(tagUrl.protocol) ||
          tagUrl.origin !== baseOrigin ||
          tagUrl.username ||
          tagUrl.password
        ) return;

        links.push(
          new meta.MetaLink(
            tag.text().trim(),
            'Genre',
            tagUrl.href
          )
        );
      } catch {
        // Ignore malformed and off-origin tag links.
      }
    });

    const title = $('meta[property="og:title"]').attr('content');
    const description = $('meta[name="description"]').attr('content');
    const ogImage = $('meta[property="og:image"]').attr('content');
    const keywords = $('meta[name="keywords"]').attr('content');
    const playerPoster = $('.video-bg-pic .video-pic img[src]').first().attr('src');
    const videoPoster = $('video[poster]').first().attr('poster');
    const declaredThumbnails = extractDeclaredThumbnailUrls(sourceHtml)
      .filter(candidate => getXnxxThumbnailLocation(
        candidate,
        id,
        { allowPlayer: true }
      ));

    const trustedPlayerPoster = getXnxxThumbnailLocation(
      playerPoster,
      id,
      { allowPlayer: true }
    )?.url;

    const background = resolvePoster(
      id,
      ...declaredThumbnails,
      trustedPlayerPoster,
      videoPoster,
      ogImage
    );
    const genres = keywords
      ? keywords.split(',').map(genre => genre.trim()).filter(Boolean)
      : [];

    const metaResponse = new meta.MetaResponse(
      id,
      Provider.TYPE,
      cleanTitle(title || 'Video'),
      {
        links,
        description,
        background,
        poster: background,
        posterShape: 'landscape',
        genres,
      }
    );

    return {
      metaResponse,
      videoPageUrl,
      videoSources,
    };
  }

  /* =========================
     STREAMS (OPTIMIZED)
  ========================= */
  async processStreams({ id }) {
    let metaData = metaCache.get(id);

    if (metaData === undefined) {
      const html = await this.fetchHtml(id);
      metaData = this.parseVideoPage({ id, html });

      if (
        html &&
        metaData?.metaResponse &&
        metaData.metaResponse.name !== 'Unavailable Video'
      ) {
        metaCache.set(id, metaData);
      }
    }

    const sources = Array.isArray(metaData?.videoSources) && metaData.videoSources.length
      ? metaData.videoSources
      : (metaData?.videoPageUrl
        ? [{ url: metaData.videoPageUrl, format: 'hls', label: 'Primary' }]
        : []);

    const groups = await Promise.all(sources.map(async source => {
      if (source.format === 'dash' || source.format === 'webm') {
        const stream = this.transformStream(id, {
          type: Provider.TYPE,
          url: source.url,
          name: [
            this.getName().toUpperCase(),
            streamFormatLabel(source.format),
            source.height ? source.height + 'p' : source.label,
          ].filter(Boolean).join(' · '),
          ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
          behaviorHints: { notWebReady: true },
        });
        return stream ? [stream] : [];
      }

      try {
        const result = await this.getStreams({ videoPageUrl: source.url });
        let candidates = result?.streams || [];

        if (!candidates.length) {
          candidates = [{
            type: Provider.TYPE,
            url: source.url,
            name: source.format === 'hls' ? 'HLS' : 'MP4',
            ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
            ...(source.format === 'hls' ? { behaviorHints: { notWebReady: true } } : {}),
          }];
        }

        return candidates.map(stream => {
          const height = Number(stream.height) || source.height || null;
          const label = height ? height + 'p' : (source.label || stream.name || 'Unknown');
          return {
            ...stream,
            name: [
              this.getName().toUpperCase(),
              streamFormatLabel(source.format),
              label,
            ].filter(Boolean).join(' · '),
            ...(height ? { height, resolution: height + 'p', quality: height + 'p' } : {}),
          };
        });
      } catch (error) {
        logger.debug(
          { provider: this.getName(), sourceFormat: source.format, error: error.message },
          'Player source extraction failed; keeping source URL as a fallback'
        );
        return [{
          type: Provider.TYPE,
          url: source.url,
          name: [
            this.getName().toUpperCase(),
            streamFormatLabel(source.format),
            source.height ? source.height + 'p' : source.label || 'Unknown',
          ].filter(Boolean).join(' · '),
          ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
          ...(source.format === 'hls' ? { behaviorHints: { notWebReady: true } } : {}),
        }];
      }
    }));

    const seen = new Set();
    const streams = groups.flat().filter(stream => {
      if (!stream?.url || seen.has(stream.url)) return false;
      seen.add(stream.url);
      return true;
    });

    return { streams: orderStreams(streams) };
  }

  
}

module.exports = XnxxProvider.create;