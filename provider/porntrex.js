const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class PorntrexProvider extends Provider {

  constructor() {
    super('https://www.porntrex.com/', 'porntrex', 85);
  }

async fetchHtml(url) {
  return super.fetchHtml(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',

      'Accept':
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',

      'Accept-Language': 'en-US,en;q=0.9',

      'Referer': 'https://www.porntrex.com/',

      // 🔥 THIS UNLOCKS CONTENT
      'Cookie': 'kt_tcookie=1; confirmed=true'
    }
  });
}

async resolveStream(url) {
  try {
    const res = await fetch(url, {
      method: 'HEAD', // 🔥 IMPORTANT
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Referer': 'https://www.porntrex.com/',
        'Cookie': 'kt_tcookie=1; confirmed=true',
        'Range': 'bytes=0-' // 🔥 helps streaming
      }
    });

    return res.url;

  } catch (e) {
    logger.warn({ error: e.message }, 'Stream resolve failed');
    return null;
  }
}

  static create() {
    return new PorntrexProvider();
  }

  /* =========================
     URL HANDLERS
  ========================= */

  getInitialUrl(catalogId) {
    if (!catalogId) {
      return `${this.baseUrl}latest-updates/`;
    }

    if (catalogId.includes('top-rated')) {
      return `${this.baseUrl}top-rated/`;
    }

    if (catalogId.includes('most-popular')) {
      return `${this.baseUrl}most-popular/`;
    }

    // fallback
    return `${this.baseUrl}latest-updates/`;
  }

  handleSearch({ extra: { search } }) {
    if (!search) {
      return `${this.baseUrl}latest-updates/`;
    }

    const slug = search
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-');

    return `${this.baseUrl}categories/${slug}/`;
  }

  handleGenre(args) {
    return this.handleSearch({
      ...args,
      extra: { search: args.extra.genre }
    });
  }

  handlePagination(url, { extra: { skip } }) {
    const page = Math.floor(skip / this.perPage) + 1;

    // page 1 = base URL
    if (page <= 1) return url;

    // ensure trailing slash
    if (!url.endsWith('/')) url += '/';

    return `${url}${page}/`;
  }

  /* =========================
     CATALOG
  ========================= */

  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];
    const seen = new Set();

    $('div.video-item').each((_, el) => {
      const $el = $(el);
      const $a = $el.find('a').first();

      const href = $a.attr('href');
      if (!href) return;

      const id = new URL(href, this.baseUrl).href;
      if (seen.has(id)) return;
      seen.add(id);

      const $img = $a.find('img');

      let poster =
  $('meta[property="og:image"]').attr('content');

// 🔥 Extract video ID from URL
const idMatch = id.match(/\/video\/(\d+)\//);
const videoId = idMatch ? idMatch[1] : null;

if (videoId) {
  const bucket = Math.floor(videoId / 1000) * 1000;

  const highQualityPoster =
    `https://ptx.cdntrex.com/contents/videos_screenshots/${bucket}/${videoId}/preview.mp4.jpg`;

  poster = highQualityPoster;
}

// fallback safety
if (poster && poster.startsWith('//')) {
  poster = 'https:' + poster;
}

      const title =
        ($img.attr('alt') || 'Video')
          .replace(/\s+/g, ' ')
          .trim();

      metas.push(
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title,
          poster
        )
      );
    });

    return metas;
  }

  /* =========================
     METADATA
  ========================= */

  async getMetadata(args) {
  const html = await this.fetchHtml(args.id);
  const parsed = await this.parseVideoPage({ id: args.id, html });
  return parsed.metaResponse;
}

  /* =========================
     PARSER
  ========================= */

  async parseVideoPage({ id, html }) {
  const $ = load(html);

  /* =========================
     META (ROBUST)
  ========================= */

  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('title').text().trim() ||
    'Video';

  const description =
    $('meta[name="description"]').attr('content') ||
    title;

  // 🔥 Extract video ID from URL
const idMatch = id.match(/\/video\/(\d+)\//);
const videoId = idMatch ? parseInt(idMatch[1], 10) : null;

let poster;

if (videoId) {
  const bucket = Math.floor(videoId / 1000) * 1000;

  poster =
    `https://ptx.cdntrex.com/contents/videos_screenshots/${bucket}/${videoId}/preview.mp4.jpg`;

  logger.debug(poster, 'High quality poster');
} else {
  poster = $('meta[property="og:image"]').attr('content');

  if (poster && poster.startsWith('//')) {
    poster = 'https:' + poster;
  }
}

  const metaResponse = new meta.MetaResponse(
    id,
    Provider.TYPE,
    title,
    {
      description,
      poster,
      background: poster,
      genres: []
    }
  );

  /* =========================
     STREAM EXTRACTION (PRIMARY)
  ========================= */

  const playerMatch = html.match(
    /kt_player\s*\(\s*['"][^'"]+['"]\s*,\s*(\{[\s\S]*?\})\s*\)/
  );

  const streams = [];

  if (playerMatch) {
    const raw = playerMatch[1];

    const streamRegex = /video_alt_url(\d*)\s*:\s*'([^']+)'/g;

    const qualityMap = {
      '': '480p',
      '2': '720p',
      '3': '1080p',
      '4': '1440p',
      '5': '2160p'
    };

    let match;

    while ((match = streamRegex.exec(raw)) !== null) {
      const key = match[1] || '';
      let url = match[2];

      if (url.startsWith('//')) {
        url = 'https:' + url;
      }

      streams.push({
  url,
  quality: qualityMap[key] || '480p'
});
    }
  }

  /* =========================
     FALLBACK (MP4 SCRAPE)
  ========================= */

  if (!streams.length) {
    const matches =
      html.match(/https?:\/\/[^"' ]+\.mp4[^"' ]*/g) || [];

    const unique = [...new Set(matches)];

    unique.forEach((url) => {
  const qualityMatch = url.match(/(\d{3,4})p/);

  let quality;

  if (qualityMatch) {
    quality = qualityMatch[1] + 'p';
  } else if (url.includes('.mp4')) {
    // 🔥 base file ALWAYS = 480p
    quality = '480p';
  } else {
    quality = 'HD';
  }

  streams.push({
    url,
    quality
  });
});
  }

  /* =========================
     FINAL CHECK
  ========================= */

  if (!streams.length) {
    logger.warn('Porntrex: no streams found at all');
    return { metaResponse };
  }

  /* =========================
     SORT STREAMS
  ========================= */

  streams.sort((a, b) => {
    const qa = parseInt(a.quality) || 0;
    const qb = parseInt(b.quality) || 0;
    return qb - qa;
  });

  /* =========================
     RETURN STREAMS
  ========================= */

  const resolvedStreams = [];

const topStreams = streams.slice(0, 2); // 🔥 limit

for (const s of topStreams) {
  const finalUrl = await this.resolveStream(s.url);
  logger.debug(finalUrl, 'Resolved stream');

  const final = finalUrl || s.url;

  resolvedStreams.push({
    type: 'movie',
    url: final,
    name: s.quality,
    behaviorHints: {
      notWebReady: false,
      proxyHeaders: {
        request: {
          'Referer': 'https://www.porntrex.com/'
        }
      }
    }
  });
}

return {
  metaResponse,
  streams: resolvedStreams
};
}
}
module.exports = PorntrexProvider.create;