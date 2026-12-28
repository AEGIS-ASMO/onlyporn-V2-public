const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');
const { getLargestSrcsetUrl, getMainRollPoster } = require('../utils/image-source');

const YOUPORN_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';

const cleanText = (value = '') =>
  String(value)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function safeUrl(value, baseUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const url = new URL(value.replace(/&amp;/gi, '&'), baseUrl);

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

const SORT_ROUTES = {
  Recommended: '/recommended/',
  Newest: '/browse/time/',
  'Top Rated': '/top_rated/',
  'Most Viewed': '/most_viewed/',
  'Most Favorited': '/most_favorited/',
};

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

function slugifyGenre(value) {
  const genre = cleanText(value).toLowerCase();

  if (!genre) return null;

  return GENRE_SLUGS[genre] ||
    genre.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}


function parseQuality(value) {
  const match = String(value ?? '').trim().match(
    /^(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p?$/i
  );

  return match ? Number(match[1]) : null;
}

function extractJsonArrayAfterProperty(source, property) {
  if (typeof source !== 'string') return [];

  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `["']?${escaped}["']?\\s*:\\s*\\[`
  ).exec(source);

  if (!match) return [];

  const start = match.index + match[0].lastIndexOf('[');
  let depth = 0;
  let inString = false;
  let escapedCharacter = false;

  for (let index = start; index < source.length; index += 1) {
    const character = source[index];

    if (inString) {
      if (escapedCharacter) {
        escapedCharacter = false;
      } else if (character === '\\\\') {
        escapedCharacter = true;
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

function isYoupornHost(hostname) {
  const host = String(hostname || '').toLowerCase();

  return host === 'you-porn.com' || host.endsWith('.you-porn.com');
}

function isYoupornCdnHost(hostname) {
  const host = String(hostname || '').toLowerCase();

  return host === 'ypncdn.com' || host.endsWith('.ypncdn.com');
}

class YoupornProvider extends Provider {
  constructor() {
    super('https://www.you-porn.com', 'youporn', 28);
  }

  static create() {
    return new YoupornProvider();
  }

  getInitialUrl() {
    return `${this.baseUrl}/recommended/`;
  }

  normalizePageUrl(value, baseUrl = this.baseUrl) {
    const url = safeUrl(value, baseUrl);
    if (!url) return null;

    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();

      if (
        host !== 'you-porn.com' &&
        !host.endsWith('.you-porn.com')
      ) {
        return null;
      }

      const match = parsed.pathname.match(/^\/watch\/(\d+)(?:\/.*)?\/?$/);

      if (!match) return null;

      return `${this.baseUrl}/watch/${match[1]}/`;
    } catch {
      return null;
    }
  }

  handleSearch({ extra = {} } = {}) {
    const query = cleanText(extra.search);
    if (!query) return this.getInitialUrl();

    const url = new URL('/search/', this.baseUrl);
    url.searchParams.set('query', query);
    return url.href;
  }

  handleGenre({ extra = {} } = {}) {
    const slug = slugifyGenre(extra.genre);
    if (!slug) return this.getInitialUrl();

    return new URL(`/category/${slug}/`, this.baseUrl).href;
  }

  handleSort({ extra = {} } = {}) {
    const requestedSort = cleanText(extra.sort).toLowerCase();

    const sortEntry = Object.entries(SORT_ROUTES).find(
      ([name]) => name.toLowerCase() === requestedSort
    );

    const route = sortEntry
      ? sortEntry[1]
      : SORT_ROUTES.Recommended;

    return new URL(route, this.baseUrl).href;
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

  getListingSelector(pageUrl) {
    let parsed;

    try {
      parsed = new URL(pageUrl, this.baseUrl);
    } catch {
      return null;
    }

    if (parsed.pathname.startsWith('/search/')) {
      return '[data-testid="searchResults"]';
    }

    if (
      parsed.pathname.startsWith('/category/') ||
      parsed.pathname.startsWith('/porntags/')
    ) {
      return '[data-testid="recommendedCategoryVideoListing"]';
    }

    return '[data-testid="videoListing"]';
  }

  getCatalogMetas(html, pageUrl = this.getInitialUrl()) {
    if (!html) return [];

    const selector = this.getListingSelector(pageUrl);
    if (!selector) return [];

    const $ = load(html);
    const results = [];
    const seen = new Set();

    $(`${selector} a[data-testid="plw_video_thumbnail_link"]`)
      .each((_, element) => {
        const $anchor = $(element);

        const id = this.normalizePageUrl(
          $anchor.attr('href'),
          pageUrl
        );

        if (!id || seen.has(id)) return;

        const $article = $anchor.closest(
          'article[data-testid="video-box"]'
        );

        const $image = $anchor.find('img').first();

        const title = cleanText(
          $article.find('.video-title-text').first().text() ||
          $image.attr('alt') ||
          $anchor.attr('title') ||
          ''
        );

        if (!title) return;

        const sourceSrcsets = $image.closest('picture').find('source[srcset]')
          .toArray()
          .map(source => $(source).attr('srcset'));
        const poster = [
          getLargestSrcsetUrl(
            ...sourceSrcsets,
            $image.attr('data-srcset'),
            $image.attr('srcset')
          ),
          $image.attr('data-src'),
          $image.attr('data-poster'),
          $image.attr('src'),
        ]
          .map((candidate) => safeUrl(candidate, pageUrl))
          .find(Boolean);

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
    } else {
      baseUrl = this.handleSort({ extra });
    }

    const skip = Math.max(0, Math.floor(Number(extra.skip) || 0));
    const metas = await this.collectCatalogWindow({
      skip,
      pageSize: 100,
      sourcePageSize: this.limit,
      fromFirstPage: true,
      fetchPage: async sourcePage => {
        const pageUrl = new URL(baseUrl);
        if (sourcePage > 1) {
          pageUrl.searchParams.set('page', String(sourcePage));
        }

        const html = await this.fetchHtml(pageUrl.href);
        return html ? this.getCatalogMetas(html, pageUrl.href) : [];
      },
    });

    logger.debug(
      {
        provider: this.getName(),
        skip,
        metasSize: metas.length,
      },
      'YouPorn catalog parsed'
    );

    return { metas };
  }


  extractMediaDefinitions(html) {
    return extractJsonArrayAfterProperty(html, 'mediaDefinitions')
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
          !isYoupornHost(parsed.hostname) ||
          parsed.pathname !== `/media/${format}/` ||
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

        if (!isYoupornCdnHost(parsed.hostname)) continue;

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
          'User-Agent': YOUPORN_USER_AGENT,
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
        'YouPorn page did not expose valid media endpoints'
      );

      return { streams: [] };
    }

    const apiResults = {};

    await Promise.all(
      Object.entries(endpoints).map(async ([format, endpoint]) => {
        try {
          apiResults[format] = await this.fetchJson(endpoint, {
            headers: {
              'User-Agent': YOUPORN_USER_AGENT,
              Referer: normalizedId,
              Origin: this.baseUrl,
            },
          });
        } catch (error) {
          logger.debug(
            { format, error: error.message },
            'YouPorn media endpoint request failed'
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
              'User-Agent': YOUPORN_USER_AGENT,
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

          const height = Number(variant.height) || source.height || null;
          const label = height
            ? `${height}p`
            : (variant.name || 'HLS');

          return {
            ...transformed,
            name: `YouPorn · HLS · ${label}`,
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
        name: `YouPorn · MP4${suffix}`,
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
          name: `YouPorn · ${format.toUpperCase()}${suffix}`,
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
      'YouPorn streams extracted'
    );

    return {
      streams: unique.map(({ stream }) => stream),
    };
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
      'YouPorn video'
    ).replace(/\s*[-|]\s*YouPorn\s*$/i, '');

    const playerPoster =
      $('.videoElementPoster[src]').first().attr('src') ||
      $('.mgp_videoPoster picture img[src]').first().attr('src') ||
      $('link[rel="preload"][as="image"][href]').first().attr('href') ||
      getMainRollPoster(html);

    const poster = safeUrl(
      playerPoster || metaMap['og:image'] || metaMap['twitter:image'],
      id
    );

    const description = cleanText(
      metaMap['og:description'] ||
      metaMap.description ||
      ''
    );

    const genres = [...new Set(
      cleanText(metaMap.keywords)
        .split(',')
        .map(cleanText)
        .filter(Boolean)
    )];

    return new meta.MetaResponse(id, Provider.TYPE, title, {
      description,
      poster,
      background: poster,
      posterShape: 'landscape',
      genres,
      videoPageUrl: id,
    });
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

module.exports = YoupornProvider.create;
