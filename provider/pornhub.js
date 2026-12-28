const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const PORNHUB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';

const SORT_ROUTES = {
  Newest: 'cm',
  'Most Viewed': 'mv',
  'Top Rated': 'tr',
  Longest: 'lg',
};

const GENRES = {
  "18–25": "37",
  "Amateur": "3",
  "Asian": "1",
  "BBW": "6",
  "Big Dick": "7",
  "Blonde": "9",
  "Bukkake": "14",
  "Celebrity": "12",
  "Compilation": "57",
  "Cuckold": "242",
  "Feet": "93",
  "Fingering": "592",
  "Funny": "32",
  "German": "95",
  "Japanese": "111",
  "Parody": "201",
  "POV": "41",
  "Role Play": "81",
  "Russian": "99",
  "Threesome": "65",
  "Verified Amateurs": "138",
  "60FPS": "105",
  "Anal": "35",
  "Babe": "5",
  "Big Tits": "8",
  "Blowjob": "13",
  "British": "96",
  "Cartoon": "86",
  "Cosplay": "241",
  "Cumshot": "16",
  "Gaming": "881",
  "Hentai": "36",
  "Handjob": "20",
  "Interracial": "25",
  "Korean": "103",
  "Massage": "78",
  "MILF": "29",
  "Old/Young (18+)": "181",
  "Public": "24",
  "Reality": "31",
  "Romantic": "522",
  "School (18+)": "88",
  "Verified Couples": "482",
  "Toys": "23",
  "Squirt": "69",
  "Babysitter (18+)": "89",
  "Big Ass": "4",
  "Brunette": "11",
  "Creampie": "15",
  "Czech": "100",
  "Euro": "55",
  "Double Penetration": "72",
  "Exclusive": "115",
  "French": "94",
  "Gangbang": "80",
  "Hardcore": "21",
  "Italian": "97",
  "Latina": "26",
  "Masturbation": "22",
  "Orgy": "2",
  "Pornstar": "30",
  "Pussy Licking": "131",
  "Red Head": "42",
  "Rough Sex": "67",
  "Step Fantasy": "444",
  "Transgender": "83",
  "Verified Models": "139",
  "Webcam": "61",
  "Casting": "90"
};

const SPECIAL_GENRE_ROUTES = {
  AI: '/video/search?search=ai',
  Deepthroat: '/video/search?search=deepthroat',
  'College (18+)': '/categories/college',
};

const SPECIAL_FEED_ROUTES = {
  Hottest: { path: '/video', sort: 'ht' },
  'Most Viewed': { path: '/video', sort: 'mv' },
  'Top Rated': { path: '/video', sort: 'tr' },
  Longest: { path: '/video', sort: 'lg' },
  Featured: { path: '/video', sort: null },
};

const QUALITY_HEIGHTS = [
  4320, 2160, 1440, 1080, 960, 720, 576, 540, 480, 360, 240, 144,
];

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

function isPornhubHost(hostname) {
  const host = String(hostname || '').toLowerCase();

  return ['pornhub.org', 'pornhub.com'].some(domain =>
    host === domain || host.endsWith('.' + domain)
  );
}

function isPornhubCdnHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'phncdn.com' || host.endsWith('.phncdn.com');
}

function parseQuality(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;

  const alternatives = QUALITY_HEIGHTS.join('|');
  const match = text.match(
    new RegExp('(?:^|[^0-9])(' + alternatives + ')(?:p)?(?:$|[^a-z0-9])', 'i')
  );

  return match ? Number(match[1]) : null;
}

function extractMediaDefinitionArrays(source) {
  if (typeof source !== 'string') return [];

  const propertyPattern = /["']?(mediaDefinitions?)["']?\s*:\s*\[/gi;
  const arrays = [];
  let match;

  while ((match = propertyPattern.exec(source)) !== null) {
    const start = match.index + match[0].lastIndexOf('[');
    let depth = 0;
    let inString = false;
    let escapedCharacter = false;

    for (let index = start; index < source.length; index += 1) {
      const character = source[index];

      if (inString) {
        if (escapedCharacter) {
          escapedCharacter = false;
        } else if (character === '\\') {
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
            if (Array.isArray(parsed)) arrays.push(...parsed);
          } catch {
            // Malformed player configuration is ignored safely.
          }
          break;
        }
      }
    }
  }

  return arrays;
}

function mediaDefinitionQuality(definition, url) {
  return parseQuality(
    definition.quality ??
    definition.resolution ??
    definition.height ??
    url
  );
}

class PornhubProvider extends Provider {
  constructor() {
    super('https://www.pornhub.org', 'pornhub', 36);
  }

  static create() {
    return new PornhubProvider();
  }

  activate(catalogId) {
    if (super.activate(catalogId)) return true;

    try {
      return isPornhubHost(new URL(catalogId).hostname);
    } catch {
      return false;
    }
  }

  requestHeaders(url, extra = {}) {
    return {
      'User-Agent': PORNHUB_USER_AGENT,
      Referer: this.baseUrl + '/',
      Origin: this.baseUrl,
      ...extra,
    };
  }

  fetchHtml(url, options = {}) {
    return super.fetchHtml(url, {
      ...options,
      headers: this.requestHeaders(url, options.headers || {}),
    });
  }

  fetchJson(url, options = {}) {
    return super.fetchJson(url, {
      ...options,
      headers: this.requestHeaders(url, options.headers || {}),
    });
  }

  getInitialUrl() {
    return this.baseUrl + '/video?o=cm';
  }

  normalizePageUrl(value, baseUrl = this.baseUrl) {
    const resolved = safeUrl(value, baseUrl);
    if (!resolved) return null;

    try {
      const parsed = new URL(resolved);
      if (!isPornhubHost(parsed.hostname)) return null;
      if (parsed.pathname !== '/view_video.php') return null;

      const viewkey = parsed.searchParams.get('viewkey') || '';
      if (!/^[a-z0-9_-]{6,80}$/i.test(viewkey)) return null;

      return this.baseUrl + '/view_video.php?viewkey=' +
        encodeURIComponent(viewkey);
    } catch {
      return null;
    }
  }

  handleSearch({ extra = {} } = {}) {
    const query = cleanText(extra.search);
    if (!query) return this.getInitialUrl();

    const url = new URL('/video/search', this.baseUrl);
    url.searchParams.set('search', query);
    return url.href;
  }

  handleGenre({ extra = {} } = {}) {
    const requested = cleanText(extra.genre).toLowerCase();

    const feedEntry = Object.entries(SPECIAL_FEED_ROUTES).find(
      ([name]) => name.toLowerCase() === requested
    );
    if (feedEntry) {
      const url = new URL(feedEntry[1].path, this.baseUrl);
      if (feedEntry[1].sort) url.searchParams.set('o', feedEntry[1].sort);
      return url.href;
    }

    const categoryEntry = Object.entries(GENRES).find(
      ([name]) => name.toLowerCase() === requested
    );
    if (categoryEntry) {
      const url = new URL('/video', this.baseUrl);
      url.searchParams.set('c', categoryEntry[1]);
      url.searchParams.set('o', 'cm');
      return url.href;
    }

    const specialEntry = Object.entries(SPECIAL_GENRE_ROUTES).find(
      ([name]) => name.toLowerCase() === requested
    );
    if (specialEntry) {
      const url = new URL(specialEntry[1], this.baseUrl);
      if (url.pathname.startsWith('/video/search')) {
        // Search pages use Most Recent; the Newest sort is not valid here.
        url.searchParams.set('o', 'mr');
      } else if (
        url.pathname.startsWith('/video/') ||
        url.pathname === '/categories/college'
      ) {
        url.searchParams.set('o', 'cm');
      }
      return url.href;
    }

    return this.getInitialUrl();
  }

  handleSort({ extra = {} } = {}) {
    const requested = cleanText(extra.sort).toLowerCase();
    const entry = Object.entries(SORT_ROUTES).find(
      ([name]) => name.toLowerCase() === requested
    );
    const sort = entry ? entry[1] : SORT_ROUTES.Newest;
    const url = new URL('/video', this.baseUrl);
    url.searchParams.set('o', sort);
    return url.href;
  }

  getListingSelector(pageUrl) {
    try {
      const pathname = new URL(pageUrl, this.baseUrl).pathname;
      return pathname.startsWith('/video/search')
        ? '#videoSearchResult'
        : '#videoCategory';
    } catch {
      return null;
    }
  }

  getCatalogMetas(html, pageUrl = this.getInitialUrl()) {
    if (!html) return [];

    const selector = this.getListingSelector(pageUrl);
    if (!selector) return [];

    const $ = load(html);
    const results = [];
    const seen = new Set();

    $(selector + ' li.pcVideoListItem').each((_, element) => {
      const $card = $(element);
      const $anchor = $card.find(
        'a.linkVideoThumb[href*="view_video.php"]'
      ).first();

      const id = this.normalizePageUrl($anchor.attr('href'), pageUrl);
      if (!id || seen.has(id)) return;

      const $image = $anchor.find('img').first();
      const title = cleanText(
        $anchor.attr('title') ||
        $image.attr('alt') ||
        $card.find('.title').first().text()
      );

      if (!title) return;

      const poster = [
        $image.attr('src'),
        $image.attr('data-image'),
        $anchor.attr('data-image'),
        $image.attr('data-src'),
        $anchor.attr('data-src'),
      ]
        .map(candidate => safeUrl(candidate, pageUrl))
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
      'Pornhub catalog parsed'
    );

    return { metas };
  }

  extractMediaDefinitions(html) {
    const $ = load(html || '');
    const definitions = [];

    $('script').each((_, element) => {
      definitions.push(
        ...extractMediaDefinitionArrays($(element).html() || '')
      );
    });

    return definitions.filter(definition => (
      definition &&
      typeof definition === 'object' &&
      definition.remote !== false &&
      ['hls', 'dash', 'mp4', 'webm'].includes(String(definition.format || '').toLowerCase()) &&
      typeof definition.videoUrl === 'string' &&
      definition.videoUrl.trim()
    ));
  }

  extractMediaSources(html, pageUrl) {
    const sources = {
      hls: [],
      dash: [],
      mp4Endpoints: [],
      mp4: [],
      webm: [],
    };

    const seen = {
      hls: new Set(),
      dash: new Set(),
      mp4Endpoints: new Set(),
      mp4: new Set(),
      webm: new Set(),
    };

    for (const definition of this.extractMediaDefinitions(html)) {
      const format = String(definition.format).toLowerCase();
      const url = safeUrl(definition.videoUrl, pageUrl);
      if (!url) continue;

      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }

      const height = mediaDefinitionQuality(definition, url);

      if (
        format === 'hls' &&
        parsed.protocol === 'https:' &&
        isPornhubCdnHost(parsed.hostname) &&
        /\.m3u8$/i.test(parsed.pathname)
      ) {
        if (!seen.hls.has(parsed.href)) {
          seen.hls.add(parsed.href);
          sources.hls.push({ url: parsed.href, height });
        }
        continue;
      }

      if (
        format === 'dash' &&
        parsed.protocol === 'https:' &&
        isPornhubCdnHost(parsed.hostname) &&
        /\.mpd$/i.test(parsed.pathname)
      ) {
        if (!seen.dash.has(parsed.href)) {
          seen.dash.add(parsed.href);
          sources.dash.push({ url: parsed.href, height });
        }
        continue;
      }

      if (
        format === 'webm' &&
        parsed.protocol === 'https:' &&
        isPornhubCdnHost(parsed.hostname) &&
        /\.webm$/i.test(parsed.pathname)
      ) {
        if (!seen.webm.has(parsed.href)) {
          seen.webm.add(parsed.href);
          sources.webm.push({ url: parsed.href, height });
        }
        continue;
      }

      if (format !== 'mp4') continue;

      if (
        isPornhubHost(parsed.hostname) &&
        parsed.pathname === '/video/get_media' &&
        parsed.search
      ) {
        if (!seen.mp4Endpoints.has(parsed.href)) {
          seen.mp4Endpoints.add(parsed.href);
          sources.mp4Endpoints.push(parsed.href);
        }
        continue;
      }

      if (
        parsed.protocol === 'https:' &&
        isPornhubCdnHost(parsed.hostname) &&
        /\.mp4$/i.test(parsed.pathname) &&
        !seen.mp4.has(parsed.href)
      ) {
        seen.mp4.add(parsed.href);
        sources.mp4.push({ url: parsed.href, height });
      }
    }

    return sources;
  }

  parseApiVariants(payload, format = 'mp4') {
    if (!Array.isArray(payload) || !['hls', 'mp4'].includes(format)) {
      return [];
    }

    const results = [];
    const seen = new Set();

    for (const item of payload) {
      if (!item || typeof item !== 'object' || typeof item.videoUrl !== 'string') {
        continue;
      }

      const url = safeUrl(item.videoUrl, this.baseUrl);
      if (!url) continue;

      try {
        const parsed = new URL(url);

        if (
          parsed.protocol !== 'https:' ||
          !isPornhubCdnHost(parsed.hostname)
        ) {
          continue;
        }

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

        const height = parseQuality(
          item.quality ?? item.resolution ?? item.height ?? parsed.pathname
        );

        results.push({
          url: parsed.href,
          height,
          bandwidth: Number(item.bandwidth) > 0
            ? Number(item.bandwidth)
            : null,
        });
      } catch {
        // Ignore malformed or untrusted media URLs.
      }
    }

    return results.sort((a, b) =>
      (b.height || 0) - (a.height || 0) ||
      (b.bandwidth || 0) - (a.bandwidth || 0)
    );
  }

  async processStreams({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return { streams: [] };

    const streamBehaviorHints = {
      notWebReady: true,
      proxyHeaders: {
        request: {
          'User-Agent': PORNHUB_USER_AGENT,
          Referer: normalizedId,
          Origin: this.baseUrl,
          Accept: '*/*',
        },
      },
    };

    const html = await this.fetchHtml(normalizedId);
    if (!html) return { streams: [] };

    const sources = this.extractMediaSources(html, normalizedId);
    const hlsGroupsPromise = Promise.all(
      sources.hls.map(async source => {
        let playlist = '';

        try {
          playlist = await this.fetchHtml(source.url, {
            headers: {
              Referer: normalizedId,
              Origin: this.baseUrl,
            },
          });
        } catch {
          // Keep the source playlist as a fallback below.
        }

        let variants = [];
        if (playlist.includes('#EXTM3U')) {
          variants = this.parseM3u8(playlist);

          const isMediaPlaylist =
            /^#EXTINF\s*:/m.test(playlist) ||
            /^#EXT-X-TARGETDURATION\s*:/m.test(playlist) ||
            /#EXT-X-MAP:/m.test(playlist);

          if (!variants.length && isMediaPlaylist) {
            variants = [{
              type: Provider.TYPE,
              url: source.url,
              name: 'HLS',
              behaviorHints: { notWebReady: true },
            }];
          }
        }

        if (!variants.length) {
          variants = [{
            type: Provider.TYPE,
            url: source.url,
            name: 'HLS',
            behaviorHints: { notWebReady: true },
          }];
        }

        return variants.map(variant => {
          const transformed = this.transformStream(source.url, {
            ...variant,
            type: Provider.TYPE,
          });
          if (!transformed) return null;

          const height = Number(variant.height) || source.height || null;
          const label = height ? height + 'p' : 'HLS';

          return {
            ...transformed,
            name: 'Pornhub · HLS · ' + label,
            ...(height ? { height, resolution: height + 'p' } : {}),
            behaviorHints: {
              ...(transformed.behaviorHints || {}),
              ...streamBehaviorHints,
            },
          };
        }).filter(Boolean);
      })
    );

    const apiResponses = await Promise.all(
      sources.mp4Endpoints.map(async endpoint => {
        try {
          return await this.fetchJson(endpoint, {
            headers: {
              Referer: normalizedId,
              Origin: this.baseUrl,
            },
          });
        } catch (error) {
          logger.debug(
            { host: (() => {
              try { return new URL(endpoint).hostname; } catch { return ''; }
            })(), error: error.message },
            'Pornhub media API request failed'
          );
          return null;
        }
      })
    );

    const mp4Variants = [
      ...sources.mp4,
      ...apiResponses.flatMap(payload => this.parseApiVariants(payload, 'mp4')),
    ];
    const hlsGroups = await hlsGroupsPromise;

    const collected = hlsGroups.flat().map(stream => ({
      stream,
      format: 'hls',
    }));

    for (const source of mp4Variants) {
      const height = source.height || null;
      const suffix = height ? ' · ' + height + 'p' : '';

      const stream = this.transformStream(normalizedId, {
        type: Provider.TYPE,
        url: source.url,
        name: 'Pornhub · MP4' + suffix,
        ...(height ? { height, resolution: height + 'p' } : {}),
        behaviorHints: streamBehaviorHints,
      });

      if (stream) collected.push({ stream, format: 'mp4' });
    }

    for (const [format, variants] of [
      ['dash', sources.dash],
      ['webm', sources.webm],
    ]) {
      for (const source of variants) {
        const height = source.height || null;
        const suffix = height ? ' · ' + height + 'p' : '';
        const stream = this.transformStream(normalizedId, {
          type: Provider.TYPE,
          url: source.url,
          name: 'Pornhub · ' + format.toUpperCase() + suffix,
          ...(height ? { height, resolution: height + 'p' } : {}),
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

    unique.sort((a, b) => (
      (b.stream.height || 0) - (a.stream.height || 0) ||
      ({ hls: 0, dash: 1, mp4: 2, webm: 3 }[a.format] - { hls: 0, dash: 1, mp4: 2, webm: 3 }[b.format])
    ));

    logger.debug(
      {
        id: normalizedId,
        hlsSources: sources.hls.length,
        dashSources: sources.dash.length,
        mp4Endpoints: sources.mp4Endpoints.length,
        mp4Sources: mp4Variants.length,
        webmSources: sources.webm.length,
        playableStreams: unique.length,
      },
      'Pornhub streams extracted'
    );

    return { streams: unique.map(({ stream }) => stream) };
  }

  parseVideoPage({ id, html }) {
    if (!html) return {};

    const $ = load(html);
    const metaMap = {};

    $('meta').each((_, element) => {
      const key = $(element).attr('property') || $(element).attr('name');
      const value = $(element).attr('content');
      if (key && value) metaMap[key.toLowerCase()] = value;
    });

    const title = cleanText(
      metaMap['og:title'] ||
      $('h1').first().text() ||
      $('title').first().text() ||
      'Pornhub video'
    ).replace(/\s*[-|]\s*Pornhub(?:\.com)?\s*$/i, '');

    const playerPoster = $(
      '.mgp_videoWrapper .mgp_videoPoster picture img[src]'
    ).first().attr('src');
    const poster = safeUrl(
      playerPoster || metaMap['og:image'] || metaMap['twitter:image'],
      id
    );
    const description = cleanText(
      metaMap['og:description'] || metaMap.description || ''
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

    return this.parseVideoPage({ id: normalizedId, html });
  }
}

module.exports = PornhubProvider.create;
