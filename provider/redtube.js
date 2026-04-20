const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class RedtubeProvider extends Provider {

  constructor() {
    super('https://www.redtube.com', 'redtube', 60);
  }

  static create() {
    return new RedtubeProvider();
  }

  /* =========================
     URL HANDLING
  ========================= */

  getInitialUrl() {
    return this.baseUrl;
  }

  handleSearch({ extra: { search } }) {
    return `${this.baseUrl}/?search=${encodeURIComponent(search)}`;
  }

  handleGenre(args) {
    return this.handleSearch({
      ...args,
      extra: { search: args.extra.genre }
    });
  }

  handlePagination(url, { extra: { skip } }) {
    const page = Math.floor(skip / this.perPage) + 1;
    if (page <= 1) return url;

    const u = new URL(url);
    u.searchParams.set('page', page);
    return u.toString();
  }

  /* =========================
     CATALOG
  ========================= */

  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];
    const seen = new Set();

    $('a[href^="/"]').each((_, el) => {
      const href = $(el).attr('href');

      if (!/^\/\d+/.test(href)) return;

      const id = new URL(href, this.baseUrl).href;
      if (seen.has(id)) return;
      seen.add(id);

      const img = $(el).find('img').first();

      let poster =
        img.attr('data-src') ||
        img.attr('data-poster') ||
        img.attr('src');

      if (poster && poster.startsWith('//')) {
        poster = 'https:' + poster;
      }

      const title =
        img.attr('alt') ||
        $(el).attr('title') ||
        'Video';

      metas.push(
        new meta.MetaPreview(
          id,
          Provider.TYPE,
          title.trim(),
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
    return this.parseVideoPage({ id: args.id, html });
  }

  async parseVideoPage({ id, html }) {
    const $ = load(html);

    const title =
      $('meta[property="og:title"]').attr('content') ||
      $('title').text() ||
      'Video';

    const description =
      $('meta[name="description"]').attr('content') ||
      title;

    let poster = $('meta[property="og:image"]').attr('content');
    if (poster && poster.startsWith('//')) {
      poster = 'https:' + poster;
    }

    /* =========================
       🔥 SOURCE COLLECTION
    ========================= */

    let sources = [];

    const scripts = $('script')
      .toArray()
      .map(el => el.children?.[0]?.data || '')
      .join('\n');

    // ✅ 1. HLS master
    const hlsMatch = scripts.match(/https?:\/\/[^"' ]+\.m3u8[^"' ]*/);

    if (hlsMatch) {
      sources.push({ type: 'hls', url: hlsMatch[0] });
    }

    // ✅ 2. MP4 direct links
    const mp4Matches = scripts.match(/https?:\/\/[^"' ]+\.mp4[^"' ]*/g) || [];

    mp4Matches.forEach(url => {
      sources.push({ type: 'mp4', url });
    });

    // ✅ 3. EMBED FALLBACK (IMPORTANT)
    if (!sources.length) {
      const videoId = id.split('/').pop();

      try {
        const res = await fetch(`https://embed.redtube.com/?id=${videoId}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
            'Referer': 'https://www.redtube.com/',
          }
        });

        const embedHtml = await res.text();

        const embedMatch = embedHtml.match(/https?:\/\/[^"' ]+\.m3u8[^"' ]*/);

        if (embedMatch) {
          sources.push({ type: 'hls', url: embedMatch[0] });
        }
      } catch (e) {
        logger.warn('Embed fallback failed');
      }
    }

    /* =========================
       🚫 NO STREAMS FOUND
    ========================= */

    if (!sources.length) {
      logger.warn('No streams found');

      return new meta.MetaResponse(id, Provider.TYPE, title, {
        poster,
        background: poster,
        description
      });
    }

    /* =========================
       🔥 PROCESS STREAMS
    ========================= */

    let streams = [];

    // ✅ HLS parsing (REAL QUALITY DETECTION)
    const hlsSource = sources.find(s => s.type === 'hls');

    if (hlsSource) {
      try {
        const res = await fetch(hlsSource.url, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
            'Referer': 'https://www.redtube.com/',
          }
        });

        const text = await res.text();
        const lines = text.split('\n');

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];

          if (line.includes('#EXT-X-STREAM-INF')) {
            const height = parseInt(line.match(/RESOLUTION=\d+x(\d+)/)?.[1] || 0);
            const next = lines[i + 1];

            if (!next) continue;

            const url = new URL(next, hlsSource.url).toString();

            streams.push({
              name: `${height}p`,
              quality: `${height}p`,
              url,
              type: Provider.TYPE
            });
          }
        }

      } catch (err) {
        logger.warn('HLS parse failed');
      }
    }

    // ✅ MP4 fallback
    if (!streams.length) {
      const mp4s = sources.filter(s => s.type === 'mp4');

      streams = mp4s.map(s => {
        const match = s.url.match(/(\d{3,4})p/);

        return {
          name: match ? match[1] + 'p' : 'MP4',
          quality: match ? match[1] + 'p' : 'unknown',
          url: s.url,
          type: Provider.TYPE
        };
      });
    }

    /* =========================
       SORT
    ========================= */

    streams.sort((a, b) => {
      const qa = parseInt(a.quality) || 0;
      const qb = parseInt(b.quality) || 0;
      return qb - qa;
    });

    /* =========================
       RETURN
    ========================= */

    return new meta.MetaResponse(
      id,
      Provider.TYPE,
      title,
      {
        streams,
        poster,
        background: poster,
        description
      }
    );
  }

  /* =========================
     FETCH
  ========================= */

  async fetchHtml(url) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Referer': 'https://www.redtube.com/',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });

      return await res.text();
    } catch (err) {
      logger.error(err);
      return '';
    }
  }
}

module.exports = RedtubeProvider.create;