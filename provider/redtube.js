
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { getLargestSrcsetUrl } = require('../utils/image-source');

const REDTUBE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';

const cleanText = (value = '') =>
  String(value)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const GENRE_SLUGS = {
  '18-25': 'teens',
  'big ass': 'bigass',
  'big dick': 'bigdick',
  'big tits': 'bigtits',
  'college (18+)': 'college',
  'double penetration': 'doublepenetration',
  'female orgasm': 'femaleorgasm',
  'pussy licking': 'pussy-licking',
  'solo male': 'solomale',
  'step fantasy': 'stepfantasy',
  'verified amateurs': 'verifiedamateurs',
  'virtual reality': 'virtualreality',
  'young (18+) and old': 'youngandold',
};

function decodeValue(value = '') {
  return String(value)
    .replace(/\\\//g, '/')
    .replace(/\\u002f/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .trim();
}

function safeUrl(value, baseUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const url = new URL(decodeValue(value), baseUrl);

    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}


function parseQuality(value) {
  const match = String(value ?? '').trim().match(
    /^(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?$/i
  );

  return match ? Number(match[1]) : null;
}

function extractJsonArrayAfterProperty(source, property) {
  if (typeof source !== 'string') return [];

  const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\\b${escapedProperty}\\s*:\\s*\\[`).exec(source);

  if (!match) return [];

  const start = match.index + match[0].lastIndexOf('[');
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < source.length; index += 1) {
    const character = source[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }

      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '[') {
      depth += 1;
    } else if (character === ']') {
      depth -= 1;

      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, index + 1));
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      }
    }
  }

  return [];
}

function isRedtubeHost(hostname) {
  const host = String(hostname || '').toLowerCase();

  return (
    host === 'redtube.net' ||
    host.endsWith('.redtube.net') ||
    host === 'redtube.com' ||
    host.endsWith('.redtube.com')
  );
}

function isRedtubeCdnHost(hostname) {
  const host = String(hostname || '').toLowerCase();

  return host === 'rdtcdn.com' || host.endsWith('.rdtcdn.com');
}

class RedtubeProvider extends Provider {
  constructor() {
    super('https://www.redtube.net', 'redtube', 32);
  }

  static create() {
    return new RedtubeProvider();
  }

  getInitialUrl() {
    return `${this.baseUrl}/recommended`;
  }

  normalizePageUrl(value, baseUrl = this.baseUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) return null;

    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();

      if (
        host !== 'redtube.net' &&
        !host.endsWith('.redtube.net') &&
        host !== 'redtube.com' &&
        !host.endsWith('.redtube.com')
      ) {
        return null;
      }

      if (!/^\/\d+\/?$/.test(parsed.pathname)) {
        return null;
      }

      parsed.hash = '';
      return parsed.href;
    } catch {
      return null;
    }
  }

  handlePagination(url, { extra = {} } = {}) {
    const skip = Math.max(0, Number(extra.skip) || 0);
    const page = Math.floor(skip / this.limit) + 1;

    if (page <= 1) return url;

    try {
      const parsed = new URL(url);
      parsed.searchParams.set('page', String(page));
      return parsed.href;
    } catch {
      return url;
    }
  }

  handleSearch({ extra = {} } = {}) {
    const query = cleanText(extra.search);
    if (!query) return this.getInitialUrl();

    const url = new URL('/', this.baseUrl);
    url.searchParams.set('search', query);
    return url.href;
  }

  handleGenre({ extra = {} } = {}) {
    const genre = cleanText(extra.genre).toLowerCase();
    if (!genre) return this.getInitialUrl();

    const slug = GENRE_SLUGS[genre] ||
      genre.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    if (!slug) return this.getInitialUrl();

    return new URL(`/redtube/${slug}`, this.baseUrl).href;
  }

  async handleCatalog(args = {}) {
    if (args.type !== Provider.TYPE || !this.activate(args.id)) {
      return { metas: [] };
    }

    const extra = args.extra || {};
    let baseUrl = this.getInitialUrl();

    if (extra.search) {
      baseUrl = this.handleSearch({ extra });
    } else if (extra.genre) {
      baseUrl = this.handleGenre({ extra });
    }

    const skip = Math.max(0, Math.floor(Number(extra.skip) || 0));
    const isCategory = !extra.search && Boolean(extra.genre);

    const metas = await this.collectCatalogWindow({
      skip,
      pageSize: 100,
      sourcePageSize: this.limit,
      fromFirstPage: isCategory,
      fetchPage: async sourcePage => {
        let pageUrl;

        if (isCategory) {
          const parsed = new URL(baseUrl);
          if (sourcePage > 1) {
            parsed.searchParams.set('page', String(sourcePage));
          }
          pageUrl = parsed.href;
        } else if (sourcePage > 1) {
          pageUrl = this.handlePagination(baseUrl, {
            extra: { ...extra, skip: (sourcePage - 1) * this.limit },
          });
        } else {
          pageUrl = baseUrl;
        }

        const html = await this.fetchHtml(pageUrl);
        return html ? this.getCatalogMetas(html, pageUrl) : [];
      },
    });

    logger.debug(
      {
        provider: this.getName(),
        skip,
        metasSize: metas.length,
      },
      'RedTube category catalog parsed'
    );

    return { metas };
  }

  getCatalogMetas(html, pageUrl = this.getInitialUrl()) {
    if (!html) return [];

    let parsedPageUrl;

    try {
      parsedPageUrl = new URL(pageUrl, this.baseUrl);
    } catch {
      return [];
    }

    let listingSelector = '#recommended_videos';

    if (parsedPageUrl.searchParams.has('search')) {
      listingSelector = '.videolist_results .page_load_listing';
    } else if (/^\/redtube\/[^/]+\/?$/.test(parsedPageUrl.pathname)) {
      listingSelector = '#block_browse';
    }

    const $ = load(html);
    const results = [];
    const seen = new Set();

    $(`${listingSelector} a[data-testid="plw_video_thumbnail_link"]`)
      .each((_, element) => {
        const $anchor = $(element);
        const id = this.normalizePageUrl(
          $anchor.attr('href'),
          pageUrl
        );

        if (!id || seen.has(id)) return;

        const $image = $anchor.find('img').first();

        const sourceSrcsets = $image.closest('picture').find('source[srcset]')
          .toArray()
          .map(source => $(source).attr('srcset'));
        const largestResponsiveImage = getLargestSrcsetUrl(
          ...sourceSrcsets,
          $image.attr('data-srcset'),
          $image.attr('srcset')
        );

        const poster = [
          largestResponsiveImage,
          $image.attr('data-src'),
          $image.attr('src'),
        ]
          .map((candidate) => safeUrl(candidate, pageUrl))
          .find(Boolean);

        const title = cleanText(
          $image.attr('alt') ||
          $image.attr('title') ||
          $anchor.attr('title') ||
          $anchor.text()
        );

        if (!title) return;

        seen.add(id);

        results.push(
          new meta.MetaPreview(
            id,
            Provider.TYPE,
            title,
            poster,
            {
              posterShape: 'landscape',
              videoPageUrl: id,
            }
          )
        );
      });

    return results;
  }

  parseVideoPage({ id, html }) {
    if (!html) return {};

    const $ = load(html);
    const metaMap = {};

    $('meta').each((_, element) => {
      const key =
        $(element).attr('property') ||
        $(element).attr('name');

      const value = $(element).attr('content');

      if (key && value) {
        metaMap[key.toLowerCase()] = value;
      }
    });

    const title = cleanText(
      metaMap['og:title'] ||
      $('h1').first().text() ||
      $('title').first().text() ||
      'RedTube video'
    ).replace(/\s*[-|]\s*RedTube(?:\.com)?\s*$/i, '');

    const playerPreload = $('link[rel="preload"][as="image"][href]')
      .first()
      .attr('href');
    const poster = safeUrl(
      playerPreload || metaMap['og:image'] || metaMap['twitter:image'],
      id
    );

    const description = cleanText(
      metaMap['og:description'] ||
      metaMap.description ||
      ''
    );

    const keywords = cleanText(metaMap.keywords)
      .split(',')
      .map(cleanText)
      .filter(Boolean);

    const genres = [...new Set(keywords)];

    return new meta.MetaResponse(id, Provider.TYPE, title, {
      description,
      poster,
      background: poster,
      posterShape: 'landscape',
      genres,
      videoPageUrl: id,
    });
  }


  extractMediaDefinitions(html) {
    return extractJsonArrayAfterProperty(html, 'mediaDefinition')
      .filter((definition) => (
        definition &&
        typeof definition === 'object' &&
        ['hls', 'dash', 'mp4', 'webm'].includes(String(definition.format).toLowerCase()) &&
        typeof definition.videoUrl === 'string' &&
        definition.videoUrl.trim()
      ));
  }

  extractMediaEndpoints(html, pageUrl) {
    const endpoints = {};

    for (const definition of this.extractMediaDefinitions(html)) {
      const format = String(definition.format).toLowerCase();

      if (definition.remote === false) continue;

      const endpoint = safeUrl(definition.videoUrl, pageUrl);
      if (!endpoint) continue;

      try {
        const parsed = new URL(endpoint);

        if (
          !isRedtubeHost(parsed.hostname) ||
          parsed.pathname !== `/media/${format}` ||
          !parsed.searchParams.get('s')
        ) {
          continue;
        }

        endpoints[format] = parsed.href;
      } catch {
        // Ignore malformed player definitions.
      }
    }

    return endpoints;
  }

  parseApiVariants(payload, format) {
    if (!Array.isArray(payload)) return [];

    const results = [];
    const seen = new Set();

    for (const item of payload) {
      if (!item || typeof item !== 'object') continue;

      const url = safeUrl(item.videoUrl, this.baseUrl);
      if (!url) continue;

      try {
        const parsed = new URL(url);

        if (!isRedtubeCdnHost(parsed.hostname)) continue;

        const extensionByFormat = {
          hls: /\.m3u8$/i,
          dash: /\.mpd$/i,
          mp4: /\.mp4$/i,
          webm: /\.webm$/i,
        };
        if (!extensionByFormat[format] || !extensionByFormat[format].test(parsed.pathname)) {
          continue;
        }

        if (seen.has(parsed.href)) continue;
        seen.add(parsed.href);

        results.push({
          url: parsed.href,
          height: parseQuality(item.quality ?? item.resolution ?? item.height),
          bandwidth: Number(item.bandwidth) > 0 ? Number(item.bandwidth) : null,
        });
      } catch {
        // Ignore malformed or unsupported source URLs.
      }
    }

    return results;
  }

  async processStreams({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return { streams: [] };

    const streamBehaviorHints = {
      notWebReady: true,
      proxyHeaders: {
        request: {
          'User-Agent': REDTUBE_USER_AGENT,
          Referer: normalizedId,
          Origin: this.baseUrl,
          Accept: '*/*',
        },
      },
    };

    const html = await this.fetchHtml(normalizedId);
    if (!html) return { streams: [] };

    const endpoints = this.extractMediaEndpoints(html, normalizedId);

    if (!Object.keys(endpoints).length) {
      logger.debug(
        { id: normalizedId },
        'RedTube page did not expose valid media endpoints'
      );

      return { streams: [] };
    }

    const apiResults = {};

    await Promise.all(
      Object.entries(endpoints).map(async ([format, endpoint]) => {
        try {
          apiResults[format] = await this.fetchJson(endpoint, {
            headers: {
              Referer: normalizedId,
              Origin: this.baseUrl,
            },
          });
        } catch (error) {
          logger.debug(
            { format, error: error.message },
            'RedTube media endpoint request failed'
          );
          apiResults[format] = null;
        }
      })
    );

    const hlsVariants = this.parseApiVariants(apiResults.hls, 'hls');
    const dashVariants = this.parseApiVariants(apiResults.dash, 'dash');
    const mp4Variants = this.parseApiVariants(apiResults.mp4, 'mp4');
    const webmVariants = this.parseApiVariants(apiResults.webm, 'webm');

    const streamGroups = await Promise.all(
      hlsVariants.map(async (source) => {
        let playlist = '';

        try {
          playlist = await this.fetchHtml(source.url, {
            headers: {
              Referer: normalizedId,
              Origin: this.baseUrl,
            },
          });
        } catch {
          // Keep the original master URL as a possible Stremio fallback.
        }

        let variants = [];

        if (playlist && playlist.includes('#EXTM3U')) {
          variants = this.parseM3u8(playlist);

          // A valid media playlist may not contain a master variant list.
          const isMediaPlaylist =
            /^#EXTINF\s*:/m.test(playlist) ||
            /^#EXT-X-TARGETDURATION\s*:/m.test(playlist);

          if (!variants.length && isMediaPlaylist) {
            variants = [{
              type: Provider.TYPE,
              url: source.url,
              name: 'HLS',
              behaviorHints: { notWebReady: true },
            }];
          }
        } else if (!playlist) {
          // If the addon cannot retrieve the playlist, let Stremio try it.
          variants = [{
            type: Provider.TYPE,
            url: source.url,
            name: 'HLS',
            behaviorHints: { notWebReady: true },
          }];
        }

        // Preserve the original HLS source when the playlist request returns
        // a non-playlist body, such as a transient CDN error page.
        if (!variants.length) {
          variants = [{
            type: Provider.TYPE,
            url: source.url,
            name: 'HLS',
            behaviorHints: { notWebReady: true },
          }];
        }

        return variants.map((variant) => {
          const transformed = this.transformStream(source.url, {
            ...variant,
            type: Provider.TYPE,
          });

          if (!transformed) return null;

          // Playlist dimensions take priority over the API's quality field.
          const height = Number(variant.height) || source.height || null;
          const label = height
            ? `${height}p`
            : (variant.name || 'HLS');

          return {
            ...transformed,
            name: `RedTube · HLS · ${label}`,
            ...(height
              ? { height, resolution: `${height}p` }
              : {}),
            behaviorHints: {
              ...(transformed.behaviorHints || {}),
              ...streamBehaviorHints,
            },
          };
        }).filter(Boolean);
      })
    );

    const collected = streamGroups.flat().map((stream) => ({
      stream,
      format: 'hls',
    }));

    for (const source of mp4Variants) {
      const height = source.height;
      const suffix = height ? ` · ${height}p` : '';

      const stream = this.transformStream(normalizedId, {
        type: Provider.TYPE,
        url: source.url,
        name: `RedTube · MP4${suffix}`,
        ...(height
          ? { height, resolution: `${height}p` }
          : {}),
        behaviorHints: streamBehaviorHints,
      });

      if (stream) {
        collected.push({ stream, format: 'mp4' });
      }
    }

    for (const [format, variants] of [
      ['dash', dashVariants],
      ['webm', webmVariants],
    ]) {
      for (const source of variants) {
        const height = source.height || null;
        const suffix = height ? ` · ${height}p` : '';
        const stream = this.transformStream(normalizedId, {
          type: Provider.TYPE,
          url: source.url,
          name: `RedTube · ${format.toUpperCase()}${suffix}`,
          ...(height ? { height, resolution: `${height}p` } : {}),
          behaviorHints: streamBehaviorHints,
        });

        if (stream) collected.push({ stream, format });
      }
    }

    const seen = new Set();
    const unique = collected.filter(({ stream }) => {
      if (!stream.url || seen.has(stream.url)) return false;
      seen.add(stream.url);
      return true;
    });

    unique.sort((a, b) => {
      const heightDifference =
        (b.stream.height || 0) - (a.stream.height || 0);

      if (heightDifference) return heightDifference;

      const formatRank = { hls: 0, dash: 1, mp4: 2, webm: 3 };
      return formatRank[a.format] - formatRank[b.format];
    });

    logger.debug(
      {
        id: normalizedId,
        hlsVariants: hlsVariants.length,
        dashVariants: dashVariants.length,
        mp4Variants: mp4Variants.length,
        webmVariants: webmVariants.length,
        playableStreams: unique.length,
      },
      'RedTube streams extracted'
    );

    return {
      streams: unique.map(({ stream }) => stream),
    };
  }

  async getMetadata({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return {};

    const html = await this.fetchHtml(normalizedId);
    if (!html) return {};

    return this.parseVideoPage({
      id: normalizedId,
      html,
    });
  }
}

module.exports = RedtubeProvider.create;
