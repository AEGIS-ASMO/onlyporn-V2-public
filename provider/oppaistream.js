const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class OppaiStreamProvider extends Provider {

  constructor() {
    super('https://oppai.stream', 'oppaistream', 23);
  }

  static create() {
    return new OppaiStreamProvider();
  }

  /* =========================
     URL HANDLING
  ========================= */

  getInitialUrl() {
    return `${this.baseUrl}/search?a=uploaded&p=1&t=&g=&b=&s=`;
  }

  handleSearch({ extra: { search } }) {
    return `${this.baseUrl}/search?a=uploaded&p=1&t=${encodeURIComponent(search)}&g=&b=&s=`;
  }

  handlePagination(url, { extra: { skip } }) {
    const page = Math.floor(skip / this.perPage) + 1;
    const u = new URL(url);
    u.searchParams.set('p', page);
    return u.toString();
  }

  /* =========================
     CATALOG
  ========================= */

  getCatalogMetas(html) {
    const $ = load(html);
    const metas = [];
    const seen = new Set();

    $('a[href^="/watch"]').each((_, el) => {
      const href = $(el).attr('href');
      const id = new URL(href, this.baseUrl).href;

      if (seen.has(id)) return;
      seen.add(id);

      const container = $(el).closest('div');

      const title =
        $(el).text().trim() ||
        container.find('img').attr('alt') ||
        'Video';

      let poster = container.find('img').attr('src');

      if (poster && poster.startsWith('//')) {
        poster = 'https:' + poster;
      }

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
    return this.parseVideoPage({ id: args.id, html });
  }

  async parseVideoPage({ id, html }) {
    const $ = load(html);

    const title =
      $('title').text() ||
      'Video';

    const description = title;

    let poster =
      $('video').attr('poster') ||
      $('img').first().attr('src');

    if (poster && poster.startsWith('//')) {
      poster = 'https:' + poster;
    }

    /* =========================
       🔥 EXTRACT STREAM BASE
    ========================= */

    // find MPD URL directly
    let mpdMatch = html.match(/https?:\/\/[^"' ]+\.mpd/);

    let base = null;

    if (mpdMatch) {
      base = mpdMatch[0];
    } else {
      // fallback: reconstruct from watch ID
      const slug = new URL(id).searchParams.get('e');

      // Example:
      // Kegareboshi-Aka-4 → Kegareboshi
      const series = slug.split('-')[0];

      // guess episode number → E04
      const epMatch = slug.match(/-(\d+)$/);
      const epNum = epMatch ? epMatch[1].padStart(2, '0') : '01';

      const episode = `E${epNum}_dash`;

      base = `https://s2.myspacecat.pictures/${series}/720/${episode}/${episode}.mpd`;
    }

    if (!base) {
      logger.warn('No MPD base found');
      return new meta.MetaResponse(id, Provider.TYPE, title, {
        poster,
        background: poster,
        description
      });
    }

    /* =========================
       🔥 BUILD QUALITIES
    ========================= */

    const qualities = [
      { label: '4K', path: '2160' },
      { label: '1080p', path: '1080' },
      { label: '720p', path: '720' }
    ];

    const streams = [];

    for (const q of qualities) {
      const url = base.replace(/\/(720|1080|2160)\//, `/${q.path}/`);

      try {
        const res = await fetch(url, {
          method: 'HEAD',
          headers: {
            'Referer': 'https://oppai.stream/',
            'User-Agent': 'Mozilla/5.0'
          }
        });

        if (res.ok) {
          streams.push({
            name: q.label,
            quality: q.label,
            url,
            type: 'application/dash+xml'
          });
        }
      } catch (e) {
        logger.warn(`Quality ${q.label} failed`);
      }
    }

    /* =========================
       SORT
    ========================= */

    streams.sort((a, b) => {
      const qa = parseInt(a.quality) || 0;
      const qb = parseInt(b.quality) || 0;
      return qb - qa;
    });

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
          'Referer': 'https://oppai.stream/',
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

module.exports = OppaiStreamProvider.create;