const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

const genrePathMappings = {
  '4k porn': '4k-porn',
  'hd 1080p': 'hd-sex',
  '60fps': '60fps',
  'anal': 'anal',
  'pov': 'pov',
  'blowjob': 'blowjob',
  'stepsister': 'stepsister',
  'japanese': 'japanese',
  'asian porn': 'asian',
  'big tits': 'big-tits',
  'stepmom': 'stepmom',
  'family': 'family',
  'creampie': 'creampie',
  'hq porn': 'hq-porn',
};

const sortByMappings = {
  'Most Recent': '',
  'Weekly Top': 'SORT-top-weekly',
  'Monthly Top': 'SORT-top-monthly',
  'Most Viewed': 'SORT-most-viewed',
  'Top Rated': 'SORT-top-rated',
  'Longest': 'SORT-longest',
};

const cleanText = (value) =>
  (value || '')
    .replace(/\s+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();


const cleanUrl = (url, baseUrl = 'https://www.eporner.com') => {
  if (!url || typeof url !== 'string') return null;

  const normalized = url
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/\\u0026/g, '&')
    .trim();

  try {
    const parsed = new URL(normalized, baseUrl);

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }

    return parsed.href;
  } catch {
    return null;
  }
};


function getCodecLabel(codecs = '') {
  const value = codecs.toLowerCase();

  if (value.includes('av01')) return 'AV1';
  if (value.includes('hev1') || value.includes('hvc1')) return 'H.265';
  if (value.includes('avc1') || value.includes('avc3')) return 'H.264';
  if (value.includes('vp09')) return 'VP9';

  return null;
}

function getResolutionLabel(source, fallback = '') {
  const height = Number(source?.height);

  if (Number.isFinite(height) && height > 0) {
    return `${height}p`;
  }

  const value =
    source?.resolution ||
    source?.labelShort ||
    source?.label ||
    fallback;

  const match = String(value || '').match(/\d{3,5}p/i);

  return match ? match[0].toLowerCase() : null;
}



class EpornerProvider extends Provider {
  constructor() {
    super('https://www.eporner.com', 'eporner', 60);
  }

  static create() {
    return new EpornerProvider();
  }

  /*
   * CATALOG
   */

  getInitialUrl() {
    return `${this.baseUrl}/cat/all/`;
  }

  handleSearch({ extra: { search: keyword } }) {
    return `${this.baseUrl}/search/${encodeURIComponent(keyword)}/`;
  }

  /*
   * GENRE
   *
   * Example:
   * 4k Porn (Most Recent)
   * -> /cat/4k-porn/
   *
   * 4k Porn (Top Rated)
   * -> /cat/4k-porn/SORT-top-rated/
   */

  handleGenre({ extra = {} }) {
    const raw = cleanText(extra.genre);

    if (!raw) {
      return `${this.baseUrl}/cat/all/`;
    }

    let genreName = raw;
    let sortName = 'Most Recent';

    const match = raw.match(/^(.*?)\s*\((.*?)\)\s*$/);

    if (match) {
      genreName = cleanText(match[1]);
      sortName = cleanText(match[2]);
    }

    const category = genrePathMappings[genreName.toLowerCase()];

    if (!category) {
      logger.warn(
        { genre: raw },
        'Eporner unknown genre'
      );

      return `${this.baseUrl}/cat/all/`;
    }

    const sort = sortByMappings[sortName] ?? '';

    return sort
      ? `${this.baseUrl}/cat/${category}/${sort}/`
      : `${this.baseUrl}/cat/${category}/`;
  }

  /*
   * PAGINATION
   */

  handlePagination(url, { extra: { skip } }) {
    const page = this.page(skip);

    if (!page || page === '1') {
      return '';
    }

    const clean = url.replace(/\/+$/, '');

    // Replace an existing page number.
    if (/\/\d+$/.test(clean)) {
      return `${clean.replace(/\/\d+$/, '')}/${page}/`;
    }

    return `${clean}/${page}/`;
  }

  /*
   * CATALOG METADATA
   *
   * Eporner's normal catalog structure:
   *
   * div.mb
   *   -> .mbimg
   *   -> .mbcontent
   *   -> a
   *   -> img
   */

  getCatalogMetas(html) {
    if (!html) {
      return [];
    }

    const $ = load(html);
    const metadataList = [];

    $('div.mb').each((_, element) => {
      const $mb = $(element);
      const $a = $mb.find('.mbimg .mbcontent > a').first();
      const $img = $a.find('img').first();

      const videoPageUrl = $a.attr('href');

      if (!videoPageUrl) {
        return;
      }

      const poster = cleanUrl(
        $img.attr('data-src') || $img.attr('src'),
        this.baseUrl
      );

      const title = cleanText(
        $img.attr('alt') ||
        $a.attr('title') ||
        $a.text()
      );

      metadataList.push(
        new meta.MetaPreview(
          cleanUrl(videoPageUrl, this.baseUrl),
          Provider.TYPE,
          title || 'Eporner Video',
          poster,
          {
            videoPageUrl: cleanUrl(videoPageUrl, this.baseUrl),
            posterShape: 'landscape',
          }
        )
      );
    });

    logger.debug(
      { metasSize: metadataList.length },
      'Eporner catalog parsed'
    );

    return metadataList;
  }

  /*
   * VIDEO METADATA
   */

  async getMetadata({ id }) {
    const html = await this.fetchHtml(id);

    if (!html) {
      return {};
    }

    return this.parseVideoPage({ id, html });
  }

  parseVideoPage({ id, html }) {
    if (!html) {
      return {};
    }

    const $ = load(html);
    const metaMap = {};

    $('meta').each((_, element) => {
      const name =
        $(element).attr('name') ||
        $(element).attr('property');

      const content = $(element).attr('content');

      if (name && content) {
        metaMap[name] = content;
      }
    });

    const title = cleanText(
      metaMap['og:title'] ||
      $('title').text() ||
      'Eporner Video'
    );

    const poster = cleanUrl(
      metaMap['og:image'],
      this.baseUrl
    );

    const hashMatch = html.match(
      /EP\.video\.player\.hash\s*=\s*['"]([^'"]+)['"]/i
    );

    const videoIdMatch = html.match(
      /EP\.video\.player\.vid\s*=\s*['"]([^'"]+)['"]/i
    );

    const videoId =
      videoIdMatch?.[1] ||
      id.match(/\/video-([^/]+)\//i)?.[1] ||
      null;

    const hash = hashMatch?.[1] || null;

    const keywords =
      metaMap['keywords'] ||
      metaMap['video:tag'] ||
      '';

    const genres = keywords
      .split(',')
      .map(cleanText)
      .filter(Boolean);

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      title,
      {
        description: cleanText(
          metaMap['og:description'] ||
          metaMap['description'] ||
          ''
        ),

        poster,
        background: poster,
        posterShape: 'landscape',

        genres,
        links: [],

        extra: {
          hash,
          videoId,
        },
      }
    );
  }

  /*
   * HASH
   */

  hash(value) {
  if (typeof value !== 'string' || value.length < 32) {
    return '';
  }

  const hashValue = value.substring(0, 32);

  if (!/^[a-f0-9]{32}$/i.test(hashValue)) {
    return '';
  }

  return (
    parseInt(hashValue.substring(0, 8), 16).toString(36) +
    parseInt(hashValue.substring(8, 16), 16).toString(36) +
    parseInt(hashValue.substring(16, 24), 16).toString(36) +
    parseInt(hashValue.substring(24, 32), 16).toString(36)
  );
}

  /*
   * STREAMS
   */



async processStreams({ id }) {
  const html = await this.fetchHtml(id);

  if (!html) {
    return { streams: [] };
  }

  // Start direct page HLS extraction immediately.
  const hlsMatch = html.match(
    /https?:\/\/[^"'\\\s<>]+\.m3u8(?:\?[^"'\\\s<>]*)?/i
  );

  const pageHlsPromise = (async () => {
    if (!hlsMatch?.[0]) {
      return [];
    }

    const url = cleanUrl(hlsMatch[0], this.baseUrl);

    if (!url) {
      return [];
    }

    try {
      const result = await this.getStreams({
        videoPageUrl: url,
      });

      return result?.streams || [];
    } catch (error) {
      logger.warn(
        { id, error: error.message },
        'Eporner page HLS extraction failed'
      );

      return [];
    }
  })();

  // Parse API credentials while page HLS extraction is running.
  const parsed = this.parseVideoPage({ id, html });
  const { videoId, hash } = parsed.extra || {};

  if (!videoId || !hash) {
    logger.warn(
      {
        id,
        hasVideoId: Boolean(videoId),
        hasHash: Boolean(hash),
        hasPlayerObject: html.includes('EP.video'),
        hasPlayerHash: html.includes('player.hash'),
        hasPlayerVid: html.includes('player.vid'),
        hasHashText: /\bhash\b/i.test(html),
      },
      'Eporner stream information missing'
    );

    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }

  const convertedHash = this.hash(hash);

  if (!convertedHash) {
    return {
      streams: this.dedupeStreams(await pageHlsPromise),
    };
  }

  const xhrUrl =
    `${this.baseUrl}/xhr/video/${encodeURIComponent(videoId)}` +
    `?hash=${encodeURIComponent(convertedHash)}` +
    `&domain=www.eporner.com` +
    `&pixelRatio=2` +
    `&playerWidth=0` +
    `&playerHeight=0` +
    `&fallback=false` +
    `&embed=false` +
    `&supportedFormats=hls,dash,h265,vp9,av1,mp4`;

  // Run the API request concurrently with page HLS extraction.
  const [pageStreams, apiData] = await Promise.all([
    pageHlsPromise,
    this.fetchJson(xhrUrl, {
  headers: {
    Referer: id,
  },
}).catch(error => {
  logger.warn(
    { id, error: error.message },
    'Eporner API request failed'
  );

  return null;
}),
  ]);

  let data = apiData;

  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      logger.warn(
        { id },
        'Eporner stream API returned invalid JSON'
      );

      return {
        streams: this.dedupeStreams(pageStreams),
      };
    }
  }

  if (!data || typeof data !== 'object') {
    logger.warn(
      { id },
      'Eporner stream API returned no usable data'
    );

    return {
      streams: this.dedupeStreams(pageStreams),
    };
  }

  // Extract API-provided HLS, DASH and MP4 alternatives.
  try {
    const apiResult = await this.selectSources(data.sources);

const combinedStreams = this.dedupeStreams([
  ...pageStreams,
  ...(apiResult?.streams || []),
]);



return { streams: combinedStreams };
  } catch (error) {
    logger.warn(
      { id, error: error.message },
      'Eporner API source extraction failed'
    );

    return {
      streams: this.dedupeStreams(pageStreams),
    };
  }
}


dedupeStreams(streams) {
  const seen = new Set();

  return streams.filter(stream => {
    if (!stream?.url || seen.has(stream.url)) {
      return false;
    }

    seen.add(stream.url);
    return true;
  });
}


  /*
   * SOURCE SELECTION
   *
   * HLS first, MP4 second.
   */



async selectSources(sources) {
  if (!sources || typeof sources !== 'object') {
    return { streams: [] };
  }

  const streams = [];

  // 1. HLS: extract all variants from the automatic-quality playlist.
  if (sources.hls) {
    const hls =
      sources.hls.auto?.src ||
      Object.values(sources.hls).find(
        source =>
          source?.src &&
          /\.m3u8(?:[?#]|$)/i.test(source.src)
      )?.src;

    if (hls) {
      const url = cleanUrl(hls, this.baseUrl);

      if (url) {
        try {
          const result = await this.getStreams({
            videoPageUrl: url,
          });

          const hlsStreams = (result?.streams || []).map(stream => {
            const resolution = getResolutionLabel(stream);
            const codec = getCodecLabel(stream.codecs);

            const details = [
              resolution,
              'HLS',
              codec,
            ].filter(Boolean);

            return {
              ...stream,
              name: details.join(' · ') || 'HLS',
            };
          });

          streams.push(...hlsStreams);
        } catch (error) {
          logger.warn(
            { url, error: error.message },
            'Eporner API HLS extraction failed'
          );
        }
      }
    }
  }


  // 2. DASH: retain as an alternative.
  if (sources.dash) {
    const dash =
      sources.dash.auto?.src ||
      Object.values(sources.dash).find(
        source =>
          source?.src &&
          /\.mpd(?:[?#]|$)/i.test(source.src)
      )?.src;

    if (dash) {
      const url = cleanUrl(dash, this.baseUrl);

      if (url) {
        streams.push({
          url,
          type: Provider.TYPE,
          name: 'DASH',
          behaviorHints: {
            notWebReady: true,
          },
        });
      }
    }
  }


  // 3. MP4: retain every available quality alternative.
  if (sources.mp4) {
    const mp4Streams = Object.entries(sources.mp4)
      .filter(([, source]) => source?.src)
      .map(([quality, source]) => {
        const url = cleanUrl(source.src, this.baseUrl);

        if (!url) return null;

        const resolution = getResolutionLabel(source, quality);

        return {
          url,
          name: resolution
            ? `${resolution} · MP4`
            : 'MP4',
          type: Provider.TYPE,
        };
      })
      .filter(Boolean);

    streams.push(...mp4Streams);
  }


  return {
    streams: this.dedupeStreams(streams),
  };
}


}

module.exports = EpornerProvider.create;
