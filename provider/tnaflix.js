const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const CATEGORY_SLUGS = {
  'amateur porn': 'amateur-porn',
  'anal & ass fucking': 'anal-porn',
  'asian girls fucking': 'asian-porn',
  'blowjobs & oral sex': 'blowjob-videos',
  'hd porn': 'hd-videos',
  'homemade porn': 'homemade-porn',
  'creampie sex': 'creampie-videos',
  'interracial porn': 'interracial-porn',
  'japanese porn': 'japanese-porn',
  'milf': 'milf-porn',
  'pov sex videos': 'pov-porn',
};

const CATEGORY_OPTIONS = Object.keys(CATEGORY_SLUGS).map((value) =>
  value.split(' ').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
);

const DEFAULT_GENRES = [
  'Featured',
  'Most Recent',
  'Top Rated',
  ...CATEGORY_OPTIONS,
  ...CATEGORY_OPTIONS.flatMap((category) => [
    `${category} (Most Recent)`,
    `${category} (Top Rated)`,
  ]),
];

const cleanText = (value = '') => String(value)
  .replace(/\u00a0/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function decodeEscapedUrl(value = '') {
  return String(value)
    .replace(/\\\//g, '/')
    .replace(/\\u002f/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .trim();
}

function parseHeight(...values) {
  const supportedHeights =
    '4320|2160|1440|1080|960|720|576|540|480|360|240|144';

  for (const value of values) {
    if (value == null) continue;

    const text = String(value).trim();

    if (!text) continue;

    if (/\b8k\b/i.test(text)) return 4320;
    if (/\b4k\b/i.test(text)) return 2160;

    // Accept explicit dimensions such as 1920x1080.
    const dimension = text.match(
      /\b\d{3,4}\s*[x×]\s*(\d{3,4})\b/i
    );

    if (dimension) {
      return Number(dimension[1]);
    }

    // Accept a bare numeric height only when the whole value is numeric.
    // This supports actual HTML height attributes without parsing URL hashes.
    if (new RegExp(`^(${supportedHeights})$`).test(text)) {
      return Number(text);
    }

    // Require an explicit "p" suffix for resolutions embedded in filenames,
    // URLs and quality labels.
    const match = text.match(
      /(?:^|[\s._-])(4320|2160|1440|1080|960|720|576|540|480|360|240|144)p(?:$|[\s._-])/i
    );

    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

function inferFormat(url, mimeType = '') {
  const type = String(mimeType).toLowerCase();
  let pathname = '';

  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    return null;
  }

  if (pathname.endsWith('.m3u8') || type.includes('mpegurl') || type.includes('m3u8')) {
    return 'hls';
  }

  if (pathname.endsWith('.mpd') || type.includes('dash+xml')) {
    return 'dash';
  }

  if (pathname.endsWith('.mp4') || type.includes('video/mp4')) {
    return 'mp4';
  }

  if (pathname.endsWith('.webm') || type.includes('video/webm')) {
    return 'webm';
  }

  return null;
}

function cleanMediaUrl(value, baseUrl) {
  if (typeof value !== 'string' || !value.trim()) return null;

  const normalized = decodeEscapedUrl(value);

  try {
    const parsed = new URL(normalized, baseUrl);

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }

    return parsed.href;
  } catch {
    return null;
  }
}

function readJsonLd($) {
  const results = [];

  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).contents().text();
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw);
      const visit = (value, depth = 0) => {
        if (!value || typeof value !== 'object' || depth > 5) return;
        if (Array.isArray(value)) {
          value.forEach((item) => visit(item, depth + 1));
          return;
        }
        results.push(value);
        if (value['@graph']) visit(value['@graph'], depth + 1);
      };
      visit(parsed);
    } catch {
      // JSON-LD is optional; continue with page metadata and player markup.
    }
  });

  return results;
}

class TnaflixProvider extends Provider {
  constructor() {
    super('https://www.tnaflix.com', 'tnaflix', 48);
    this.searchFormCache = null;
    this.searchFormCacheExpiresAt = 0;
    this.searchFormPending = null;
  }

  static create() {
    return new TnaflixProvider();
  }

  getInitialUrl() {
    return `${this.baseUrl}/`;
  }

  normalizePageUrl(value, baseUrl = this.baseUrl) {
    const url = cleanMediaUrl(value, baseUrl);
    if (!url) return null;

    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'tnaflix.com' && !host.endsWith('.tnaflix.com')) {
        return null;
      }
      return parsed.href;
    } catch {
      return null;
    }
  }

  async discoverSearchForm() {
    const now = Date.now();

    if (now < this.searchFormCacheExpiresAt) {
      return this.searchFormCache;
    }

    if (this.searchFormPending) {
      return this.searchFormPending;
    }

    const pending = (async () => {
      const homepage = await this.fetchHtml(this.getInitialUrl());
      if (!homepage) return null;

      const $ = load(homepage);
      const $input = $('input').filter((_, element) => {
        const $element = $(element);
        const descriptor = [
          $element.attr('type'),
          $element.attr('name'),
          $element.attr('id'),
          $element.attr('placeholder'),
          $element.attr('aria-label'),
        ].join(' ');
        return /search/i.test(descriptor);
      }).first();

      const $form = $input.closest('form');
      const method = ($form.attr('method') || 'get').toLowerCase();
      const fieldName = $input.attr('name');

      if (!$input.length || !$form.length || method !== 'get' || !fieldName) {
        return null;
      }

      const action = $form.attr('action') || '/';
      try {
        const url = new URL(action, this.baseUrl);
        if (!this.normalizePageUrl(url.href)) return null;
        return { action: url.href, fieldName };
      } catch {
        return null;
      }
    })();

    this.searchFormPending = pending;

    try {
      const form = await pending;
      this.searchFormCache = form;
      this.searchFormCacheExpiresAt = Date.now() + (form ? 5 * 60 * 1000 : 30 * 1000);
      return form;
    } finally {
      if (this.searchFormPending === pending) {
        this.searchFormPending = null;
      }
    }
  }

  async handleSearch(keyword) {
    const query = cleanText(keyword);
    if (!query) return this.getInitialUrl();

    // Discover the site's GET search form once, then reuse its descriptor.
    const form = await this.discoverSearchForm();
    if (form) {
      const url = new URL(form.action, this.baseUrl);
      url.searchParams.set(form.fieldName, query);
      return url.href;
    }

    // Legacy public search route remains the fallback.
    const url = new URL('/search.php', this.baseUrl);
    url.searchParams.set('what', query);
    url.searchParams.set('category', '');
    url.searchParams.set('sb', 'relevance');
    url.searchParams.set('su', 'anytime');
    url.searchParams.set('sd', 'all');
    url.searchParams.set('dir', 'desc');
    return url.href;
  }
  handleGenre({ extra = {} } = {}) {
    const raw = cleanText(extra.genre);
    if (!raw || raw.toLowerCase() === 'featured') return this.getInitialUrl();

    const sortMatch = raw.match(/^(.*?)\s*\((most recent|top rated)\)$/i);
    const categoryName = cleanText(sortMatch ? sortMatch[1] : raw).toLowerCase();
    const sort = sortMatch ? sortMatch[2].toLowerCase().replace(/\s+/g, '-') : '';

    if (categoryName === 'most recent') return `${this.baseUrl}/new`;
    if (categoryName === 'top rated') return `${this.baseUrl}/toprated`;

    const categorySlug = CATEGORY_SLUGS[categoryName];
    if (!categorySlug) {
      logger.debug({ provider: this.getName(), genre: raw }, 'Unknown TNAFlix category');
      return this.getInitialUrl();
    }

    return `${this.baseUrl}/${categorySlug}${sort ? `/${sort}` : ''}`;
  }

  handlePagination(url, { extra = {} } = {}) {
    const skip = Math.max(0, Number(extra.skip) || 0);
    const page = Math.floor(skip / this.limit) + 1;
    if (page <= 1) return url;

    try {
      const parsed = new URL(url);

      // The older search endpoint uses a query-string page parameter.
      if (parsed.pathname.endsWith('/search.php')) {
        parsed.searchParams.set('page', String(page));
        return parsed.href;
      }

      const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/\d+$/, '');
      parsed.pathname = `${cleanPath}/${page}`;
      return parsed.href;
    } catch {
      return url;
    }
  }

  async handleCatalog(args = {}) {
    if (args.type !== Provider.TYPE || !this.activate(args.id)) {
      return { metas: [] };
    }

    const extra = args.extra || {};
    let url = this.getInitialUrl(args.id);

    if (extra.search) {
      url = await this.handleSearch(extra.search);
    } else if (extra.genre) {
      url = this.handleGenre({ ...args, extra });
    }

    const skip = Math.max(0, Math.floor(Number(extra.skip) || 0));
    const metas = await this.collectCatalogWindow({
      skip,
      pageSize: 100,
      sourcePageSize: this.limit,
      fetchPage: async sourcePage => {
        const pageUrl = sourcePage > 1
          ? this.handlePagination(url, {
            ...args,
            extra: {
              ...extra,
              skip: (sourcePage - 1) * this.limit,
            },
          })
          : url;

        const html = await this.fetchHtml(pageUrl);
        return html ? this.getCatalogMetas(html, pageUrl) : [];
      },
    });

    logger.debug(
      { provider: this.getName(), metasSize: metas.length, skip },
      'catalog parsed'
    );

    return { metas };
  }

  getCatalogMetas(html, pageUrl = this.getInitialUrl()) {
    if (!html) return [];

    const $ = load(html);
    const results = [];
    const seen = new Set();

    $('a[href*="/video"]').each((_, element) => {
      const $anchor = $(element);
      const id = this.normalizePageUrl($anchor.attr('href'), pageUrl);
      if (!id || !/\/video\d+\/?(?:[?#].*)?$/i.test(new URL(id).pathname)) return;
      if (seen.has(id)) return;

      let $card = $anchor;
      let $image = $card.find('img').first();
      for (let depth = 0; !$image.length && depth < 5; depth += 1) {
        $card = $card.parent();
        if (!$card.length) break;
        $image = $card.find('img').first();
      }

      const imageCandidates = [
        $image.attr('data-original'),
        $image.attr('data-src'),
        $image.attr('data-lazy-src'),
        $image.attr('data-thumb'),
        $image.attr('srcset')?.split(',')[0]?.trim().split(/\s+/)[0],
        $image.attr('src'),
      ];
      const poster = imageCandidates
        .map((candidate) => cleanMediaUrl(candidate, pageUrl))
        .find(Boolean);

      let title = cleanText(
        $anchor.attr('title') ||
        $anchor.attr('data-title') ||
        $image.attr('alt') ||
        $image.attr('title') ||
        $anchor.text()
      );

      if (!title) {
        const siblingTitle = $card.find('a[href*="/video"]').toArray()
          .map((candidate) => cleanText($(candidate).attr('title') || $(candidate).text()))
          .find(Boolean);
        const slug = new URL(id).pathname.split('/').slice(-2, -1)[0] || 'TNAFlix video';
        let decodedSlug = slug;
        try {
          decodedSlug = decodeURIComponent(slug);
        } catch {
          // Keep the original slug when the page contains malformed escaping.
        }
        title = siblingTitle || decodedSlug.replace(/[-_]+/g, ' ');
      }

      seen.add(id);
      results.push(new meta.MetaPreview(
        id,
        Provider.TYPE,
        title,
        poster,
        {
          posterShape: 'landscape',
          videoPageUrl: id,
        }
      ));
    });

    return results;
  }

  collectMediaSources(html, pageUrl) {
    if (!html) return [];

    const $ = load(html);
    const sources = [];
    const seen = new Set();

    const add = (rawUrl, attributes = {}) => {
      const url = cleanMediaUrl(rawUrl, pageUrl);
      if (!url || seen.has(url)) return;

      const mimeType = attributes.type || attributes.mimeType || '';
      const format = inferFormat(url, mimeType);
      if (!format) return;

      const quality = cleanText(
        attributes.label ||
        attributes['data-quality'] ||
        attributes.quality ||
        attributes.resolution ||
        attributes.res ||
        ''
      );
      const mimeCodec = String(mimeType).match(/codecs\s*=\s*["']?([^;"']+)/i)?.[1];
      const height = parseHeight(
        quality,
        attributes['data-height'],
        attributes.height,
        url
      );

      sources.push({
        url,
        format,
        ...(quality ? { quality } : {}),
        ...(height ? { height } : {}),
        ...(attributes.codecs || attributes['data-codec'] || mimeCodec
          ? { codecs: attributes.codecs || attributes['data-codec'] || mimeCodec }
          : {}),
      });
      seen.add(url);
    };

    // Schema.org VideoObject can publish a real contentUrl independently
    // of the HTML5 player markup. Do not use embedUrl: that is usually a page.
    for (const item of readJsonLd($)) {
      const candidates = [
        { url: item.contentUrl, type: item.encodingFormat },
        { url: item.contentURL, type: item.encodingFormat },
      ];

      if (Array.isArray(item.encoding)) {
        for (const encoding of item.encoding) {
          if (encoding && typeof encoding === 'object') {
            candidates.push({
              url: encoding.contentUrl || encoding.contentURL,
              type: encoding.encodingFormat || encoding.fileFormat,
              label: encoding.name,
              height: encoding.height,
              codecs: encoding.codecs,
            });
          }
        }
      }

      candidates.forEach((candidate) => {
        if (candidate.url) add(candidate.url, candidate);
      });
    }

    $('video, source').each((_, element) => {
      const attributes = element.attribs || {};
      const candidates = [
        attributes.src,
        attributes['data-src'],
        attributes['data-url'],
        attributes['data-file'],
        attributes['data-video'],
        attributes['data-video-url'],
        attributes['data-hls'],
        attributes['data-mp4'],
      ];

      candidates.filter(Boolean).forEach((candidate) => add(candidate, attributes));
    });

    const openGraphVideoType = $('meta[property="og:video:type"]')
      .attr('content') || '';
    $('meta[property="og:video"], meta[property="og:video:url"], meta[name="twitter:player:stream"]').each((_, element) => {
      add($(element).attr('content'), { type: openGraphVideoType });
    });

   // Player configuration can expose additional sources in inline JSON/JS.
// Only retain URLs attributable to the video currently being processed.
const pageVideoId = String(pageUrl)
  .match(/\/video(\d+)(?:[/?#]|$)/i)?.[1];

const decodedHtml = decodeEscapedUrl(html);

const mediaUrlPattern =
  /(?:https?:)?\/\/[^\s"'<>\\]+?\.(?:m3u8|mpd|mp4|webm)(?:\?[^\s"'<>\\]*)?/gi;

for (const match of decodedHtml.matchAll(mediaUrlPattern)) {
  const candidateUrl = cleanMediaUrl(match[0], pageUrl);
  if (!candidateUrl) continue;

  let parsedUrl;

  try {
    parsedUrl = new URL(candidateUrl);
  } catch {
    continue;
  }

  const pathSegments = parsedUrl.pathname
    .split('/')
    .filter(Boolean);
    // TNAFlix stores recommended-video previews under this dedicated path.
// These are trailer assets, not alternative renditions of the selected video.
if (
  pathSegments.some(segment => segment.toLowerCase() === 'trailer')
) {
  continue;
}

  const belongsToCurrentVideo =
    Boolean(pageVideoId) && pathSegments.includes(pageVideoId);

  const numericVideoIds = pathSegments.filter(segment =>
    /^\d{6,12}$/.test(segment)
  );

  // Ignore media paths belonging to a different video.
  if (
    pageVideoId &&
    numericVideoIds.length &&
    !belongsToCurrentVideo
  ) {
    continue;
  }

  // Trailer files from recommended videos aren't playback alternatives.
  if (
    pathSegments.at(-1)?.toLowerCase() === 'trailer.mp4' &&
    !belongsToCurrentVideo
  ) {
    continue;
  }

  add(candidateUrl);
}

    return sources.sort((a, b) => (b.height || 0) - (a.height || 0));
  }

  parseVideoPage({ id, html }) {
    if (!html) return {};

    const $ = load(html);
    const jsonLd = readJsonLd($);
    const videoJson = jsonLd.find((item) => {
      const type = item['@type'];
      return type === 'VideoObject' || (Array.isArray(type) && type.includes('VideoObject'));
    }) || {};

    const metaMap = {};
    $('meta').each((_, element) => {
      const key = $(element).attr('property') || $(element).attr('name');
      const value = $(element).attr('content');
      if (key && value) metaMap[key.toLowerCase()] = value;
    });

    const title = cleanText(
      metaMap['og:title'] ||
      videoJson.name ||
      $('h1').first().text() ||
      $('title').first().text() ||
      'TNAFlix video'
    ).replace(/\s*[-|]\s*TNAFlix(?:\.com)?\s*$/i, '');

    const posterCandidate =
      metaMap['og:image'] ||
      metaMap['twitter:image'] ||
      (Array.isArray(videoJson.thumbnailUrl)
        ? videoJson.thumbnailUrl[0]
        : videoJson.thumbnailUrl) ||
      $('video[poster]').first().attr('poster') ||
      $('meta[itemprop="thumbnailUrl"]').attr('content');
    const poster = cleanMediaUrl(posterCandidate, id);

    const description = cleanText(
      metaMap['og:description'] ||
      metaMap.description ||
      videoJson.description ||
      $('[itemprop="description"]').first().text() ||
      $('.video-description, .description').first().text()
    );

    const keywords = (metaMap.keywords || '')
  .split(',')
  .map(cleanText)
  .filter(Boolean);

const tagLinks = [];

// Only extract links from the video's own tag container.
// Never collect the global navigation or category sidebar.
$('.video-tags a').each((_, element) => {
  const $link = $(element);
  const label = cleanText($link.text());
  const href = $link.attr('href');
  const url = href ? cleanMediaUrl(href, id) : null;

  if (
    !label ||
    !url ||
    label.length > 40 ||
    /^(1080p|720p|480p|360p|240p|144p|4k|hd)$/i.test(label)
  ) {
    return;
  }

  if (
    tagLinks.some(
      item => item.name.toLowerCase() === label.toLowerCase()
    )
  ) {
    return;
  }

  tagLinks.push(new meta.MetaLink(label, 'Genre', url));
});

// Deduplicate keywords and actual video tags case-insensitively.
const genreMap = new Map();

for (const value of [...keywords, ...tagLinks.map(item => item.name)]) {
  const normalized = cleanText(value);
  const key = normalized.toLowerCase();

  if (
    !normalized ||
    normalized.length > 40 ||
    /^(1080p|720p|480p|360p|240p|144p|4k|hd)$/i.test(normalized)
  ) {
    continue;
  }

  if (!genreMap.has(key)) {
    genreMap.set(key, normalized);
  }
}

const genres = [...genreMap.values()];

    const sources = this.collectMediaSources(html, id);
    const videoId = id.match(/\/video(\d+)\/?(?:[?#].*)?$/i)?.[1] || null;

    return new meta.MetaResponse(id, Provider.TYPE, title, {
      description,
      poster,
      background: poster,
      posterShape: 'landscape',
      genres,
      links: tagLinks,
      videoPageUrl: sources[0]?.url || id,
      extra: {
        ...(videoId ? { videoId } : {}),
        sourceCount: sources.length,
        sourceFormats: [...new Set(sources.map((source) => source.format))],
      },
    });
  }

  async getMetadata({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return {};

    const html = await this.fetchHtml(normalizedId);
    const result = this.parseVideoPage({ id: normalizedId, html });

    if (!result?.name) return {};
    return result;
  }

  async processStreams({ id }) {
    const normalizedId = this.normalizePageUrl(id);
    if (!normalizedId) return { streams: [] };

    const html = await this.fetchHtml(normalizedId);
    if (!html) return { streams: [] };

    const sources = this.collectMediaSources(html, normalizedId);
    if (!sources.length) {
      logger.warn({ id: normalizedId }, 'TNAFlix page did not expose a public media URL');
      return { streams: [] };
    }

    const streamGroups = await Promise.all(sources.map(async (source) => {
      if (source.format === 'hls') {
        let hlsStreams = [];

        try {
          const result = await this.getStreams({ videoPageUrl: source.url });
          hlsStreams = result?.streams || [];
        } catch (error) {
          logger.debug(
            { host: new URL(source.url).hostname, error: error.message },
            'TNAFlix HLS extraction failed'
          );
        }

        if (!hlsStreams.length) {
          const fallback = this.transformStream(normalizedId, {
            type: Provider.TYPE,
            url: source.url,
            name: source.quality || (source.height ? source.height + 'p' : 'HLS'),
            ...(source.height ? { height: source.height, resolution: source.height + 'p' } : {}),
            ...(source.codecs ? { codecs: source.codecs } : {}),
            behaviorHints: { notWebReady: true },
          });
          return fallback ? [fallback] : [];
        }

        return hlsStreams.map(stream => {
          const height = stream.height || source.height;
          const label = stream.height
            ? stream.name
            : (source.quality || (height ? height + 'p' : stream.name || 'HLS'));

          return {
            ...stream,
            name: 'TNAFlix · ' + label,
            ...(height ? { height, resolution: height + 'p' } : {}),
            ...(source.codecs && !stream.codecs ? { codecs: source.codecs } : {}),
          };
        });
      }

      const quality = source.height ? `${source.height}p` : source.quality;
      const suffix = quality ? ` · ${quality}` : '';
      const stream = this.transformStream(normalizedId, {
        type: Provider.TYPE,
        url: source.url,
        name: source.format === 'dash'
          ? `TNAFlix · DASH${suffix}`
          : source.format === 'webm'
            ? `TNAFlix · WEBM${suffix}`
            : `TNAFlix · MP4${suffix}`,
        ...(source.height ? { height: source.height, resolution: `${source.height}p` } : {}),
        ...(source.codecs ? { codecs: source.codecs } : {}),
        ...(source.format === 'dash' || source.format === 'webm'
          ? { behaviorHints: { notWebReady: true } }
          : {}),
      });

      return stream ? [stream] : [];
    }));

    const streams = [];
    const seen = new Set();
    for (const stream of streamGroups.flat()) {
      if (!stream?.url || seen.has(stream.url)) continue;
      seen.add(stream.url);
      streams.push(stream);
    }

    streams.sort((a, b) => {
      const heightDifference = (b.height || parseHeight(b.name) || 0) -
        (a.height || parseHeight(a.name) || 0);
      if (heightDifference) return heightDifference;

      const getFormat = stream => (
        /DASH/i.test(stream.name) ? 'dash' :
        /WEBM/i.test(stream.name) ? 'webm' :
        /MP4/i.test(stream.name) ? 'mp4' :
        'hls'
      );
      const formatRank = { hls: 0, dash: 1, mp4: 2, webm: 3 };
      return formatRank[getFormat(a)] - formatRank[getFormat(b)];
    });

    return { streams };
  }
}

TnaflixProvider.CATEGORY_SLUGS = CATEGORY_SLUGS;
TnaflixProvider.CATEGORY_OPTIONS = CATEGORY_OPTIONS;
TnaflixProvider.GENRE_OPTIONS = DEFAULT_GENRES;

module.exports = TnaflixProvider.create;
