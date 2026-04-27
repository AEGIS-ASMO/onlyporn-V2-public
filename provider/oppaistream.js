const { load } = require('cheerio');
const logger = require('../logger');
const { meta } = require('../model');
const Provider = require('./provider');

class OppaiStreamProvider extends Provider {

  constructor() {
    super('https://oppai.stream', 'oppaistream', 23);

this.sessionCookie = null;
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
  const metas = [];
  const seen = new Set();

  // find all watch IDs
  const matches = [...html.matchAll(/watch\?e=([A-Za-z0-9\-]+)/g)];

  for (const m of matches) {
    const slug = m[1];

    const id = `${this.baseUrl}/watch?e=${slug}`;

    if (seen.has(id)) continue;
    seen.add(id);

    // derive series name (for thumbnail)
    const series = slug.split('-')[0];

    // try to find thumbnail index
    const thumbMatch = html.match(
      new RegExp(`${series}\\/thumbnail_(\\d+)`, 'i')
    );

    let poster = null;

    if (thumbMatch) {
      poster = `https://myspacecat.pictures/${series}/thumbnail_${thumbMatch[1]}.png`;
    }

    metas.push(
      new meta.MetaPreview(
        id,
        Provider.TYPE,
        slug.replace(/-/g, ' '),
        poster
      )
    );
  }

  logger.info({ metasSize: metas.length }, 'catalog parsed');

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

  const title = $('title').text() || 'Video';
  const description = title;

  let poster =
    $('video').attr('poster') ||
    $('img').first().attr('src');

  if (poster && poster.startsWith('//')) {
    poster = 'https:' + poster;
  }

  /* =========================
     🔥 EXTRACT MPD
  ========================= */

  let mpd = null;

  // 1. direct MPD
  const direct = html.match(/https?:\/\/[^"' ]+\.mpd/);
  if (direct) mpd = direct[0];

  // 2. JS config
  if (!mpd) {
    const jsMatch = html.match(/source\s*:\s*["']([^"']+\.mpd[^"']*)/);
    if (jsMatch) mpd = jsMatch[1];
  }

  // 3. fallback
  if (!mpd) {
    const slug = new URL(id).searchParams.get('e') || '';
    const parts = slug.split('-');

    const series = parts[0] || '';
    const last = parts[parts.length - 1];

    const epNum = String(parseInt(last) || 1).padStart(2, '0');
    const episode = `E${epNum}_dash`;

    mpd = `https://s2.myspacecat.pictures/${series}/720/${episode}/${episode}.mpd`;
  }

  if (!mpd) {
    logger.warn('No MPD found');
    return new meta.MetaResponse(id, Provider.TYPE, title, {
      poster,
      background: poster,
      description
    });
  }

  /* =========================
     🔥 BUILD QUALITIES (SAFE)
  ========================= */

  const qualities = [
    { label: '4K', path: '2160' },
    { label: '1080p', path: '1080' },
    { label: '720p', path: '720' }
  ];

  const streams = qualities.map(q => {
    let url = mpd;

    // replace only if resolution exists
    if (mpd.match(/\/(720|1080|2160)\//)) {
      url = mpd.replace(/\/(720|1080|2160)\//, `/${q.path}/`);
    }

    return {
      name: q.label,
      quality: q.label,
      url,
      type: 'application/dash+xml'
    };
  });

  /* =========================
     SORT
  ========================= */

  streams.sort((a, b) => {
    const getQ = q =>
      q.includes('4K') ? 4000 : parseInt(q) || 0;

    return getQ(b.quality) - getQ(a.quality);
  });

  return new meta.MetaResponse(id, Provider.TYPE, title, {
    streams,
    poster,
    background: poster,
    description
  });
}

/* =========================
   SESSION HANDLING
========================= */

extractCookies(setCookieHeader) {
  if (!setCookieHeader) return '';

  return setCookieHeader
    .split(',')
    .map(c => c.split(';')[0])
    .join('; ');
}

async getSessionCookie() {
  if (this.sessionCookie) return this.sessionCookie;

  try {
    const res = await fetch(this.baseUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });

    const raw = res.headers.get('set-cookie');
    this.sessionCookie = this.extractCookies(raw);

    return this.sessionCookie;
  } catch (err) {
    logger.error(err);
    return '';
  }
}

  /* =========================
   FETCH
========================= */

async fetchHtml(url) {
  try {
    // 🔥 Step 1: get real session
    const cookie = await this.getSessionCookie();

    // 🔥 Step 2: use it for actual request
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://oppai.stream/',
        'Cache-Control': 'no-cache',
        'Upgrade-Insecure-Requests': '1',
        'Cookie': cookie
      }
    });

    const text = await res.text();

    logger.info({
      length: text.length,
      hasWatch: text.includes('watch?e='),
      hasSearch: text.includes('search')
    }, 'fetchHtml debug');

    return text;
  } catch (err) {
    logger.error(err);
    return '';
  }
}

}

module.exports = OppaiStreamProvider.create;