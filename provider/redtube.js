
const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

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

    // Search and recommendation pages have a consistent 32-card listing.
    if (!isCategory) {
      const url = skip > 0
        ? this.handlePagination(baseUrl, { extra: { skip } })
        : baseUrl;

      const html = await this.fetchHtml(url);
      const metas = this.getCatalogMetas(html, url).slice(0, this.limit);

      logger.debug(
        { provider: this.getName(), metasSize: metas.length, skip },
        'RedTube catalog parsed'
      );

      return { metas };
    }

    // Category pages contain 35–36 cards. Accumulate source pages so
    // Stremio receives a continuous, fixed-size logical result window.
    const targetEnd = skip + this.limit;
    const accumulated = [];
    const seen = new Set();
    const maxSourcePages = 100;

    for (
      let sourcePage = 1;
      accumulated.length < targetEnd && sourcePage <= maxSourcePages;
      sourcePage += 1
    ) {
      const pageUrl = new URL(baseUrl);

      if (sourcePage > 1) {
        pageUrl.searchParams.set('page', String(sourcePage));
      }

      const html = await this.fetchHtml(pageUrl.href);
      if (!html) break;

      const pageMetas = this.getCatalogMetas(html, pageUrl.href);
      if (!pageMetas.length) break;

      let added = 0;

      for (const item of pageMetas) {
        if (!item.id || seen.has(item.id)) continue;

        seen.add(item.id);
        accumulated.push(item);
        added += 1;
      }

      // Avoid looping indefinitely if the source starts repeating a page.
      if (added === 0) break;
    }

    const metas = accumulated.slice(skip, targetEnd);

    logger.debug(
      {
        provider: this.getName(),
        skip,
        sourceResults: accumulated.length,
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

        const poster = [
          $image.attr('data-src'),
          $image.attr('data-srcset')
            ?.split(',')[0]?.trim().split(/\s+/)[0],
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

    const poster = safeUrl(
      metaMap['og:image'] || metaMap['twitter:image'],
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
        ['hls', 'mp4'].includes(String(definition.format).toLowerCase()) &&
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

        if (
          format === 'hls' &&
          !/\.m3u8$/i.test(parsed.pathname)
        ) {
          continue;
        }

        if (
          format === 'mp4' &&
          !/\.mp4$/i.test(parsed.pathname)
        ) {
          continue;
        }

        if (seen.has(parsed.href)) continue;
        seen.add(parsed.href);

        results.push({
          url: parsed.href,
          height: parseQuality(item.quality),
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
    const mp4Variants = this.parseApiVariants(apiResults.mp4, 'mp4');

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

      const formatRank = { hls: 0, mp4: 1 };
      return formatRank[a.format] - formatRank[b.format];
    });

    logger.debug(
      {
        id: normalizedId,
        hlsVariants: hlsVariants.length,
        mp4Variants: mp4Variants.length,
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
