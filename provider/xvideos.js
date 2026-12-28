const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { BoundedCache } = require('../utils/cache');
const { orderStreams } = require('../utils/stream-order');
const { categories, topSearchTerms } = require('../catalog/xvideos');

const DEFAULT_POSTER =
  'https://thumb-cdn77.xvideos-cdn.com/default.jpg';

const cleanTitle = (title = '') =>
  title
    .replace(/^xvideos\s*video\s*/i, '')
    .replace(/^xvideos\s*/i, '')
    .trim();

const normalizeUrl = (value, baseUrl = 'https://www.xvideos.com') => {
  if (typeof value !== 'string' || !value.trim()) return undefined;

  let parsed;
  try {
    parsed = new URL(value.trim(), baseUrl);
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

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname !== 'thumb-cdn77.xvideos-cdn.com' &&
    /^(?:thumbs?-cdn\d+|thumbs\d*)\.xvideos-cdn\.com$/i.test(hostname)
  ) {
    parsed.hostname = 'thumb-cdn77.xvideos-cdn.com';
  }

  return parsed.href;
};

const resolvePoster = (...candidates) =>
  candidates.map(candidate => normalizeUrl(candidate)).find(Boolean) || DEFAULT_POSTER;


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

const inFlight = new Map();

const REGEX = {
  videoHLS: /html5player\.setVideoHLS\(['"]([^'"]+)['"]\)/,
  videoHigh: /html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/,
  videoLow: /html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/,
  thumb169: /html5player\.setThumbUrl169\(['"]([^'"]+)['"]\)/,
  thumb: /html5player\.setThumbUrl\(['"]([^'"]+)['"]\)/,
  thumbCdn: /(https:\/\/(?:thumbs?-cdn\d+|thumbs\d*|thumbs-gcore)\.xvideos-cdn\.com\/[^'"]+xv_\d+_p\.(?:avif|jpe?g))/i
};

function collectPlayerVideoSources(html, pageUrl, jsonContentUrl = null) {
  const candidates = [
    ['HLS', REGEX.videoHLS],
    ['High', REGEX.videoHigh],
    ['Low', REGEX.videoLow],
  ];
  const results = [];
  const seen = new Set();

  const add = (rawUrl, label) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;

    try {
      const url = new URL(rawUrl.replace(/&amp;/gi, '&'), pageUrl);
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

      const qualityText = pathname + ' ' + label;
      const qualityMatch = qualityText.match(
        /(?:^|[^0-9])(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p(?:$|[^a-z0-9])/i
      );
      const dimensionsMatch = qualityText.match(
        /(?:^|[^0-9])(\d{3,4})[x×](4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?(?:$|[^a-z0-9])/i
      );
      const height = qualityMatch
        ? Number(qualityMatch[1])
        : (dimensionsMatch ? Number(dimensionsMatch[2]) : null);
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

  const sourceHtml = String(html || '');
  for (const [label, expression] of candidates) {
    const match = sourceHtml.match(expression);
    if (match?.[1]) add(match[1], label);
  }

  if (jsonContentUrl) add(jsonContentUrl, 'JSON-LD');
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

// A JPEG retry is allowed only when the page itself declares the exact same
// player-frame image (same CDN host, directory and frame basename).
function findMatchingPlayerJpeg(html, primaryUrl) {
  let primary;
  try {
    primary = new URL(primaryUrl);
  } catch {
    return undefined;
  }

  if (!/\.avif$/i.test(primary.pathname)) return undefined;

  const primaryStem = primary.pathname.replace(/\.avif$/i, '');
  const source = String(html || '').replace(/\\\//g, '/');
  const candidates = source.match(
    /https?:\/\/[^"'\s<>]+\/xv_\d+_p\.jpe?g(?:\?[^"'\s<>]*)?/gi
  ) || [];

  for (const rawCandidate of candidates) {
    const candidate = normalizeUrl(rawCandidate.replace(/[),;]+$/, ''), primary.origin);
    if (!candidate) continue;

    try {
      const jpeg = new URL(candidate);
      if (
        jpeg.protocol === primary.protocol &&
        jpeg.hostname === primary.hostname &&
        /\.jpe?g$/i.test(jpeg.pathname) &&
        jpeg.pathname.replace(/\.jpe?g$/i, '') === primaryStem &&
        /^xv_\d+_p\.jpe?g$/i.test(jpeg.pathname.split('/').pop() || '')
      ) {
        return jpeg.href;
      }
    } catch {
      // Ignore malformed or unrelated image declarations.
    }
  }

  return undefined;
}


const XVIDEOS_THUMBNAIL_TEMPLATE_PATTERN =
  /^(.*)\/xv_THUMBNUM_t\.(?:avif|jpe?g)$/i;
const XVIDEOS_CATALOG_THUMBNAIL_PATTERN =
  /^(.*)\/xv_\d+_t\.(?:avif|jpe?g)$/i;
const XVIDEOS_PLAYER_IMAGE_PATTERN =
  /^(.*)\/xv_\d+_p\.(?:avif|jpe?g)$/i;

function getXvideosImageLocation(value, baseUrl, filenamePattern) {
  if (typeof value !== 'string' || !value.trim()) return undefined;

  let parsed;
  try {
    parsed = new URL(value.trim(), baseUrl);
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
  const isGcoreThumbnailHost = hostname === 'thumbs-gcore.xvideos-cdn.com';
  const isCdn77ThumbnailHost =
    hostname === 'thumb-cdn77.xvideos-cdn.com' ||
    /^(?:thumbs?-cdn\d+|thumbs\d*)\.xvideos-cdn\.com$/i.test(hostname);

  if (!isGcoreThumbnailHost && !isCdn77ThumbnailHost) {
    return undefined;
  }

  const pathMatch = parsed.pathname.match(filenamePattern);
  if (!pathMatch) return undefined;

  // Normalize known CDN77 aliases, but preserve Gcore as a distinct origin.
  // Cross-CDN URLs must never be treated as the same declared image path.
  if (isCdn77ThumbnailHost) {
    parsed.hostname = 'thumb-cdn77.xvideos-cdn.com';
  }

  return {
    url: parsed.href,
    hostname: parsed.hostname,
    directory: pathMatch[1],
  };
}

function normalizeCatalogThumbnailUrl(value, baseUrl) {
  return getXvideosImageLocation(
    value,
    baseUrl,
    XVIDEOS_CATALOG_THUMBNAIL_PATTERN
  )?.url;
}

function resolveDeclaredCatalogThumbnail(html, templateUrl, baseUrl) {
  const template = getXvideosImageLocation(
    templateUrl,
    baseUrl,
    XVIDEOS_THUMBNAIL_TEMPLATE_PATTERN
  );
  if (!template) return undefined;

  const source = String(html || '')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&');
  const declaredSetters = [];
  const setterPattern = /html5player\.setThumbUrl\(\s*(['"])(.*?)\1\s*\)/gi;
  let setterMatch;
  while ((setterMatch = setterPattern.exec(source)) !== null) {
    declaredSetters.push(setterMatch[2]);
  }

  const $ = load(html);
  const ogImage = $('meta[property="og:image"]').first().attr('content');

  // Check every main-player setThumbUrl declaration before the explicit OG fallback.
  // Never use related or SFW frames.
  const candidates = [...declaredSetters, ogImage];
  for (const candidate of candidates) {
    const image = getXvideosImageLocation(
      candidate,
      baseUrl,
      XVIDEOS_CATALOG_THUMBNAIL_PATTERN
    );
    if (
      image &&
      image.hostname === template.hostname &&
      image.directory === template.directory
    ) {
      return image.url;
    }
  }

  return undefined;
}


class XvideosProvider extends Provider {

  constructor() {
    super('https://www.xvideos.com', 'xvideos', 48);
  }

  shouldCollectCatalogFromFirstPage() {
    return true;
  }

  static create() {
    return new XvideosProvider();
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
      try {
        const html = await super.fetchHtml(url);

        // Cache only usable HTML responses.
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

  getInitialUrl() {
    return this.baseUrl;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/?k=${encodeURIComponent(keyword)}`;
  }

  handleGenre({ extra: { genre } = {} } = {}) {
    const selection = String(genre || '').trim();
    const normalized = selection.toLowerCase();

    const category = categories.find(
      item => item.name.toLowerCase() === normalized
    );
    if (category) {
      return `${this.baseUrl}${category.path}`;
    }

    const topSearchTerm = topSearchTerms.find(
      term => term.toLowerCase() === normalized
    );
    if (topSearchTerm) {
      return `${this.baseUrl}/?k=${encodeURIComponent(topSearchTerm.toLowerCase())}&top`;
    }

    // Preserve the previous fallback for unknown/custom genre values.
    return this.handleSearch({ extra: { search: selection } });
  }


  handlePagination(url, { extra: { skip = 0 } = {} } = {}) {
    const pageIndex = Math.floor(
      Math.max(0, Number(skip) || 0) / this.limit
    );
    const u = new URL(url, this.baseUrl);

    // Category listings put the page number after the category slug:
    // /c/<slug> (page one), /c/<slug>/1 (page two), and so on.
    if (u.pathname.startsWith('/c/')) {
      const segments = u.pathname.split('/').filter(Boolean);
      const lastSegment = segments[segments.length - 1];
      const hasPageSuffix = /^[0-9]+$/.test(lastSegment);
      const categorySlug = hasPageSuffix
        ? segments[segments.length - 2]
        : lastSegment;

      return pageIndex === 0
        ? `${this.baseUrl}/c/${categorySlug}`
        : `${this.baseUrl}/c/${categorySlug}/${pageIndex}`;
    }

    // Search and top-search listings use p=<zero-based page index>.
    // Preserve every existing filter (including the bare "top" flag) on all pages.
    if (u.searchParams.has('k')) {
      const rawQuery = url.split('#')[0].split('?')[1] || '';
      const queryParts = rawQuery
        .split('&')
        .filter(Boolean)
        .filter(part => {
          const rawKey = part.split('=')[0].replace(/\+/g, ' ');
          let key = rawKey;
          try {
            key = decodeURIComponent(rawKey);
          } catch {
            // Keep malformed-but-existing query keys unchanged.
          }
          return key !== 'p';
        });

      if (pageIndex > 0) {
        queryParts.push(`p=${pageIndex}`);
      }

      return `${this.baseUrl}/?${queryParts.join('&')}`;
    }

    // Homepage pagination.
    if (u.pathname === '/' && !u.search) {
      return pageIndex === 0
        ? this.baseUrl
        : `${this.baseUrl}/new/${pageIndex}`;
    }

    return pageIndex === 0
      ? this.baseUrl
      : `${this.baseUrl}/new/${pageIndex}`;
  }


   getCatalogMetas(html) {
    const $ = load(html);
    const metadatas = [];
    const seen = new Set();
    const baseUrl = new URL(this.baseUrl);

    const resolveCatalogThumb = value =>
      normalizeCatalogThumbnailUrl(value, this.baseUrl);

    // Prefer the actual catalog grid; retain support for older fragments without its wrapper.
    const listingCards = $('.mozaique .thumb-block');
    const cards = listingCards.length ? listingCards : $('div.thumb-block');

    cards.each((_, card) => {
      const parent = $(card);
      let thumbnailAnchor = parent.find('.thumb-inside .thumb > a').first();

      // Older markup may omit wrapper elements; fall back to the card's image-bearing anchor.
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

      if (
        !['http:', 'https:'].includes(videoUrl.protocol) ||
        videoUrl.hostname !== baseUrl.hostname ||
        videoUrl.port !== baseUrl.port ||
        videoUrl.username ||
        videoUrl.password ||
        !/^\/video(?:[./-]|\d|$)/i.test(videoUrl.pathname)
      ) return;

      videoUrl.search = '';
      videoUrl.hash = '';
      const id = videoUrl.href
        .replace(/\/THUMBNUM.*/, '')
        .replace(/\/$/, '');

      if (seen.has(id)) return;
      seen.add(id);

      // Use only the displayed image belonging to this card's thumbnail link.
      const img = thumbnailAnchor.find('img').first();
      const titleAnchor = parent.find('.thumb-under p.title a').first();

      const thumbnailCandidates = [
        // The rendered card image is authoritative when it is a real image.
        img.attr('src'),
        // Axios may receive the pre-JavaScript lazy-load markup instead.
        img.attr('data-src-avif'),
        img.attr('data-src'),
        img.attr('data-thumb_url169'),
        img.attr('data-thumb_url'),
        img.attr('data-thumb'),
      ].filter(value =>
        typeof value === 'string' &&
        value.trim() &&
        !/(?:lightbox-blank|no-img\.png|default\.jpg|THUMBNUM)/i.test(value)
      );

      let thumb;
      for (const candidate of thumbnailCandidates) {
        thumb = resolveCatalogThumb(candidate);
        if (thumb) break;
      }

      // Never manufacture a frame number for an unresolved image template.
      thumb = thumb || DEFAULT_POSTER;

      // Nuvio exposes a native raw-poster retry field. Keep AVIF as the primary
      // image, but provide the matching source JPEG for clients whose Android
      // image decoder cannot decode AVIF (notably Android versions before 12).
      let rawPosterUrl;
      if (/\.avif(?:[?#]|$)/i.test(thumb)) {
        try {
          const primaryUrl = new URL(thumb);
          const jpegCandidates = [
            img.attr('data-src'),
            img.attr('data-thumb_url169'),
            img.attr('data-thumb_url'),
            img.attr('data-thumb'),
          ];

          for (const candidate of jpegCandidates) {
            const fallback = resolveCatalogThumb(candidate);
            if (!fallback) continue;

            const fallbackUrl = new URL(fallback);
            const primaryStem = primaryUrl.pathname.replace(/\.avif$/i, '');
            const fallbackStem = fallbackUrl.pathname.replace(/\.jpe?g$/i, '');

            if (
              fallbackUrl.protocol === 'https:' &&
              fallbackUrl.hostname === primaryUrl.hostname &&
              /\.jpe?g$/i.test(fallbackUrl.pathname) &&
              primaryStem === fallbackStem
            ) {
              rawPosterUrl = fallbackUrl.href;
              break;
            }
          }
        } catch {
          // The primary poster remains usable even if no safe JPEG fallback exists.
        }
      }

      const titleRaw =
        titleAnchor.attr('title') ||
        titleAnchor.text().replace(/\s+/g, ' ').trim() ||
        'Video';

      const preview = new meta.MetaPreview(
        id,
        Provider.TYPE,
        cleanTitle(titleRaw),
        thumb,
        { posterShape: 'landscape', rawPosterUrl }
      );

      if (thumb === DEFAULT_POSTER) {
        const posterTemplate = [
          img.attr('data-src-avif'),
          img.attr('data-src'),
        ]
          .map(value => getXvideosImageLocation(
            value,
            this.baseUrl,
            XVIDEOS_THUMBNAIL_TEMPLATE_PATTERN
          ))
          .find(Boolean);

        if (posterTemplate) {
          Object.defineProperty(preview, '_posterTemplateUrl', {
            value: posterTemplate.url,
            enumerable: false,
          });
        }
      }

      metadatas.push(preview);
    });

    return metadatas;
  }

  // Only recover catalog entries that had no usable listing-card artwork.
  // The player background image is the source of truth; do not use related
  // video JSON, Open Graph images, seek-bar sprites, or guessed frame URLs.
  setCatalogPoster(item, poster, rawPosterUrl, recoverySource = 'video-player-background') {
    item.poster = poster;
    item.landscapePoster = poster;
    item.background = poster;
    item._rawPosterUrl = rawPosterUrl;

    Object.defineProperty(item, '_posterRecoverySource', {
      value: recoverySource,
      enumerable: false,
      configurable: true,
    });
  }

  async resolveCatalogThumbs(metas) {
    const unresolved = metas.filter(item =>
      item &&
      item.poster === DEFAULT_POSTER
    );
    const concurrency = 5;

    for (let index = 0; index < unresolved.length; index += concurrency) {
      await Promise.all(unresolved.slice(index, index + concurrency).map(async item => {
        try {
          const html = await this.fetchHtml(item.id);
          if (!html) return;

          const $ = load(html);
          const templateLocation = item._posterTemplateUrl
            ? getXvideosImageLocation(
              item._posterTemplateUrl,
              item.id,
              XVIDEOS_THUMBNAIL_TEMPLATE_PATTERN
            )
            : undefined;

          const rawPoster = $('.video-bg-pic .video-pic img[src]').first().attr('src');
          if (rawPoster) {
            const playerImage = getXvideosImageLocation(
              rawPoster,
              item.id,
              XVIDEOS_PLAYER_IMAGE_PATTERN
            );

            if (
              playerImage &&
              (!templateLocation || (
                playerImage.hostname === templateLocation.hostname &&
                playerImage.directory === templateLocation.directory
              ))
            ) {
              const rawPosterUrl = findMatchingPlayerJpeg(html, playerImage.url);
              this.setCatalogPoster(
                item,
                playerImage.url,
                rawPosterUrl,
                'video-player-background'
              );
              return;
            }
          }

          // Some current detail pages do not render a .video-bg-pic image in
          // their HTML. In that layout, setThumbUrl() and og:image still
          // declare the concrete _t thumbnail for the same CDN directory.
          const declaredPoster = resolveDeclaredCatalogThumbnail(
            html,
            item._posterTemplateUrl,
            item.id
          );

          if (declaredPoster) {
            this.setCatalogPoster(
              item,
              declaredPoster,
              undefined,
              'declared-player-thumbnail'
            );
          }
        } catch {
          // Leave the generic poster in place when the detail page cannot
          // prove a valid player-background image.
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

    // Avoid caching unavailable pages and temporary failures.
    if (
      html &&
      parsed?.metaResponse &&
      parsed.metaResponse.name !== 'Unavailable Video'
    ) {
      metaCache.set(args.id, parsed);
    }

    return parsed.metaResponse;
  }

  parseVideoPage({ id, html }) {
    const $ = load(html);

    let jsonContentUrl = null;

    try {
      const json = JSON.parse(
        $('script[type="application/ld+json"]').first().text()
      );
      jsonContentUrl = json?.contentUrl || null;
    } catch {
      // JSON-LD is optional; continue with player URL extraction.
    }

    const videoSources = collectPlayerVideoSources(html, id, jsonContentUrl);
    const videoPageUrl = videoSources[0]?.url || null;

    const isBroken =
      !videoSources.length &&
      !html.includes('html5player');

    if (isBroken) {
      logger.warn('Invalid video page (real failure)');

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
            genres: []
          }
        ),
        videoPageUrl: null,
        videoSources: []
      };
    }

    /* =========================
       TAGS / LINKS
    ========================= */
    const links = [];
    const basePageUrl = new URL(this.baseUrl);

    $('div.video-tags > a').each((i, e) => {
      const $tag = $(e);
      const href = $tag.attr('href');
      if (!href) return;

      try {
        const tagUrl = new URL(href, this.baseUrl);
        if (
          !['http:', 'https:'].includes(tagUrl.protocol) ||
          tagUrl.origin !== basePageUrl.origin ||
          tagUrl.username ||
          tagUrl.password
        ) return;

        links.push(
          new meta.MetaLink(
            $tag.text().trim(),
            'Genre',
            tagUrl.href
          )
        );
      } catch {
        // Ignore malformed or non-provider tag links.
      }
    });

    /* =========================
       META TAGS
    ========================= */
    const title = $('meta[property="og:title"]').attr('content');
    const description = $('meta[name="description"]').attr('content');
    const ogImage = $('meta[property="og:image"]').attr('content');
    const keywords = $('meta[name="keywords"]').attr('content');

    const thumbMatch =
      html.match(REGEX.thumb169) ||
      html.match(REGEX.thumbCdn) ||
      html.match(REGEX.thumb);

    const playerPoster = $('.video-bg-pic .video-pic img[src]').first().attr('src');

    const background = resolvePoster(
      playerPoster,
      thumbMatch?.[1],
      ogImage
    );
    const poster = background;

    /* =========================
       GENRES
    ========================= */
    const genres = keywords
      ? keywords.split(',').map(g => g.trim())
      : [];

    /* =========================
       META RESPONSE
    ========================= */
    const metaResponse = new meta.MetaResponse(
      id,
      Provider.TYPE,
      cleanTitle(title || 'Video'),
      {
        links,
        description,
        background,
        poster,
        posterShape: 'landscape',
        genres
      }
    );

    logger.debug({ videoPageUrl, poster }, 'XVideos FINAL extraction');

    return {
      metaResponse,
      videoPageUrl,
      videoSources
    };
  }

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
          ...(source.width ? { width: source.width } : {}),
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
            ...(source.width ? { width: source.width } : {}),
            ...(source.format === 'hls' ? { behaviorHints: { notWebReady: true } } : {}),
          }];
        }

        return candidates.map(stream => {
          const declaredStreamHeight = Number(stream.height) || null;
          const height = declaredStreamHeight || source.height || null;
          const width = Number(stream.width) || (
            source.width &&
            (!declaredStreamHeight || declaredStreamHeight === source.height)
              ? source.width
              : null
          );
          const streamLabel = String(stream.name || '').trim();
          const isGenericFormatLabel = /^(?:HLS|MP4|DASH|WEBM)$/i.test(streamLabel);
          const label = height
            ? height + 'p'
            : (streamLabel && !isGenericFormatLabel
              ? streamLabel
              : (source.label || streamLabel || 'Unknown'));
          return {
            ...stream,
            name: [
              this.getName().toUpperCase(),
              streamFormatLabel(source.format),
              label,
            ].filter(Boolean).join(' · '),
            ...(height ? { height, resolution: height + 'p', quality: height + 'p' } : {}),
            ...(width ? { width } : {}),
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
          ...(source.width ? { width: source.width } : {}),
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

module.exports = XvideosProvider.create;
