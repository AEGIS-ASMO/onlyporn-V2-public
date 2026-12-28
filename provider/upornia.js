'use strict';

const { load } = require('cheerio');
const { getCssBackgroundUrl } = require('../utils/image-source');
const { meta } = require('../model');
const logger = require('../logger');
const Provider = require('./provider');

const UPORNIA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36';

// Exact 65-character alphabet recovered from the current site's Ge() helper.
// The Cyrillic lookalike characters are intentional and must not be normalized.
const URL_ALPHABET =
  'АВСDЕFGHIJKLМNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,~';

const SORTS = {
  Newest: 'latest-updates',
  'Most Popular': 'most-popular',
  'Top Rated': 'top-rated',
  'Most Commented': 'most-commented',
  Longest: 'longest',
};

const GENRES = {
  HD: 'hd',
  'Big Tits': 'big-tits',
  Brunette: 'brunette',
  MILF: 'milf',
  'Big Cock': 'big-dick',
  Blonde: 'blonde',
  'Big Ass': 'big-butt',
  Anal: 'anal',
  Amateur: 'amateur',
  'Double Penetration': 'double-penetration',
  Tattoo: 'tattoos',
  POV: 'pov',
  Stockings: 'stockings',
  Cumshot: 'cumshot',
  Interracial: 'interracial',
  Lesbian: 'lesbian',
};

const cleanText = (value = '') =>
  String(value).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

function isUporniaHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'upornia.com' || host.endsWith('.upornia.com');
}

function safeUrl(value, baseUrl, media = false) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const url = new URL(value.replace(/&amp;/gi, '&'), baseUrl);

    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !isUporniaHost(url.hostname)
    ) return null;

    if (media) {
      const trustedHost =
        url.hostname === 'www.upornia.com' ||
        url.hostname === 'upornia.com';

      if (
        !trustedHost ||
        !/^\/get_file\//i.test(url.pathname) ||
        !/\.mp4\/?$/i.test(url.pathname) ||
        !url.search
      ) return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

// Exact inverse of the site's custom Ge() decoder, including its 65th
// sentinel character and JavaScript unescape() post-processing.
function decodeGe(value) {
  if (typeof value !== 'string' || !value.trim()) return null;

  const encoded = value.replace(/[^АВСЕМA-Za-z0-9.,~]/g, '');
  if (!encoded || encoded.length % 4 !== 0) return null;

  let output = '';
  let offset = 0;

  while (offset < encoded.length) {
    const a = URL_ALPHABET.indexOf(encoded.charAt(offset++));
    const b = URL_ALPHABET.indexOf(encoded.charAt(offset++));
    const c = URL_ALPHABET.indexOf(encoded.charAt(offset++));
    const d = URL_ALPHABET.indexOf(encoded.charAt(offset++));

    if ([a, b, c, d].some(index => index < 0)) return null;

    const first = (a << 2) | (b >> 4);
    const second = ((15 & b) << 4) | (c >> 2);
    const third = ((3 & c) << 6) | d;

    output += String.fromCharCode(first);
    if (c !== 64) output += String.fromCharCode(second);
    if (d !== 64) output += String.fromCharCode(third);
  }

  try {
    return unescape(output);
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

function objectValues(value) {
  return value && typeof value === 'object' ? Object.values(value) : [];
}

class UporniaProvider extends Provider {
  constructor() {
    super('https://www.upornia.com', 'upornia', 36);
  }

  static create() {
    return new UporniaProvider();
  }

  activate(catalogId) {
    if (catalogId === 'upornia' || catalogId?.startsWith('upornia.')) {
      return true;
    }

    try {
      return isUporniaHost(new URL(catalogId).hostname);
    } catch {
      return false;
    }
  }

  requestHeaders(referer, extra = {}) {
    return {
      'User-Agent': UPORNIA_USER_AGENT,
      Accept: 'application/json, text/plain, */*',
      Referer: referer || this.baseUrl + '/',
      Origin: this.baseUrl,
      ...extra,
    };
  }

  fetchJson(url, options = {}) {
    const referer = options.headers?.Referer || this.baseUrl + '/';
    return super.fetchJson(url, {
      ...options,
      headers: this.requestHeaders(referer, options.headers || {}),
    });
  }

  getInitialUrl() {
    return this.baseUrl + '/';
  }

  normalizePageUrl(value, baseUrl = this.baseUrl) {
    if (typeof value !== 'string' || !value.trim()) return null;

    try {
      const parsed = new URL(value, baseUrl);

      if (!['http:', 'https:'].includes(parsed.protocol) ||
          !isUporniaHost(parsed.hostname)) return null;

      const match = parsed.pathname.match(
        /^\/videos\/(\d+)(?:\/([a-z0-9-]+))?\/?$/i
      );
      if (!match) return null;

      const dir = match[2] || '';
      return this.baseUrl + '/videos/' + match[1] + '/' +
        (dir ? dir + '/' : '');
    } catch {
      return null;
    }
  }

  getVideoId(value) {
    const normalized = this.normalizePageUrl(value);
    const match = normalized && normalized.match(/\/videos\/(\d+)\//);
    return match ? match[1] : null;
  }

  getMetadataApiUrl(videoId, lifetime = 86400) {
    if (!/^\d+$/.test(String(videoId))) return null;

    const id = Number(videoId);
    const millionBucket = 1e6 * Math.floor(id / 1e6);
    const thousandBucket = 1e3 * Math.floor(id / 1e3);

    return this.baseUrl + '/api/json/video/' + lifetime + '/' +
      millionBucket + '/' + thousandBucket + '/' + id + '.json';
  }

  getPlayerApiUrl(videoId, lifetime = 86400) {
    if (!/^\d+$/.test(String(videoId))) return null;

    const url = new URL('/api/videofile.php', this.baseUrl);
    url.searchParams.set('video_id', String(videoId));
    url.searchParams.set('lifetime', String(lifetime));
    return url.href;
  }

  getSortToken(value) {
    const requested = cleanText(value).toLowerCase();
    const match = Object.entries(SORTS).find(
      ([label]) => label.toLowerCase() === requested
    );
    return match ? match[1] : SORTS.Newest;
  }

  getGenreDir(value) {
    const requested = cleanText(value);
    const match = Object.entries(GENRES).find(
      ([label]) => label.toLowerCase() === requested.toLowerCase()
    );
    if (match) return match[1];

    const slug = requested.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return /^[a-z0-9-]+$/.test(slug) ? slug : null;
  }

  getCatalogApiUrl({ search = '', genre = '', sort = 'Newest', page = 1 } = {}) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const sortToken = this.getSortToken(sort);

    if (cleanText(search)) {
      const params = '86400/str/relevance/' + this.limit +
        '/search..' + safePage + '.all..';
      return this.baseUrl + '/api/videos2.php?params=' + params +
        '&s=' + encodeURIComponent(cleanText(search));
    }

    const section = genre ? 'categories' : '';
    const objectId = genre ? this.getGenreDir(genre) : '';
    if (genre && !objectId) return null;

    return this.baseUrl + '/api/json/videos2/86400/str/' + sortToken +
      '/' + this.limit + '/' + section + '.' + objectId + '.' +
      safePage + '.all...json';
  }

  async handleCatalog(args = {}) {
    if (args.type !== Provider.TYPE || !this.activate(args.id)) {
      return { metas: [] };
    }

    const extra = args.extra || {};
    const skip = Math.max(0, Math.floor(Number(extra.skip) || 0));
    let totalCount = 0;
    let lastPage = 0;

    const metas = await this.collectCatalogWindow({
      skip,
      pageSize: 100,
      sourcePageSize: this.limit,
      fetchPage: async page => {
        lastPage = page;
        const url = this.getCatalogApiUrl({
          search: extra.search || '',
          genre: extra.genre || '',
          sort: extra.sort || 'Newest',
          page,
        });
        if (!url) return [];

        const payload = await this.fetchJson(url, {
          headers: { Referer: this.baseUrl + '/' },
        });
        totalCount = Number(payload?.total_count) || totalCount;

        const videos = Array.isArray(payload?.videos) ? payload.videos : [];
        return videos.map(video => this.parseCatalogVideo(video)).filter(Boolean);
      },
    });

    logger.debug({
      provider: this.getName(),
      page: lastPage,
      totalCount,
      metasSize: metas.length,
      skip,
      search: Boolean(extra.search),
      genre: extra.genre || undefined,
    }, 'Upornia catalog parsed');

    return { metas };
  }

  parseCatalogVideo(video) {
    if (!video || typeof video !== 'object') return null;

    const videoId = String(video.video_id || '');
    const dir = String(video.dir || '');
    if (!/^\d+$/.test(videoId) || (dir && !/^[a-z0-9-]+$/i.test(dir))) {
      return null;
    }

    const title = cleanText(video.title);
    if (!title) return null;

    const id = this.baseUrl + '/videos/' + videoId + '/' +
      (dir ? dir + '/' : '');
    // The live videos2 listing API exposes its thumbnail under `scr`.
    // Metadata responses may instead expose `thumb` or `thumbsrc`.
    const poster = safeUrl(video.scr || video.thumb || video.thumbsrc || '', this.baseUrl);

    return new meta.MetaPreview(id, Provider.TYPE, title, poster, {
      posterShape: 'landscape',
      videoPageUrl: id,
    });
  }

  parseMetadataVideo(video, fallbackId, pageHtml = '') {
    if (!video || typeof video !== 'object' || !/^\d+$/.test(String(video.video_id || ''))) {
      return {};
    }

    const videoId = String(video.video_id);
    const dir = String(video.dir || '');
    const candidate = this.baseUrl + '/videos/' + videoId + '/' +
      (dir ? dir + '/' : '');
    const id = this.normalizePageUrl(candidate) || fallbackId;
    const title = cleanText(video.title) || 'Upornia video';

    let playerPoster = null;
    if (pageHtml) {
      const $ = load(pageHtml);
      const playerStyle =
        $('.jw-preview').first().attr('style') ||
        $('div.videoplayer').first().attr('style');
      playerPoster = safeUrl(getCssBackgroundUrl(playerStyle) || '', id);
    }

    const poster = playerPoster || safeUrl(video.thumb || video.thumbsrc || '', id);

    const categories = objectValues(video.categories)
      .map(item => cleanText(item?.title)).filter(Boolean);
    const tags = objectValues(video.tags)
      .map(item => cleanText(item?.title)).filter(Boolean);

    return new meta.MetaResponse(id, Provider.TYPE, title, {
      description: cleanText(video.description || ''),
      poster,
      background: poster,
      posterShape: 'landscape',
      genres: [...new Set([...categories, ...tags])],
      videoPageUrl: id,
    });
  }

  async getMetadata({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return {};

    const endpoint = this.getMetadataApiUrl(this.getVideoId(normalizedId));
    if (!endpoint) return {};

    const [payload, pageHtml] = await Promise.all([
      this.fetchJson(endpoint, {
        headers: { Referer: normalizedId },
      }),
      this.fetchHtml(normalizedId).catch(error => {
        logger.debug(
          { provider: this.getName(), error: error.message },
          'Upornia page artwork fetch failed; using API thumbnail'
        );
        return null;
      }),
    ]);

    return this.parseMetadataVideo(
      payload?.data?.video || payload?.video,
      normalizedId,
      pageHtml
    );
  }

  decodeVideoUrl(encoded) {
    return decodeGe(encoded);
  }

  resolveMediaUrl(encoded) {
    const decoded = this.decodeVideoUrl(encoded);
    return decoded ? safeUrl(decoded, this.baseUrl, true) : null;
  }

  parsePlayerSources(payload) {
    if (!Array.isArray(payload)) return [];

    const seen = new Set();
    const results = [];

    for (const item of payload) {
      if (!item || typeof item !== 'object') continue;

      const format = String(item.format || '').trim()
        .replace(/^\./, '').toLowerCase();

      // MP4 is the only player format independently validated so far.
      if (format !== 'mp4') continue;

      const url = this.resolveMediaUrl(item.video_url);
      if (!url || seen.has(url)) continue;
      seen.add(url);

      results.push({
        url,
        format,
        height: parseQuality(item.quality ?? item.resolution ?? item.height),
        isDefault: item.is_default === 1 ||
          item.is_default === true || item.is_default === '1',
      });
    }

    return results.sort((a, b) =>
      (b.height || 0) - (a.height || 0) ||
      Number(b.isDefault) - Number(a.isDefault)
    );
  }

  async processStreams({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return { streams: [] };

    const videoId = this.getVideoId(normalizedId);
    const endpoint = this.getPlayerApiUrl(videoId);
    if (!endpoint) return { streams: [] };

    const payload = await this.fetchJson(endpoint, {
      headers: { Referer: normalizedId },
    });
    const sources = this.parsePlayerSources(payload);

    const streams = sources.map(source => {
      const label = source.height ? ' · ' + source.height + 'p' : '';
      return {
        type: Provider.TYPE,
        url: source.url,
        name: 'Upornia · MP4' + label,
        ...(source.height ? {
          height: source.height,
          resolution: source.height + 'p',
        } : {}),
        behaviorHints: {
          notWebReady: true,
          proxyHeaders: {
            request: {
              'User-Agent': UPORNIA_USER_AGENT,
              Referer: normalizedId,
              Origin: this.baseUrl,
              Accept: '*/*',
            },
          },
        },
      };
    });

    logger.debug({
      provider: this.getName(),
      videoId,
      sources: streams.length,
    }, 'Upornia streams extracted');

    return { streams };
  }
}

module.exports = UporniaProvider.create;
